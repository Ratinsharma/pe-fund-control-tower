import { describe, expect, test } from "bun:test";
import { verifyFeeNotice } from "@caliper/engine";
import { isIlpaNotice, parseBillWorkbook, parseIlpaNotice } from "../src/ilpaImport.ts";
import { makeWorkbook } from "./makeXlsx.ts";

/**
 * Rows in the ILPA v2.0 layout: header block, then the transaction table
 * (description col B, type col E, LP amount col H), then the supplemental
 * management-fee working. Figures are the synthetic EDG/TZP-style notices:
 * EDG billed $300,000 where $240,000 was correct; TZP billed $1,000,000
 * where $960,000 was correct. The working is in test-files/RESULTS.md of
 * the pilot pack and in the engine cause tests.
 */
function ilpaRows(patch: { lpId?: string; lines?: string[][]; net?: string } = {}): string[][] {
  const lines = patch.lines ?? [
    ["", "Capital Call: Management Fees Q1 2017 (inside commitment)", "", "", "Capital Call: Management Fees", "", "", "300000", "Decrease", "-300000", "300000", "Inside"],
  ];
  return [
    ["", "ILPA Capital Call & Distribution Template", "", "", "", "Notice Date", "2017-01-05"],
    ["", "", "", "", "", "Due Date", "2017-01-19"],
    ["", "Fund Name", "EDG-Style Test Fund II, L.P. (synthetic)"],
    ["", "Fund Currency", "USD"],
    ["", "Fund Size", "100000000"],
    ["", "LP / ID Number", patch.lpId ?? "LP-01"],
    ["", "LP Commitment", "100000000"],
    ["", "Transaction Description", "", "", "Transaction Type", "", "", "LP Amount\n(Input Positive Values)", "Impact on Unfunded Commitment\n(Increase/Decrease)", "Impact on Unfunded Commitment\n(Value)", "Net Amount \nCalled / (Distributed)\n(Value)", "Inside / Outside Fund"],
    ...lines,
    ["", "Supplemental Calculations - Optional"],
    ["", "Management Fee Calculation (per Section X.X of LPA)"],
    ["", "Time Period", "Q1 2017 (1 Jan 2017 - 31 Mar 2017)"],
    ["", "Gross Calculation", "300000"],
    ["", "Waiver Amount", "0"],
    ["", "Fee Offset", "0"],
    ["", "Capital Call: Management Fees (Investor #X)", patch.net ?? "300000"],
  ];
}

