/**
 * Stage 4: Pure-TypeScript RFC 3161 TimeStampReq (.tsq) builder & receipt checker.
 * Sends ONLY the 32-byte SHA-256 fingerprint of the latest append-only log entry hash.
 * Zero fund data, investor IDs, terms, or amounts are ever included in the request.
 */

export interface TimestampAnchor {
  seq: number;
  logTipHash: string;
  imprintSha256Hex: string;
  nonceHex: string;
  createdAt: string;
  receiptFileName?: string;
  receiptSha256Hex?: string;
  verifiedMatch: boolean;
}

// ASN.1 DER OID for id-sha256: 2.16.840.1.101.3.4.2.1
const OID_SHA256 = new Uint8Array([0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01]);

function derLen(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function derTlv(tag: number, content: Uint8Array): Uint8Array {
  const len = derLen(content.length);
  const out = new Uint8Array(1 + len.length + content.length);
  out[0] = tag;
  out.set(len, 1);
  out.set(content, 1 + len.length);
  return out;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function containsSubarray(haystack: Uint8Array, needle: Uint8Array): boolean {
  if (needle.length === 0) return true;
  if (needle.length > haystack.length) return false;
  outer: for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
    throw new Error("Invalid hex digest");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Builds an RFC 3161 DER `TimeStampReq` over `SHA-256(logTipHashHex)`.
 */
export async function buildRfc3161Request(
  logTipHashHex: string,
  seq: number,
): Promise<{ tsqBytes: Uint8Array; anchor: TimestampAnchor }> {
  const tipBytes = new TextEncoder().encode(logTipHashHex);
  const imprint = new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBuffer(tipBytes)));
  const nonceBytes = crypto.getRandomValues(new Uint8Array(8));
  nonceBytes[0] = (nonceBytes[0] ?? 1) & 0x7f; // ensure positive ASN.1 INTEGER

  // AlgorithmIdentifier ::= SEQUENCE { sha256 OID, NULL }
  const algId = derTlv(0x30, concatBytes([derTlv(0x06, OID_SHA256), derTlv(0x05, new Uint8Array(0))]));
  // MessageImprint ::= SEQUENCE { hashAlgorithm, hashedMessage OCTET STRING }
  const messageImprint = derTlv(0x30, concatBytes([algId, derTlv(0x04, imprint)]));
  // TimeStampReq ::= SEQUENCE { version(1), messageImprint, nonce, certReq(TRUE) }
  const tsqBytes = derTlv(
    0x30,
    concatBytes([
      derTlv(0x02, new Uint8Array([0x01])),
      messageImprint,
      derTlv(0x02, nonceBytes),
      derTlv(0x01, new Uint8Array([0xff])),
    ]),
  );

  return {
    tsqBytes,
    anchor: {
      seq,
      logTipHash: logTipHashHex,
      imprintSha256Hex: bytesToHex(imprint),
      nonceHex: bytesToHex(nonceBytes),
      createdAt: new Date().toISOString(),
      verifiedMatch: false,
    },
  };
}

/**
 * Verifies that an imported RFC 3161 `.tsr` receipt contains the expected 32-byte
 * SHA-256 messageImprint for the anchored log tip hash.
 * Full CMS/X.509 certificate-chain verification is performed externally or in the owner relay.
 */
export async function checkReceiptMatchesImprint(
  receiptBytes: Uint8Array,
  expectedImprintHex: string,
): Promise<{ matches: boolean; receiptSha256Hex: string }> {
  const expected = hexToBytes(expectedImprintHex);
  const receiptHash = new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBuffer(receiptBytes)));
  return {
    matches: containsSubarray(receiptBytes, expected),
    receiptSha256Hex: bytesToHex(receiptHash),
  };
}

export function downloadBinaryFile(bytes: Uint8Array, fileName: string, mime = "application/octet-stream"): void {
  const blob = new Blob([toArrayBuffer(bytes)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}
