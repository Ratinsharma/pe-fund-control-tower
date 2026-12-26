import { record, type FundWorkspaceFile } from "../src/ledger.ts";
import { SAMPLE_BILL, SAMPLE_FACTS, SAMPLE_SOURCES, SAMPLE_TERMS } from "../src/sampleFund.ts";

const AT = "2026-10-01T10:00:00Z";

export function sample(): FundWorkspaceFile {
  return structuredClone({
    schemaVersion: 2,
    identityStatus: "NOT_VERIFIED",
    approvalLimitUsd: "50000.00",
    activeTermsVersion: 1,
    activeBillVersion: 1,
    termsVersions: [
      { version: 1, savedAt: AT, savedBy: "Alice", terms: SAMPLE_TERMS, sources: SAMPLE_SOURCES, facts: SAMPLE_FACTS },
    ],
    billVersions: [
      { version: 1, savedAt: AT, savedBy: "Alice", fileName: "bill.csv", totalReported: "504109.59", items: SAMPLE_BILL },
    ],
    decisions: {},
    signOffs: [],
    log: [],
  }) as FundWorkspaceFile;
}

export const logged = (ws = sample()) => record(ws, "Alice", "LOAD", "empty", "sample");
