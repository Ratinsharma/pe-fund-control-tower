/**
 * Stdin/stdout JSONL differential crosscheck CLI.
 * Reads one JSON object `{"terms": FeeTermSheet, "notice": NoticeLineItem[]}` per line
 * and writes one JSON line of per-partner decimal-string results for each.
 */

import { computePeriodFeesForComparison } from "./src/feeEngine.ts";
import { verifyFeeNotice } from "./src/noticeVerifier.ts";
import type { FeeTermSheetInput, NoticeLineItemInput } from "./src/types.ts";

interface CrosscheckRequest {
  terms: FeeTermSheetInput;
  notice?: NoticeLineItemInput[];
}

async function readAllStdin(): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of process.stdin) {
    if (typeof chunk === "string") {
      chunks.push(new TextEncoder().encode(chunk));
    } else {
      chunks.push(chunk);
    }
  }
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(merged);
}

async function main(): Promise<void> {
  const raw = await readAllStdin();
  const lines = raw.split(/\r?\n/);
  const outChunks: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const req = JSON.parse(trimmed) as CrosscheckRequest;
      const result = computePeriodFeesForComparison(req.terms);
      const noticeReport =
        req.notice && req.notice.length > 0
          ? verifyFeeNotice(req.terms, req.notice)
          : null;
      outChunks.push(
        JSON.stringify({
          ok: true,
          status: result.status,
          not_modelled: result.notModelled,
          offset_pool: result.offsetPool,
          total_gross_fee: result.totalGrossFee,
          total_discount: result.totalDiscount,
          total_applied_offset: result.totalAppliedOffset,
          total_carryforward_out: result.totalCarryforwardOut,
          total_waiver_applied: result.totalWaiverApplied,
          total_true_up: result.totalTrueUp,
          total_net_fee: result.totalNetFee,
          partners: result.partners.map((p) => ({
            partner_id: p.partnerId,
            exempt: p.exempt,
            gross_fee_before_discount: p.grossFeeBeforeDiscount,
            discount_amount: p.discountAmount,
            gross_fee: p.grossFee,
            prior_carryforward_in: p.priorCarryforwardIn,
            current_offset_share: p.currentOffsetShare,
            applied_offset: p.appliedOffset,
            carryforward_out: p.carryforwardOut,
            waiver_applied: p.waiverApplied,
            true_up_adjustment: p.trueUpAdjustment,
            net_fee: p.netFee,
            fee_line_gross: p.feeLineGross,
          })),
          notice_report: noticeReport
            ? {
                verification_status: noticeReport.status,
                missing_partner_ids: noticeReport.missingPartnerIds,
                items_checked: noticeReport.itemsChecked,
                verified_full_count: noticeReport.verifiedFullCount,
                rounding_delta_count: noticeReport.roundingDeltaCount,
                disagreement_count: noticeReport.disagreementCount,
                partial_count: noticeReport.partialCount,
                not_evaluated_count: noticeReport.notEvaluatedCount,
                total_reported: noticeReport.totalReported,
                total_expected: noticeReport.totalExpected,
                total_material_variance: noticeReport.totalMaterialVariance,
                total_abs_material_variance: noticeReport.totalAbsMaterialVariance,
                total_rounding_delta: noticeReport.totalRoundingDelta,
                items: noticeReport.items.map((it) => ({
                  item_id: it.itemId,
                  partner_id: it.partnerId,
                  category: it.category,
                  reported_amount: it.reportedAmount,
                  expected_amount: it.expectedAmount,
                  variance: it.variance,
                  coverage_status: it.coverageStatus,
                  variance_bucket: it.varianceBucket,
                  sec_pattern_tag: it.secPatternTag,
                  counts_in_total: it.countsInTotal,
                })),
              }
            : null,
        }),
      );
    } catch (err) {
      outChunks.push(
        JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  if (outChunks.length > 0) {
    process.stdout.write(`${outChunks.join("\n")}\n`);
  }
}

await main();
