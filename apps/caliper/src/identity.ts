/**
 * Stage 4: Local-only OAuth 2.0 PKCE + RS256 ID-token verifier.
 * Zero external dependencies and zero network calls from the offline app origin.
 * Owner supplies IdP registration values (`authorizeEndpoint`, `issuer`, `clientId`, `redirectUri`).
 */

export type IdentityProvider = "ENTRA_ID" | "GOOGLE_WORKSPACE";

export interface SsoConfig {
  provider: IdentityProvider;
  tenantId?: string;
  clientId: string;
  issuer: string;
  authorizeEndpoint: string;
  redirectUri: string;
}

export interface VerifiedIdentityClaim {
  provider: IdentityProvider;
  sub: string;
  email: string;
  name: string;
  issuer: string;
  audience: string;
  expiresAt: string;
  verifiedAt: string;
}

export type VerifyTokenResult =
  | { ok: true; claim: VerifiedIdentityClaim }
  | { ok: false; reason: string };

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export interface PkceSession {
  verifier: string;
  challenge: string;
  state: string;
  nonce: string;
}

export async function generatePkceSession(): Promise<PkceSession> {
  const verifier = base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
  const challengeBytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  return {
    verifier,
    challenge: base64UrlEncode(challengeBytes),
    state: base64UrlEncode(crypto.getRandomValues(new Uint8Array(16))),
    nonce: base64UrlEncode(crypto.getRandomValues(new Uint8Array(16))),
  };
}

/**
 * Builds an OAuth 2.0 Authorization Code + PKCE URL without making any network call.
 * Requires owner-supplied `authorizeEndpoint`, `clientId`, and `redirectUri`.
 */
export function buildPkceAuthorizeUrl(config: SsoConfig, session: PkceSession): string {
  if (!config.authorizeEndpoint.trim() || !config.clientId.trim() || !config.redirectUri.trim()) {
    throw new Error("Owner must configure authorizeEndpoint, clientId, and redirectUri before SSO sign-in.");
  }
  const params = new URLSearchParams({
    client_id: config.clientId.trim(),
    response_type: "code",
    redirect_uri: config.redirectUri.trim(),
    response_mode: "query",
    scope: "openid profile email",
    state: session.state,
    nonce: session.nonce,
    code_challenge: session.challenge,
    code_challenge_method: "S256",
  });
  const sep = config.authorizeEndpoint.includes("?") ? "&" : "?";
  return `${config.authorizeEndpoint.trim()}${sep}${params.toString()}`;
}

interface JwkWithKid extends JsonWebKey {
  kid?: string;
}

/**
 * Verifies an RS256 OIDC ID Token locally against a pinned JWKS JSON snapshot
 * using Web Crypto (`crypto.subtle`). Zero network calls.
 */
export async function verifyIdTokenLocally(
  jwt: string,
  jwksJson: string,
  config: Pick<SsoConfig, "provider" | "clientId" | "issuer">,
  expectedNonce?: string,
  nowUnixSeconds = Math.floor(Date.now() / 1000),
): Promise<VerifyTokenResult> {
  const parts = jwt.trim().split(".");
  if (parts.length !== 3) {
    return { ok: false, reason: "Invalid JWT format (expected 3 dot-separated parts)." };
  }
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];

  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(headerB64)));
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadB64)));
  } catch {
    return { ok: false, reason: "Could not decode JWT header or payload." };
  }

  if (header.alg !== "RS256") {
    return { ok: false, reason: `Unsupported JWT algorithm "${header.alg ?? "none"}"; only RS256 is accepted.` };
  }

  let keys: JwkWithKid[];
  try {
    const parsed = JSON.parse(jwksJson) as { keys?: JwkWithKid[] };
    keys = parsed.keys ?? [];
  } catch {
    return { ok: false, reason: "Invalid JWKS JSON snapshot." };
  }

  const jwk = header.kid ? keys.find((k) => k.kid === header.kid) : keys[0];
  if (!jwk) {
    return { ok: false, reason: `No matching signing key found in JWKS for kid "${header.kid ?? ""}".` };
  }

  let validSig = false;
  try {
    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    validSig = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      toArrayBuffer(base64UrlDecode(sigB64)),
      toArrayBuffer(new TextEncoder().encode(`${headerB64}.${payloadB64}`)),
    );
  } catch (err) {
    return { ok: false, reason: `Signature verification error: ${err instanceof Error ? err.message : String(err)}` };
  }

  if (!validSig) {
    return { ok: false, reason: "ID token signature check failed." };
  }

  const iss = String(payload["iss"] ?? "");
  if (config.issuer.trim() && iss !== config.issuer.trim()) {
    return { ok: false, reason: `Issuer mismatch: got "${iss}", expected "${config.issuer}".` };
  }

  const aud = payload["aud"];
  const audMatches =
    typeof aud === "string"
      ? aud === config.clientId
      : Array.isArray(aud) && aud.includes(config.clientId);
  if (config.clientId.trim() && !audMatches) {
    return { ok: false, reason: `Audience mismatch for clientId "${config.clientId}".` };
  }

  if (expectedNonce && String(payload["nonce"] ?? "") !== expectedNonce) {
    return { ok: false, reason: "Nonce mismatch." };
  }

  const exp = typeof payload["exp"] === "number" ? payload["exp"] : 0;
  if (exp > 0 && nowUnixSeconds >= exp) {
    return { ok: false, reason: "ID token has expired." };
  }

  const nbf = typeof payload["nbf"] === "number" ? payload["nbf"] : 0;
  if (nbf > 0 && nowUnixSeconds < nbf) {
    return { ok: false, reason: "ID token is not yet valid (nbf)." };
  }

  return {
    ok: true,
    claim: {
      provider: config.provider,
      sub: String(payload["sub"] ?? ""),
      email: String(payload["email"] ?? ""),
      name: String(payload["name"] ?? payload["email"] ?? payload["sub"] ?? ""),
      issuer: iss,
      audience: config.clientId,
      expiresAt: exp > 0 ? new Date(exp * 1000).toISOString() : "",
      verifiedAt: new Date(nowUnixSeconds * 1000).toISOString(),
    },
  };
}
