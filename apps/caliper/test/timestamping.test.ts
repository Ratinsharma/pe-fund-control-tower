import { describe, expect, test } from "bun:test";
import { buildRfc3161Request, checkReceiptMatchesImprint } from "../src/timestamping.ts";

describe("Stage 4 RFC 3161 timestamping", () => {
  test("builds DER TimeStampReq containing only the SHA-256 imprint", async () => {
    const tipHash = "a".repeat(64);
    const { tsqBytes, anchor } = await buildRfc3161Request(tipHash, 5);
    expect(tsqBytes[0]).toBe(0x30); // ASN.1 SEQUENCE
    expect(anchor.seq).toBe(5);
    expect(anchor.imprintSha256Hex.length).toBe(64);

    // Matching receipt passes
    const match = await checkReceiptMatchesImprint(tsqBytes, anchor.imprintSha256Hex);
    expect(match.matches).toBe(true);

    // Mismatched receipt is rejected
    const wrong = await checkReceiptMatchesImprint(new Uint8Array([0x30, 0x01, 0x00]), anchor.imprintSha256Hex);
    expect(wrong.matches).toBe(false);
  });
});
