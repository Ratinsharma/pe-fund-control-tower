import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { makeEmptyWorkspace } from "../src/App.tsx";
import { AuditorRecord } from "../src/AuditorRecord.tsx";
import { buildStandaloneAuditZip } from "../src/auditZip.ts";
import { GP_ONLY_CAVEAT } from "../src/caveat.ts";
import {
  loadSessionAutosave,
  saveSessionAutosave,
  type SessionStore,
} from "../src/demo.ts";
import { parseIlpaNotice } from "../src/ilpaImport.ts";
import {
  billVersionFromLoad,
  describeChanges,
  latestTieOut,
  parseWorkspaceFile,
  record,
  recordEdits,
  verifyRecordedState,
  verifyWorkspace,
  type FundWorkspaceFile,
} from "../src/ledger.ts";
import { buildPdfDocument } from "../src/pdfWriter.ts";
import { reviewPeriod } from "../src/review.ts";
import { exportFeesCsv } from "../src/rowModel.ts";
import { buildAllStatementsZip, buildInvestorStatementText } from "../src/statements.ts";
import {
  EMPTY_TIE_OUT,
  recordTieOut,
  tieOut,
  tieOutWorkpaper,
  type TieOutInput,
} from "../src/tieOut.ts";
import { logged, sample } from "./workspace.ts";

function fakeStore(): SessionStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const EXPENSES = [
  {
    row: 11,
    type: "Capital Call: Partnership Expenses",
    description: "Partnership expenses",
    amount: "12000",
  },
];

/**
 * Hand-worked tie-out: $80,000,000 commitments x 1.5%/yr / 4 = $300,000.
 * Filed as printed 310 in $000 = $310,000. Difference +$10,000, tolerance
 * half the $000 unit = $500, so MISMATCH. Implied basis =
 * 310,000 / (0.015/4) = 310,000 / 0.00375 = $82,666,666.67, which is
 * $2,666,666.67 (3.3333%) above the $80,000,000 entered.
 */
const TIE_OUT: TieOutInput = {
  ...EMPTY_TIE_OUT,
  fundName: "Hand Worked Fund",
  periodStart: "2026-01-01",
  periodEnd: "2026-03-31",
  basis: "COMMITTED_CAPITAL",
  annualRate: "0.015",
  basisAmount: "80000000",
  basisDocument: "Audited accounts 2026",
  basisPage: "14",
  totalCommitments: "80000000",
  filedFee: "310",
  feeDocument: "Audited accounts 2026",
  feePage: "15",
  roundingUnit: "1000",
  // Disclosed none (blank would be not-disclosed, no verdict) and billed
  // in arrears, so the hand-worked arithmetic above is the verdict shown.
  offsetDisclosed: "0",
  waiverDisclosed: "0",
  billingTiming: "IN_ARREARS",
};

describe("history check after reload: rate changed, reloaded, saved", () => {
  test("the typed rate edit is logged with old and new values, not absorbed", async () => {
    const recorded = await logged(); // sample rate 0.02 is in the history
    const typed = structuredClone(recorded);
    typed.termsVersions[0]!.terms.annual_fee_rate_pre = "0.03";

    // Before logging, the edited state does NOT match its history.
    expect((await verifyWorkspace(typed)).ok).toBe(false);
    expect(describeChanges(recorded, typed)?.oldValue).toContain(
      'annual_fee_rate_pre = "0.02"',
    );

    // Reload: autosave keeps current apart from the logged baseline.
    const store = fakeStore();
    expect(saveSessionAutosave(store, typed, recorded, recorded)).toBe(true);
    const restored = loadSessionAutosave<FundWorkspaceFile>(store)!;
    expect(restored.legacy).toBe(false);
    expect(restored.current.termsVersions[0]!.terms.annual_fee_rate_pre).toBe("0.03");
    expect(restored.logged.termsVersions[0]!.terms.annual_fee_rate_pre).toBe("0.02");
    expect((await verifyRecordedState(restored.logged)).ok).toBe(true);

    // Save: pending edit gets its own EDIT entry, then the SAVE entry.
    let file = await recordEdits(restored.logged, restored.current, "Alice");
    file = await record(file, "Alice", "SAVE_FILE", "", "Saved to a file");
    const edit = file.log.find((e) => e.action === "EDIT")!;
    expect(edit.oldValue).toContain('annual_fee_rate_pre = "0.02"');
    expect(edit.newValue).toContain('annual_fee_rate_pre = "0.03"');
    expect((await verifyWorkspace(parseWorkspaceFile(JSON.stringify(file)))).ok).toBe(true);
  });

  test("tampering with the logged baseline itself fails the check", async () => {
    const recorded = await logged();
    const tampered = structuredClone(recorded);
    tampered.termsVersions[0]!.terms.annual_fee_rate_pre = "0.03";
    expect((await verifyRecordedState(tampered)).ok).toBe(false);
  });

  test("a legacy autosave whose state differs from its history is flagged, not trusted", async () => {
    const recorded = await logged();
    const edited = structuredClone(recorded);
    edited.termsVersions[0]!.terms.annual_fee_rate_pre = "0.03";
    const store = fakeStore();
    store.setItem("caliper-session-autosave-v1", JSON.stringify(edited));
    const restored = loadSessionAutosave<FundWorkspaceFile>(store)!;
    expect(restored.legacy).toBe(true);
    expect((await verifyRecordedState(restored.current)).ok).toBe(false);
  });

  test("a blank file has no history yet; bills without history fail", async () => {
    expect((await verifyRecordedState(makeEmptyWorkspace())).ok).toBe(true);
    const noLog = { ...sample(), log: [] };
    expect((await verifyRecordedState(noLog)).ok).toBe(false);
  });
});

