import { describe, expect, test } from "bun:test";
import { parseBillCsv, parseCompanyFeesCsv, parseInvestmentsCsv, parseInvestorsCsv } from "../src/csv.ts";

describe("CSV parsers", () => {
  test("parses valid investors CSV with exact cents", () => {
    const csv = [
      "partner_id,partner_name,commitment_usd,fee_discount_pct",
      'LP-01,"Alpha Pension",100000000.00,0.00',
      'LP-02,"Harbor Pension","$50,000,000.25",0.10',
    ].join("\n");
    const res = parseInvestorsCsv(csv);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.items).toHaveLength(2);
      expect(res.items[1]!.commitment_usd).toBe("50000000.25");
      expect(res.items[1]!.fee_discount_pct).toBe("0.10");
    }
  });

  test("rejects duplicate partner_id in investors CSV", () => {
    const csv = [
      "partner_id,commitment_usd",
      "LP-01,1000.00",
      "LP-01,2000.00",
    ].join("\n");
    const res = parseInvestorsCsv(csv);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.row).toBe(3);
      expect(res.error.message).toContain("duplicate");
    }
  });

  test("accepts bill CSV when rows sum exactly to TOTAL row", () => {
    const csv = [
      "item_id,partner_id,category,reported_amount,description",
      "L-1,LP-01,MANAGEMENT_FEE,200000.00,Q3 fee",
      "L-2,LP-02,MANAGEMENT_FEE,304109.59,Q3 fee",
      "TOTAL,TOTAL,MANAGEMENT_FEE,504109.59,",
    ].join("\n");
    const res = parseBillCsv(csv);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.items).toHaveLength(2);
      expect(res.totalCents).toBe("504109.59");
    }
  });

  test("rejects entire bill CSV when rows do not add up to TOTAL row", () => {
    const csv = [
      "item_id,partner_id,category,reported_amount",
      "L-1,LP-01,MANAGEMENT_FEE,200000.00",
      "L-2,LP-02,MANAGEMENT_FEE,304109.59",
      "TOTAL,TOTAL,MANAGEMENT_FEE,504109.60",
    ].join("\n");
    const res = parseBillCsv(csv);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.row).toBe(4);
      expect(res.error.message).toContain("row 4");
      expect(res.error.message).toContain("504109.59");
      expect(res.error.message).toContain("504109.60");
    }
  });
});

describe("amounts and rows that could be misread", () => {
  const bill = (amount: string) => parseBillCsv(`partner_id;reported_amount`.replace(";", ",") + `\nLP-01,"${amount}"`);

  test("reads both number styles", () => {
    for (const [text, expected] of [
      ["1,234.56", "1234.56"],
      ["1.234,56", "1234.56"],
      ["€250.000,00", "250000.00"],
      ["250,000", "250000.00"],
      ["(50,000.00)", "-50000.00"],
      ["-12,5", "-12.50"],
    ] as const) {
      const res = bill(text);
      expect(res.ok && res.items[0]!.reported_amount, text).toBe(expected);
    }
  });

  test("refuses a number that could mean two things", () => {
    for (const text of ["250.000", "1,23,456", "12.34.56", "5%"]) expect(bill(text).ok, text).toBe(false);
  });

  test("a discount of 0.125 is still read", () => {
    const res = parseInvestorsCsv("partner_id,commitment_usd,fee_discount_pct\nLP-01,100,0.125");
    expect(res.ok && res.items[0]!.fee_discount_pct).toBe("0.125");
  });

  test("two lines never share an ID", () => {
    const res = parseBillCsv("item_id,partner_id,reported_amount\nA,LP-01,1.00\nA,LP-02,2.00");
    expect(res.ok && new Set(res.items.map((i) => i.item_id)).size).toBe(2);
  });

  test("an amount without an investor is refused, not skipped", () => {
    expect(parseInvestorsCsv("partner_id,commitment_usd\nLP-01,100\n,200").ok).toBe(false);
  });
});

describe("investment and income lists", () => {
  const inv = "company,purchase_date,cost,sold_cost,sold_date,document,page";
  const inc = "date,company,type,amount,document,page";

  test("reads investments and names the row that is wrong", () => {
    const ok = parseInvestmentsCsv(`${inv}\nMeridian,2024-03-01,"60,000,000",,,Schedule,3\nTotal,,"60,000,000",,,,`);
    expect(ok.ok && ok.items).toMatchObject([{ company: "Meridian", cost: "60000000.00", soldCost: "" }]);
    const bad = parseInvestmentsCsv(`${inv}\nMeridian,01/03/2024,60,,,Schedule,3`);
    expect(!bad.ok && bad.error).toMatchObject({ row: 2 });
    const twice = parseInvestmentsCsv(`${inv}\nM,2024-03-01,60,,,S,3\nM,2024-03-01,60,,,S,3`);
    expect(!twice.ok && twice.error.message).toContain("same as row 2");
  });

  test("reads income types and refuses unknown ones", () => {
    const ok = parseCompanyFeesCsv(
      `${inc}\n2026-08-01,M,Monitoring fee,100,S,1\n2026-08-01,M,Directors' fee,100,S,1\n2026-08-01,M,transaction,100,S,1`,
    );
    expect(ok.ok && ok.items.map((i) => i.feeType)).toEqual(["MONITORING", "DIRECTORS_FEE", "TRANSACTION"]);
    expect(parseCompanyFeesCsv(`${inc}\n2026-08-01,M,constructor,100,S,1`).ok).toBe(false);
  });
});
