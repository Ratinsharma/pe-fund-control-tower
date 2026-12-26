import { describe, expect, test } from "bun:test";
import { generatePkceSession, verifyIdTokenLocally } from "../src/identity.ts";

function b64u(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("Stage 4 local SSO verifier", () => {
  test("generates PKCE S256 session", async () => {
    const s = await generatePkceSession();
    expect(s.verifier.length).toBeGreaterThan(20);
    expect(s.challenge.length).toBeGreaterThan(20);
    expect(s.nonce.length).toBeGreaterThan(10);
  });

  test("verifies valid RS256 ID token and rejects tampered token", async () => {
    const keyPair = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
    const pubJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
    const jwks = JSON.stringify({ keys: [{ ...pubJwk, kid: "k1" }] });
    const enc = new TextEncoder();
    const header = b64u(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k1" })));
    const now = 1800000000;
    const payload = b64u(
      enc.encode(
        JSON.stringify({
          iss: "tenant-issuer",
          aud: "caliper-client",
          sub: "user-123",
          email: "controller@example.test",
          name: "Alex Controller",
          nonce: "n1",
          exp: now + 3600,
        }),
      ),
    );
    const sig = new Uint8Array(
      await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        keyPair.privateKey,
        enc.encode(`${header}.${payload}`),
      ),
    );
    const jwt = `${header}.${payload}.${b64u(sig)}`;

    const ok = await verifyIdTokenLocally(
      jwt,
      jwks,
      { provider: "ENTRA_ID", clientId: "caliper-client", issuer: "tenant-issuer" },
      "n1",
      now,
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.claim.email).toBe("controller@example.test");
    }

    const badPayload = b64u(
      enc.encode(
        JSON.stringify({
          iss: "tenant-issuer",
          aud: "caliper-client",
          sub: "attacker",
          nonce: "n1",
          exp: now + 3600,
        }),
      ),
    );
    const bad = await verifyIdTokenLocally(
      `${header}.${badPayload}.${b64u(sig)}`,
      jwks,
      { provider: "ENTRA_ID", clientId: "caliper-client", issuer: "tenant-issuer" },
      "n1",
      now,
    );
    expect(bad.ok).toBe(false);
  });
});
