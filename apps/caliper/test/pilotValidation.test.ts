import { describe, expect, test } from "bun:test";
import * as XLSX from "xlsx";
import { verifyFeeNotice } from "@caliper/engine";
import { parseBillWorkbook, parseInvestorsWorkbook } from "../src/xlsxImport.ts";

function makeWorkbook(rows: unknown[][], sheetName = "AdminExport"): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

describe("Pilot validation — wild-format administrator Excel notices", () => {
  test("parses messy Excel with title rows, aliased headers, currency symbols, parenthesized credit, and Grand Total", async () => {
    const investorsBuf = makeWorkbook([
      ["Northstar Buyout IV — Investor Register (Invented)"],
      ["As of 2026-09-30"],
      ["LP ID", "Investor Name", "Committed Capital", "Discount"],
      ["LP-01", "Oak Endowment", "$100,000,000.00", "0.00"],
      ["LP-02", "Harbor Pension", "$100,000,000.00", "0.00"],
    ]);
    const inv = await parseInvestorsWorkbook(investorsBuf);
    expect(inv.ok).toBe(true);
    if (!inv.ok) return;
    expect(inv.items).toHaveLength(2);

    const billBuf = makeWorkbook([
      ["Fund Administrator Quarterly Fee Schedule"],
      ["Generated automatically — Q3 2026"],
      ["Ref", "LP ID", "Investor Name", "Line Type", "Billed Amount", "Memo"],
      ["A-1", "LP-01", "Oak Endowment", "Quarterly Fee", "$500,000.00", "Q3 gross fee"],
      ["A-2", "LP-01", "Oak Endowment", "Offset Credit", "($50,000.00)", "Transaction fee offset"],
      ["A-3", "LP-02", "Harbor Pension", "Quarterly Fee", "$500,000.00", "Q3 gross fee"],
      ["A-4", "LP-02", "Harbor Pension", "Offset Credit", "($50,000.00)", "Transaction fee offset"],
      ["", "Grand Total", "", "", "$900,000.00", ""],
    ]);
    const bill = await parseBillWorkbook(billBuf);
    expect(bill.ok).toBe(true);
    if (!bill.ok) return;
    expect(bill.items).toHaveLength(4);
    expect(bill.items[1]!.category).toBe("FEE_OFFSET");
    expect(bill.items[1]!.reported_amount).toBe("-50000.00");

    const report = verifyFeeNotice(
      {
        fund_id: "PILOT-1",
        fund_name: "Northstar Buyout IV (Pilot)",
        period_label: "Q3 2026",
        period_start: "2026-07-01",
        period_end: "2026-09-30",
        step_down_trigger: "NONE",
        day_count: "QUARTERLY_1_4",
        fee_line_basis: "GROSS",
        partners: inv.items,
        portfolio_fee_items: [
          {
            item_id: "TX-1",
            portfolio_company: "Meridian Co",
            fee_type: "TRANSACTION",
            gross_amount: "100000.00",
          },
        ],
      },
      bill.items,
    );
    expect(report.status).toBe("VERIFIED");
    expect(report.totalReported).toBe("900000.00");
    expect(report.totalExpected).toBe("900000.00");
  });

  test("rejects wild Excel notice if Grand Total is off by 1 cent", async () => {
    const billBuf = makeWorkbook([
      ["Quarterly Fee Notice"],
      ["LP ID", "Line Type", "Fee Amount"],
      ["LP-02", "Mgmt Fee", "$504,109.59"],
      ["Grand Total", "", "$504,109.60"],
    ]);
    const bill = await parseBillWorkbook(billBuf);
    expect(bill.ok).toBe(false);
    if (!bill.ok) {
      expect(bill.error.message).toContain("504109.59");
      expect(bill.error.message).toContain("504109.60");
    }
  });
});
