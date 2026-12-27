/**
 * Standalone Audit ZIP builder (readable without Caliper).
 * Bundles terms + sources, original bill, history log with chain tip hash,
 * engine version, and leakage-checked per-investor PDF statements.
 */

import type { NoticeVerificationReport } from "@caliper/engine";
import type { BillVersion, FundWorkspaceFile, TermsVersion } from "./ledger.ts";
import { buildPdfDocument } from "./pdfWriter.ts";
import { buildInvestorStatementText } from "./statements.ts";
import { ENGINE_VERSION } from "./workspaceGuards.ts";
import { buildZip, type ZipEntry } from "./zipWriter.ts";

export function buildStandaloneAuditZip(
  ws: FundWorkspaceFile,
  terms: TermsVersion,
  bill: BillVersion | null,
  report: NoticeVerificationReport | null,
  isSigned: boolean,
): { ok: true; zipBytes: Uint8Array; fileCount: number } | { ok: false; error: string } {
  const enc = new TextEncoder();
  const lastHash = ws.log.length > 0 ? ws.log[ws.log.length - 1]!.hash : "NONE";
  const entries: ZipEntry[] = [
    {
      name: "README.txt",
      content: enc.encode(
        [
          "Caliper Standalone Audit File",
          `Fund: ${terms.terms.fund_name} (${terms.terms.fund_id})`,
          `Period: ${terms.terms.period_label}`,
          `Terms version: v${terms.version}`,
          `Bill version: ${bill ? `v${bill.version} (${bill.fileName})` : "None"}`,
          `Status: ${isSigned ? "Signed off (name not proven)" : "DRAFT"}`,
          `Engine version: ${ENGINE_VERSION}`,
          `History entries: ${ws.log.length}`,
          `Chain tip SHA-256: ${lastHash}`,
          "",
          "Names were typed, not proven.",
        ].join("\n"),
      ),
    },
    {
      name: "terms.json",
      content: enc.encode(JSON.stringify(terms, null, 2)),
    },
    {
      name: "history.json",
      content: enc.encode(JSON.stringify({ lastHash, entries: ws.log }, null, 2)),
    },
  ];

  if (bill) {
    entries.push({
      name: "bill.json",
      content: enc.encode(JSON.stringify(bill, null, 2)),
    });
  }

  if (report) {
    entries.push({
      name: "report.json",
      content: enc.encode(JSON.stringify(report, null, 2)),
    });
    const partners = terms.terms.partners ?? [];
    for (const p of partners) {
      const text = buildInvestorStatementText(p, report, isSigned);
      for (const other of partners) {
        if (other.partner_id === p.partner_id) continue;
        if (text.includes(other.partner_id)) {
          return {
            ok: false,
            error: `Blocked Audit ZIP: statement for ${p.partner_id} contained ${other.partner_id}.`,
          };
        }
        const otherName = (other.partner_name ?? "").trim();
        if (otherName.length >= 4 && text.includes(otherName)) {
          return {
            ok: false,
            error: `Blocked Audit ZIP: statement for ${p.partner_id} contained name "${otherName}".`,
          };
        }
      }
      const safeId = p.partner_id.replace(/[^a-zA-Z0-9_-]/g, "_");
      entries.push({
        name: `statements/${safeId}.pdf`,
        content: buildPdfDocument(`${report.fundName} - ${p.partner_id}`, text, !isSigned),
      });
    }
  }

  return { ok: true, zipBytes: buildZip(entries), fileCount: entries.length };
}