describe("tie-out saved into the fund file and history", () => {
  test("hand-worked figures, workpaper and log entry all persist", async () => {
    const r = tieOut(TIE_OUT);
    expect(r.expected).toBe("300000.00");
    expect(r.filed).toBe("310000.00");
    expect(r.difference).toBe("10000.00");
    expect(r.tolerance).toBe("500.00");
    expect(r.verdict).toBe("MISMATCH");
    expect(r.impliedBasis).toBe("82666666.67");
    expect(r.basisDifference).toBe("2666666.67");
    expect(r.basisDifferencePct).toBe("3.3333");

    // Unsaved workpaper must not claim to be in the fund file.
    const unsaved = tieOutWorkpaper(TIE_OUT, r);
    expect(unsaved).toContain(GP_ONLY_CAVEAT);
    expect(unsaved).toContain("NOT saved in the fund file yet");

    const ws = await recordTieOut(
      await logged(),
      "Alice",
      1,
      TIE_OUT,
      "2026-04-01T10:00:00Z",
    );
    const reopened = parseWorkspaceFile(JSON.stringify(ws));
    const saved = latestTieOut(reopened, 1)!;
    expect(saved.input.basisAmount).toBe("80000000");
    expect(saved.input.filedFee).toBe("310");
    expect(saved.result.expected).toBe("300000.00");
    expect(saved.workpaper).toContain("Saved in the fund file history by Alice");
    expect(saved.workpaper).toContain(GP_ONLY_CAVEAT);
    expect(saved.workpaper).toContain("310 x rounding unit 1000 = 310000.00");
    const entry = reopened.log[reopened.log.length - 1]!;
    expect(entry.action).toBe("SAVE_TIE_OUT");
    expect(entry.newValue).toContain("MISMATCH");
    expect(entry.newValue).toContain("expected 300000.00");
    expect((await verifyWorkspace(reopened)).ok).toBe(true);

    // Editing the saved tie-out inputs in the file breaks the check.
    const tampered = parseWorkspaceFile(JSON.stringify(ws));
    tampered.tieOuts![0]!.input.basisAmount = "90000000";
    expect((await verifyWorkspace(tampered)).ok).toBe(false);
  });
});

describe("part of the notice is saved, not dropped", () => {
  test("ILPA expenses and header facts land in the saved bill version", async () => {
    const rows: string[][] = [
      ["", "ILPA Capital Call & Distribution Template", "", "", "", "Notice Date", "2017-01-05"],
      ["", "", "", "", "", "Due Date", "2017-01-19"],
      ["", "Fund Name", "EDG-Style Test Fund II, L.P. (synthetic)"],
      ["", "Fund Currency", "USD"],
      ["", "LP / ID Number", "LP-01"],
      ["", "LP Commitment", "100000000"],
      ["", "Transaction Description", "", "", "Transaction Type", "", "", "LP Amount"],
      ["", "Management fees", "", "", "Capital Call: Management Fees", "", "", "300000"],
      ["", "Partnership expenses", "", "", "Capital Call: Partnership Expenses", "", "", "12000"],
      ["", "Supplemental Calculations - Optional"],
      ["", "Gross Calculation", "300000"],
      ["", "Waiver Amount", "0"],
      ["", "Fee Offset", "0"],
      ["", "Capital Call: Management Fees (Investor #X)", "300000"],
    ];
    const res = parseIlpaNotice(rows);
    if (!res.ok) throw new Error(res.error.message);
    // Checked total is the fee only: 300,000, expenses excluded.
    expect(res.totalCents).toBe("300000.00");

    const bill = billVersionFromLoad({
      version: 2,
      savedAt: "2017-01-06T10:00:00Z",
      savedBy: "Alice",
      fileName: "notice.xlsx",
      totalReported: res.totalCents,
      termsVersion: 1,
      items: res.items,
      noticeMeta: res.meta,
    });
    const ws = await record(
      { ...sample(), activeBillVersion: 2, billVersions: [...sample().billVersions, bill] },
      "Alice",
      "LOAD_BILL",
      "v1",
      "v2",
    );
    const reopened = parseWorkspaceFile(JSON.stringify(ws));
    const savedBill = reopened.billVersions.find((b) => b.version === 2)!;
    expect(savedBill.notChecked).toEqual([
      {
        row: 9,
        type: "Capital Call: Partnership Expenses",
        description: "Partnership expenses",
        amount: "12000",
      },
    ]);
    expect(savedBill.noticeMeta?.lpId).toBe("LP-01");
    expect(savedBill.noticeMeta?.supplemental.net).toBe("300000");
    expect((await verifyWorkspace(reopened)).ok).toBe(true);
  });
});

