/**
 * Standalone Audit ZIP builder (readable without Caliper).
 * Bundles terms + sources, original bill (including present-not-checked
 * notice lines), history log with chain tip hash, saved tie-outs and their
 * workpapers, engine version, and leakage-checked per-investor PDF
 * statements. Every file carries the GP-only caveat.
 */

import type { NoticeVerificationReport } from "@caliper/engine";
import { GP_ONLY_CAVEAT, GP_ONLY_CAVEAT_SENTENCE } from "./caveat.ts";
import { latestTieOut, type BillVersion, type FundWorkspaceFile, type TermsVersion } from "./ledger.ts";
import { buildPdfDocument } from "./pdfWriter.ts";
import { buildInvestorStatementText } from "./statements.ts";
import { ENGINE_VERSION } from "./workspaceGuards.ts";
import { buildZip, type ZipEntry } from "./zipWriter.ts";

function containsWholeId(text: string, id: string): boolean {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}($|[^A-Za-z0-9_-])`).test(text);
}

export function buildStandaloneAuditZip(
  ws: FundWorkspaceFile,
  terms: TermsVersion,
  bill: BillVersion | null,
  report: NoticeVerificationReport | null,
  isSigned: boolean,
): { ok: true; zipBytes: Uint8Array; fileCount: number } | { ok: false; error: string } {
  const enc = new TextEncoder();
  const lastHash = ws.log.length > 0 ? ws.log[ws.log.length - 1]!.hash : "NONE";
  const notChecked = bill?.notChecked ?? [];
  const tieOuts = ws.tieOuts ?? [];
  const latest = latestTieOut(ws, terms.version);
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
          `Present on the notice, not checked: ${notChecked.length} line(s)` +
            (notChecked.length
              ? ` — ${notChecked.map((l) => `${l.type} ${l.amount} (row ${l.row})`).join("; ")}`
              : ""),
          latest
            ? `Tie-out: v${latest.version} saved by ${latest.savedBy} at ${latest.savedAt}, ` +
              `${latest.result.verdict ?? "no verdict"}, expected ${latest.result.expected ?? "not known"}, ` +
              `filed ${latest.result.filed ?? "not known"} (see tie-out-workpaper.txt)`
            : "Tie-out: none saved in the fund file.",
          "",
          GP_ONLY_CAVEAT_SENTENCE,
          "Names were typed, not proven.",
        ].join("\n"),
      ),
    },
    {
      name: "terms.json",
      content: enc.encode(JSON.stringify({ caveat: GP_ONLY_CAVEAT, ...terms }, null, 2)),
    },
    {
      name: "history.json",
      content: enc.encode(
        JSON.stringify({ caveat: GP_ONLY_CAVEAT, lastHash, entries: ws.log }, null, 2),
      ),
    },
  ];

  if (bill) {
    entries.push({
      name: "bill.json",
      content: enc.encode(JSON.stringify({ caveat: GP_ONLY_CAVEAT, ...bill }, null, 2)),
    });
  }

  if (tieOuts.length > 0) {
    entries.push({
      name: "tie-outs.json",
      content: enc.encode(JSON.stringify({ caveat: GP_ONLY_CAVEAT, tieOuts }, null, 2)),
    });
    entries.push({
      name: "tie-out-workpaper.txt",
      content: enc.encode(
        tieOuts
          .map((t) => `--- Tie-out v${t.version} (terms v${t.termsVersion}) ---\n${t.workpaper}`)
          .join("\n\n"),
      ),
    });
  }

  if (report) {
    entries.push({
      name: "report.json",
      content: enc.encode(JSON.stringify({ caveat: GP_ONLY_CAVEAT, ...report }, null, 2)),
    });
    const partners = terms.terms.partners ?? [];
    for (const p of partners) {
      const text = buildInvestorStatementText(p, report, isSigned, notChecked);
      for (const other of partners) {
        if (other.partner_id === p.partner_id) continue;
        if (containsWholeId(text, other.partner_id)) {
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
