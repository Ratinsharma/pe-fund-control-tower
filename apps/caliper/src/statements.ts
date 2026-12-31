/**
 * Investor statement generator with strict cross-investor leakage check.
 * Before any statement enters the ZIP, it is verified to contain NO other
 * investor's ID or name.
 */

import type { NoticeVerificationReport, PartnerFeeOverrideInput } from "@caliper/engine";
import { GP_ONLY_CAVEAT_SENTENCE } from "./caveat.ts";
import type { NotCheckedNoticeLine } from "./ledger.ts";
import { buildZip, type ZipEntry } from "./zipWriter.ts";

export interface StatementCheckResult {
  ok: boolean;
  entries: ZipEntry[];
  leaked?: { ownerId: string; leakedId: string };
}

export function buildInvestorStatementText(
  partner: PartnerFeeOverrideInput,
  report: NoticeVerificationReport,
  isSigned: boolean,
  notChecked: readonly NotCheckedNoticeLine[] = [],
): string {
  const lines = report.items.filter((i) => i.partnerId === partner.partner_id);
  const header = [
    `${report.fundName} — Investor Fee Statement`,
    `Period: ${report.periodLabel} | Status: ${isSigned ? "Signed off (name not proven)" : "DRAFT"}`,
    `Investor: ${partner.partner_id}${partner.partner_name ? ` (${partner.partner_name})` : ""}`,
    `Commitment: ${report.currency} ${String(partner.commitment_usd)}`,
    "",
  ];
  const body =
    lines.length === 0
      ? ["No lines for this investor on the active bill."]
      : lines.flatMap((line) => [
          `Line: ${line.category.replace(/_/g, " ")}`,
          `  Billed: ${report.currency} ${line.reportedAmount}`,
          `  Expected: ${line.expectedAmount !== null ? `${report.currency} ${line.expectedAmount}` : "Not checked"}`,
          `  Difference: ${line.variance !== null ? `${report.currency} ${line.variance}` : "Not checked"}`,
          `  Note: ${line.plainCause ?? line.explanation}`,
          "",
        ]);
  const unmodelled =
    notChecked.length === 0
      ? []
      : [
          "Present on the notice, not checked (not in the checked total):",
          ...notChecked.map(
            (l) => `  ${l.type}: ${report.currency} ${l.amount} — ${l.description} (notice row ${l.row})`,
          ),
          "",
        ];
  return [
    ...header,
    ...body,
    ...unmodelled,
    GP_ONLY_CAVEAT_SENTENCE,
    "Names were typed, not proven. Generated locally with Caliper.",
  ].join("\n");
}

export function buildAllStatementsZip(
  partners: readonly PartnerFeeOverrideInput[],
  report: NoticeVerificationReport,
  isSigned: boolean,
  notChecked: readonly NotCheckedNoticeLine[] = [],
): { ok: true; zipBytes: Uint8Array; count: number } | { ok: false; error: string } {
  const enc = new TextEncoder();
  const entries: ZipEntry[] = [];

  for (const p of partners) {
    const text = buildInvestorStatementText(p, report, isSigned, notChecked);
    // Strict cross-investor leakage check
    for (const other of partners) {
      if (other.partner_id === p.partner_id) continue;
      if (text.includes(other.partner_id)) {
        return {
          ok: false,
          error: `Blocked ZIP export: statement for ${p.partner_id} contained ${other.partner_id}.`,
        };
      }
      const otherName = (other.partner_name ?? "").trim();
      if (otherName.length >= 4 && text.includes(otherName)) {
        return {
          ok: false,
          error: `Blocked ZIP export: statement for ${p.partner_id} contained name "${otherName}".`,
        };
      }
    }
    const safeId = p.partner_id.replace(/[^a-zA-Z0-9_-]/g, "_");
    entries.push({
      name: `${report.fundId}-${report.periodLabel.replace(/[^a-zA-Z0-9_-]/g, "_")}-${safeId}.txt`,
      content: enc.encode(text),
    });
  }

  return { ok: true, zipBytes: buildZip(entries), count: entries.length };
}