describe("ILPA Capital Call & Distribution adapter", () => {
  test("reads a fee-only notice into one bill line with its header facts", () => {
    const rows = ilpaRows();
    expect(isIlpaNotice(rows)).toBe(true);
    const res = parseIlpaNotice(rows);
    if (!res.ok) throw new Error(res.error.message);
    expect(res.items).toEqual([
      {
        item_id: "ILPA-9",
        partner_id: "LP-01",
        partner_name: "",
        category: "MANAGEMENT_FEE",
        reported_amount: "300000.00",
        deal_id: "",
        description: "Capital Call: Management Fees Q1 2017 (inside commitment)",
      },
    ]);
    expect(res.totalCents).toBe("300000.00");
    expect(res.meta).toMatchObject({
      fundName: "EDG-Style Test Fund II, L.P. (synthetic)",
      currency: "USD",
      lpId: "LP-01",
      lpCommitment: "100000000",
      noticeDate: "2017-01-05",
      dueDate: "2017-01-19",
      supplemental: { gross: "300000", waiver: "0", offset: "0", net: "300000" },
    });
  });

  test("carries an investment call beside the fee", () => {
    const res = parseIlpaNotice(
      ilpaRows({
        lines: [
          ["", "Call for follow-on investment into XYZ company", "", "", "Capital Call: Investments", "", "", "20000", "Decrease", "-20000", "20000", "Inside"],
          ["", "Capital Call: Management Fees Q1 2017 (inside commitment)", "", "", "Capital Call: Management Fees", "", "", "300000", "Decrease", "-300000", "300000", "Inside"],
        ],
      }),
    );
    if (!res.ok) throw new Error(res.error.message);
    expect(res.items.map((i) => [i.category, i.reported_amount])).toEqual([
      ["CAPITAL_CALL", "20000.00"],
      ["MANAGEMENT_FEE", "300000.00"],
    ]);
    expect(res.totalCents).toBe("320000.00");
  });

  test("tolerates unmodelled lines: present, not checked, fee still read", () => {
    const res = parseIlpaNotice(
      ilpaRows({
        lines: [
          ["", "Capital Call: Management Fees Q1 2017 (inside commitment)", "", "", "Capital Call: Management Fees", "", "", "300000", "Decrease", "-300000", "300000", "Inside"],
          ["", "Income distribution", "", "", "Distribution: Income", "", "", "50000", "No Impact", "0", "-50000", "Inside"],
          ["", "Partnership expenses", "", "", "Capital Call: Partnership Expenses", "", "", "12000", "Decrease", "-12000", "12000", "Inside"],
        ],
      }),
    );
    if (!res.ok) throw new Error(res.error.message);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]!.reported_amount).toBe("300000.00");
    expect(res.totalCents).toBe("300000.00");
    expect(res.meta.notChecked).toEqual([
      { row: 10, type: "Distribution: Income", description: "Income distribution", amount: "50000" },
      { row: 11, type: "Capital Call: Partnership Expenses", description: "Partnership expenses", amount: "12000" },
    ]);
  });

  test("still fail-closed on a bad fee line and on no modelled lines", () => {
    const badFee = parseIlpaNotice(
      ilpaRows({
        lines: [
          ["", "Fees", "", "", "Capital Call: Management Fees", "", "", "-5", "Decrease", "5", "-5", "Inside"],
        ],
      }),
    );
    expect(badFee.ok).toBe(false);
    const noneModelled = parseIlpaNotice(
      ilpaRows({
        lines: [
          ["", "Income distribution", "", "", "Distribution: Income", "", "", "50000", "No Impact", "0", "-50000", "Inside"],
        ],
      }),
    );
    expect(noneModelled.ok).toBe(false);
    if (!noneModelled.ok) expect(noneModelled.error.message).toContain("no modelled");
  });

  test("refuses when the supplemental net fee is not the fee lines", () => {
    const res = parseIlpaNotice(ilpaRows({ net: "240000" }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toContain("300000.00");
  });

  test("refuses a notice with no LP identity", () => {
    const res = parseIlpaNotice(ilpaRows({ lpId: "" }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toContain("LP / ID Number is blank");
  });

  test("Load bill path: ILPA workbook, renamed sheet, and ordinary bill all read", async () => {
    const ilpa = await parseBillWorkbook(
      makeWorkbook(ilpaRows(), { sheetName: "Call & Distribution Template" }),
    );
    if (!ilpa.ok) throw new Error(ilpa.error.message);
    expect(ilpa.sheetName).toBe("Call & Distribution Template");
    expect(ilpa.ilpa?.lpId).toBe("LP-01");
    expect(ilpa.items[0]!.reported_amount).toBe("300000.00");

    const renamed = await parseBillWorkbook(makeWorkbook(ilpaRows()));
    if (!renamed.ok) throw new Error(renamed.error.message);
    expect(renamed.items[0]!.category).toBe("MANAGEMENT_FEE");

    // A saved column mapping applies to ordinary tables, never to an ILPA notice.
    const mapped = await parseBillWorkbook(makeWorkbook(ilpaRows()), () => "garbage");
    if (!mapped.ok) throw new Error(mapped.error.message);
    expect(mapped.items[0]!.reported_amount).toBe("300000.00");

    const ordinary = await parseBillWorkbook(
      makeWorkbook([
        ["item_id", "partner_id", "category", "reported_amount"],
        ["L-1", "LP-01", "MANAGEMENT_FEE", "300000.00"],
      ]),
    );
    if (!ordinary.ok) throw new Error(ordinary.error.message);
    expect(ordinary.ilpa).toBeUndefined();
    expect(ordinary.items[0]!.reported_amount).toBe("300000.00");
  });

  test("TZP-style ILPA notice end to end: $40,000 excess, deferred-interest cause", () => {
    // $400m commitments at 2% for a quarter: gross $2,000,000. Offset owed is
    // the $1,000,000 transaction fee plus $40,000 interest on deferring it,
    // so the correct net fee is $960,000. The notice bills $1,000,000.
    const res = parseIlpaNotice(
      ilpaRows({
        net: "1000000",
        lines: [
          ["", "Capital Call: Management Fees Q1 2023, net of fee offset (inside commitment)", "", "", "Capital Call: Management Fees", "", "", "1000000", "Decrease", "-1000000", "1000000", "Inside"],
        ],
      }),
    );
    if (!res.ok) throw new Error(res.error.message);
    const report = verifyFeeNotice(
      {
        fund_id: "TZP-TEST",
        fund_name: "TZP-Style Test Fund III (synthetic)",
        period_label: "Q1 2023",
        period_start: "2023-01-01",
        period_end: "2023-03-31",
        fee_basis_pre_step_down: "COMMITTED_CAPITAL",
        annual_fee_rate_pre: "0.02",
        step_down_trigger: "NONE",
        day_count: "QUARTERLY_1_4",
        fee_line_basis: "NET",
        offset_percentage: "1",
        partners: [{ partner_id: "LP-01", commitment_usd: "400000000" }],
        portfolio_fee_items: [
          { item_id: "INC-1", portfolio_company: "Gamma Co", fee_type: "TRANSACTION", gross_amount: "1000000" },
          { item_id: "INC-2", portfolio_company: "Gamma Co", fee_type: "DEFERRED_INTEREST", gross_amount: "40000" },
        ],
      },
      res.items,
    );
    expect(report.status).toBe("DISAGREEMENTS_FOUND");
    expect(report.items[0]).toMatchObject({
      reportedAmount: "1000000.00",
      expectedAmount: "960000.00",
      variance: "40000.00",
      causeCode: "DEFERRED_INTEREST_OFFSET_MISSING",
    });
    expect(report.items[0]!.plainCause).toContain("Interest on deferred");
  });
});