describe("caveat on every export", () => {
  async function fixture() {
    let ws = await logged();
    ws = await recordTieOut(ws, "Alice", 1, TIE_OUT, "2026-04-01T10:00:00Z");
    ws.billVersions[0]!.notChecked = structuredClone(EXPENSES);
    ws = await record(ws, "Alice", "LOAD_BILL", "v1", "v1 with expenses");
    const terms = ws.termsVersions[0]!;
    const bill = ws.billVersions[0]!;
    const { report } = reviewPeriod(terms, bill);
    if (!report) throw new Error("sample report missing");
    return { ws, terms, bill, report };
  }

  test("CSV, statements, PDF, audit ZIP and print all carry it and the expenses", async () => {
    const { ws, terms, bill, report } = await fixture();

    const csv = exportFeesCsv(report.items, EXPENSES);
    expect(csv).toContain(GP_ONLY_CAVEAT);
    expect(csv).toContain("PRESENT_NOT_CHECKED");
    expect(csv).toContain("Partnership Expenses");
    expect(csv).toContain("12000");

    const partner = terms.terms.partners![0]!;
    const statement = buildInvestorStatementText(partner, report, false, EXPENSES);
    expect(statement).toContain(GP_ONLY_CAVEAT);
    expect(statement).toContain("Present on the notice, not checked");
    expect(statement).toContain("12000");

    const statementsZip = buildAllStatementsZip([partner], report, false, EXPENSES);
    if (!statementsZip.ok) throw new Error(statementsZip.error);
    expect(new TextDecoder().decode(statementsZip.zipBytes)).toContain(GP_ONLY_CAVEAT);

    const pdf = new TextDecoder().decode(buildPdfDocument("Statement", "Body", false));
    expect(pdf).toContain(GP_ONLY_CAVEAT);

    const audit = buildStandaloneAuditZip(ws, terms, bill, report, false);
    if (!audit.ok) throw new Error(audit.error);
    const zipText = new TextDecoder().decode(audit.zipBytes);
    expect(zipText).toContain(GP_ONLY_CAVEAT);
    expect(zipText).toContain("tie-out-workpaper.txt");
    expect(zipText).toContain("tie-outs.json");
    expect(zipText).toContain("Partnership Expenses");
    expect(zipText).toContain("expected 300000.00");
    expect(zipText).toContain("statements/LP-02.pdf");

    const { expected } = reviewPeriod(terms, bill);
    const html = renderToStaticMarkup(
      <AuditorRecord
        {...{ ws, terms, bill, report, expected, isSigned: false }}
        chainOk
        fmt={(v) => `$${v}`}
      />,
    )
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
    expect(html).toContain(GP_ONLY_CAVEAT);
    expect(html).toContain("Present on the notice, not checked");
    expect(html).toContain("Partnership expenses");
    expect(html).toContain("Tie out fund total");
    expect(html).toContain("300000.00");
    expect(html).toContain("Saved in the fund file history by Alice");
  });
});

describe("blank fund, not the sample trap", () => {
  test("blank workspace has no sample terms, rates, dates, investors or bill", () => {
    const blank = makeEmptyWorkspace();
    const terms = blank.termsVersions[0]!;
    expect(terms.terms.fund_name).toBe("Untitled Fund");
    expect(terms.terms.fund_id).not.toBe("NORTHSTAR-IV");
    expect(terms.terms.annual_fee_rate_pre).toBe("");
    expect(terms.terms.annual_fee_rate_post).toBe("");
    expect(terms.terms.period_start).toBe("");
    expect(terms.terms.period_end).toBe("");
    expect(terms.terms.partners).toEqual([]);
    expect(terms.sources).toEqual({});
    expect(blank.billVersions).toEqual([]);
    expect(blank.approvalLimitUsd).toBe("");
    const review = reviewPeriod(terms, null);
    expect(review.report).toBeNull();
    expect(review.problems.map((p) => p.message).join(" ")).toContain("No investors");
  });

  test("workpaper print shows the workpaper ancestors, not a blank page", () => {
    const css = readFileSync(join(import.meta.dir, "..", "src", "styles.css"), "utf8");
    expect(css).toContain('.stack>*:has(.print-workpaper)');
  });

  test("the New fund button starts blank; sample is a separate button", () => {
    const src = readFileSync(join(import.meta.dir, "..", "src", "App.tsx"), "utf8");
    expect(src).toContain("New fund (blank)");
    expect(src).toContain("Start with a blank fund");
    expect(src).toContain('"CREATE_BLANK_FUND"');
    // Start-with-my-fund must not just show setup over whatever (sample) is loaded.
    expect(src).not.toContain('onClick={() => setView("setup")}>Start with my fund');
  });
});
