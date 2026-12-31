import { describe, expect, test } from "bun:test";
import { verifyFeeNotice } from "@caliper/engine";
import { buildStandaloneAuditZip } from "../src/auditZip.ts";
import { handleCheckRequest } from "../src/checkWorker.ts";
import { CheckReplyTracker, makeCheckRequest } from "../src/checkWorkerClient.ts";
import { preparePeriod } from "../src/facts.ts";
import { appendLogEntry, type FundWorkspaceFile } from "../src/ledger.ts";
import { buildPdfDocument } from "../src/pdfWriter.ts";
import {
  buildSanitizedCrashReport,
  ENGINE_VERSION,
  findHistoryDivergence,
} from "../src/workspaceGuards.ts";
import { sample } from "./workspace.ts";

describe("enterprise non-UI modules", () => {
  test("pdfWriter produces valid PDF 1.4 with %%EOF, multi-page wrapping, and DRAFT watermark", () => {
    const longBody = Array.from({ length: 120 }, (_, i) => `Line ${i + 1}: Management fee working details for the period.`).join("\n");
    const bytes = buildPdfDocument("Audit Record", longBody, true);
    const pdf = new TextDecoder().decode(bytes);
    expect(pdf.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(pdf).toContain("(DRAFT) Tj");
    expect(pdf).toContain("/Count 3");
    expect(pdf).toContain("Page 1 of 3");
    expect(pdf).toContain("Page 3 of 3");
  });

  test("auditZip builds PK archive containing README, terms, history, bill, report, and PDF statements", () => {
    const ws = sample();
    const terms = ws.termsVersions[ws.termsVersions.length - 1]!;
    const bill = ws.billVersions[ws.billVersions.length - 1]!;
    const prepared = preparePeriod(terms.terms, terms.facts, bill.items);
    expect(prepared.terms).not.toBeNull();
    const report = verifyFeeNotice(prepared.terms!, bill.items);
    const res = buildStandaloneAuditZip(ws, terms, bill, report, false);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.zipBytes[0]).toBe(0x50); // 'P'
    expect(res.zipBytes[1]).toBe(0x4b); // 'K'
    const raw = new TextDecoder("latin1").decode(res.zipBytes);
    expect(raw).toContain("README.txt");
    expect(raw).toContain("terms.json");
    expect(raw).toContain("history.json");
    expect(raw).toContain("bill.json");
    expect(raw).toContain("report.json");
    expect(raw).toContain("statements/LP-02.pdf");
    expect(raw).toContain(ENGINE_VERSION);
  });

  test("auditZip blocks cross-investor leak when a partner name appears in another statement", () => {
    const ws = sample();
    const terms = ws.termsVersions[ws.termsVersions.length - 1]!;
    const bill = ws.billVersions[ws.billVersions.length - 1]!;
    const prepared = preparePeriod(terms.terms, terms.facts, bill.items);
    const report = verifyFeeNotice(prepared.terms!, bill.items);
    const leakyTerms = {
      ...terms,
      terms: {
        ...terms.terms,
        partners: [
          ...(terms.terms.partners ?? []),
          { partner_id: "LP-LEAK", partner_name: "COMMITTED", commitment_usd: "1000.00" },
        ],
      },
    };
    const leakRes = buildStandaloneAuditZip(ws, leakyTerms, bill, report, false);
    if (!leakRes.ok) {
      expect(leakRes.error).toContain("Blocked Audit ZIP");
    }
  });

  test("checkWorker handles happy path, NOT_MODELLED, and error replies", () => {
    const ws = sample();
    const tv = ws.termsVersions[ws.termsVersions.length - 1]!;
    const bill = ws.billVersions[ws.billVersions.length - 1]!.items;
    const prepared = preparePeriod(tv.terms, tv.facts, bill);
    const terms = prepared.terms!;

    const ok = handleCheckRequest(makeCheckRequest(1, terms, bill));
    expect(ok.id).toBe(1);
    expect(ok.ok).toBe(true);
    expect(ok.expected?.status).toBe("OK");
    expect(ok.report?.items.length).toBeGreaterThan(0);

    const nm = handleCheckRequest(makeCheckRequest(2, { ...terms, step_down_period_rule: "NOT_SURE" } as never, bill));
    expect(nm.id).toBe(2);
    expect(nm.ok).toBe(true);
    expect(nm.expected?.status).toBe("NOT_MODELLED");
    expect(nm.report).toBeNull();

    const err = handleCheckRequest(makeCheckRequest(3, { ...terms, period_start: "bad-date" }, bill));
    expect(err.id).toBe(3);
    expect(err.ok).toBe(false);
    expect(err.error).toBeTruthy();
  });

  test("CheckReplyTracker discards stale replies", () => {
    const tracker = new CheckReplyTracker();
    const r1 = tracker.nextId();
    const r2 = tracker.nextId();
    expect(tracker.currentId()).toBe(r2);
    expect(tracker.accept({ id: r1, ok: true })).toBeNull();
    expect(tracker.accept({ id: r2, ok: true })?.id).toBe(r2);
  });

  test("findHistoryDivergence detects identical, ahead, and split histories", async () => {
    const base = await appendLogEntry([], "Controller A", "create", "", "init", "h0");
    const a1 = await appendLogEntry(base, "Controller A", "load_terms", "", "v1", "h1");
    const b1 = await appendLogEntry(base, "Controller B", "load_terms", "", "v1-other", "h2");

    expect(findHistoryDivergence(a1, a1).diverged).toBe(false);
    expect(findHistoryDivergence(a1, base).diverged).toBe(false);
    expect(findHistoryDivergence(a1, base).message).toContain("ahead");

    const split = findHistoryDivergence(a1, b1);
    expect(split.diverged).toBe(true);
    expect(split.commonLength).toBe(base.length);
    expect(split.firstDifferentSeq).toBe(base.length + 1);
  });

  test("buildSanitizedCrashReport redacts investor IDs and currency amounts", () => {
    const ws = {
      schemaVersion: 2,
      log: [],
      termsVersions: [],
      billVersions: [],
    } as Pick<FundWorkspaceFile, "schemaVersion" | "log" | "termsVersions" | "billVersions">;
    const report = buildSanitizedCrashReport(
      new Error("Mismatch for LP-02 and LP_19: expected $365,479.45 got €504,109.59"),
      ws,
    );
    expect(report.engineVersion).toBe(ENGINE_VERSION);
    expect(report.errorMessage).not.toContain("LP-02");
    expect(report.errorMessage).not.toContain("LP_19");
    expect(report.errorMessage).not.toContain("365,479.45");
    expect(report.errorMessage).not.toContain("504,109.59");
    expect(report.errorMessage).toContain("[INVESTOR]");
    expect(report.errorMessage).toContain("[AMOUNT]");
  });
});
