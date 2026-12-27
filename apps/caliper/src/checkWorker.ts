/**
 * Off-main-thread Web Worker running `@caliper/engine` checks.
 * Replies carry the caller's request `id` so stale replies can be discarded.
 */

import {
  computePeriodFees,
  verifyFeeNotice,
  type FeeTermSheetInput,
  type NoticeLineItemInput,
  type NoticeVerificationReport,
  type PeriodFeeResult,
} from "@caliper/engine";

export interface CheckRequest {
  id: number;
  terms: FeeTermSheetInput;
  bill: NoticeLineItemInput[];
}

export interface CheckReply {
  id: number;
  ok: boolean;
  expected?: PeriodFeeResult;
  report?: NoticeVerificationReport | null;
  error?: string;
}

export function handleCheckRequest(req: CheckRequest): CheckReply {
  try {
    const expected = computePeriodFees(req.terms);
    if (expected.status === "NOT_MODELLED") {
      return { id: req.id, ok: true, expected, report: null };
    }
    const report = req.bill.length > 0 ? verifyFeeNotice(req.terms, req.bill) : null;
    return { id: req.id, ok: true, expected, report };
  } catch (err) {
    return {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const workerScope = globalThis as unknown as {
  postMessage?: (msg: CheckReply) => void;
  addEventListener?: (type: "message", fn: (e: { data: CheckRequest }) => void) => void;
};

if (typeof workerScope.addEventListener === "function" && typeof workerScope.postMessage === "function") {
  workerScope.addEventListener("message", (event) => {
    workerScope.postMessage!(handleCheckRequest(event.data));
  });
}
