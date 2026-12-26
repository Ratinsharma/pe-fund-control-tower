# Stage 4 Design: Proven Identity & Log Timestamping (Not Built Yet)

> **Status:** Design only. Nothing in this document is built. An earlier test version had a sign-in screen, a passkey button and a timestamp screen. They were removed because none of them proved anything: sign-in tokens were not checked, and the passkey was not tied to a person. Until this is built and the firm owner completes the registrations below, Caliper displays **`Identity: not verified`** everywhere and records only typed names in the local append-only hash-chained log.

## Goals
1. Prove **who** approved or signed off a quarter using the firm's existing Microsoft Entra ID or Google Workspace account.
2. Prove **when** a log snapshot existed using an external timestamping authority (TSA).
3. **Never upload fund data, investor names, fee terms, or bill amounts.** Only cryptographic fingerprints (SHA-256 digests) ever leave the browser.

## 1. Local-Only SSO (Microsoft Entra ID / Google Workspace)

### Flow (OAuth 2.0 Authorization Code + PKCE in the browser)
1. Controller clicks **Sign in with Microsoft** or **Sign in with Google**.
2. Caliper opens a **separate sign-in window** (or redirect) using PKCE (`code_challenge` = SHA-256 of an ephemeral random verifier) against the firm's configured tenant/client ID.
3. No fund state, terms, bills, or amounts are sent to the identity provider.
4. The IdP returns an **ID Token (JWT)** signed with the provider's RS256/ES256 key containing `sub`, `email`, `name`, `iss`, `aud`, `iat`, `exp`, and `nonce`.
5. Caliper verifies the JWT signature locally using the provider's pinned public JWKS (or a bundled snapshot refreshed explicitly by the owner), verifies `iss`, `aud`, `nonce`, and expiry, and stores **only the signed identity claim** inside the local approval log entry.
6. Approvals combine:
   - the verified IdP identity claim (`email`, `sub`, token `jti`), and
   - the local **WebAuthn passkey** signature over the log head hash. This needs a passkey registered to a known person beforehand, and a check of the signature against that registration. Creating a new passkey at the moment of approval proves nothing.

### Offline / CSP Impact
- The main Caliper app page keeps `connect-src 'none'` permanently so fund data can never leave the computer.
- Sign-in runs inside a dedicated, minimal auth page/origin (or desktop wrapper) that holds **zero fund data** and hands back only the signed ID token via `postMessage` to the main offline origin.

### Registrations Required from the Firm Owner
- **Microsoft Entra ID:** Register a single-page application (SPA) in the firm's Azure tenant, allowlist the exact redirect URI, and provide the `Tenant ID` and `Application (client) ID`.
- **Google Workspace:** Create an OAuth 2.0 Web Client in Google Cloud Console (internal audience restricted to the firm's Workspace domain), allowlist the exact redirect URI, and provide the `Client ID`.

## 2. External Timestamping of the Log Fingerprint Only (RFC 3161)

### What Leaves the Computer
- **Only a single 32-byte SHA-256 hash** of the latest `LogEntry.hash` (the tip of the append-only chain).
- Fund IDs, investor IDs, amounts, notes, and filenames are **never** transmitted. Because SHA-256 is one-way, the timestamp authority cannot reconstruct any fund data.

### Flow
1. On quarter sign-off (or on explicit user click **Anchor Fingerprint**), Caliper constructs an RFC 3161 `TimeStampReq` containing only `messageImprint = SHA-256(latestLogEntry.hash)`.
2. A tiny owner-run relay (or explicit user export/upload of the `.tsq` file) submits it to a trusted RFC 3161 TSA (e.g., DigiCert, FreeTSA, or an EU eIDAS qualified TSA).
3. The returned signed `TimeStampResp` (`.tsr`) is saved inside the `.caliper.json` workspace file beside the log entry it covers.
4. On file open, Caliper verifies both:
   - the full local SHA-256 hash chain (`verifyChain`), and
   - that the saved `.tsr` signature matches the exact `LogEntry.hash` at that sequence number.

### Owner Decisions Needed Before Building
1. Choose primary IdP: Microsoft Entra ID, Google Workspace, or both.
2. Provide registered `Client ID` / `Tenant ID` and allowed redirect URI.
3. Choose whether to use an automatic owner-hosted TSA relay or manual `.tsq`/`.tsr` export/import (zero network from the browser).
