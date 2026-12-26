import { describe, expect, test } from "bun:test";
import { parseBillCsv, parseInvestorsCsv } from "../src/csv.ts";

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
