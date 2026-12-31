import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FundWorkspaceFile } from "../src/ledger.ts";
import { reviewPeriod } from "../src/review.ts";
import { openFundFile } from "../src/upgrade.ts";
import { logged } from "./workspace.ts";

/** Written by the first version's own code. */
const OLD = readFileSync(join(import.meta.dir, "fixtures", "fund-v1.caliper.json"), "utf8");
const changed = (change: (raw: any) => void) => {
  const raw = JSON.parse(OLD);
  change(raw);
  return JSON.stringify(raw);
};
const review = (ws: FundWorkspaceFile) => reviewPeriod(ws.termsVersions[0]!, ws.billVersions[0] ?? null);

describe("opening a file from the first version", () => {
  test("keeps the inputs and lets nothing old count as checked", async () => {
    const { ws, check, upgraded } = await openFundFile(OLD, "Carol");
    expect(upgraded).toBe(true);
    expect(check.ok).toBe(true);
    const version = ws.termsVersions[0]!;
    expect(version.terms).toMatchObject({ annual_fee_rate_pre: "0.02", step_down_date: "2026-08-15", portfolio_fee_items: [] });
    expect(version.terms.partners).toHaveLength(1);
    expect(ws.billVersions[0]!.items[0]!.reported_amount).toBe("504109.59");
    expect(version.sources.day_count).toEqual({ document: "Northstar IV LPA", page: "44", confirmed: false });
    expect(version.facts.investments[0]).toMatchObject({ cost: "60000000.00", purchaseDate: "", document: "" });
    expect(ws.decisions).toEqual({});
    expect(ws.signOffs).toEqual([]);
    expect(ws.approvalLimitUsd).toBe("");
    expect(ws.log).toHaveLength(1);
    expect(ws.log[0]).toMatchObject({ who: "Carol", action: "OPEN_OLDER_FILE" });
    expect(ws.log[0]!.oldValue).toContain("1 decision(s), 1 sign-off(s)");
    const r = review(ws);
    expect(r.report).toBeNull();
    expect(r.problems.map((p) => p.id)).toEqual([
      "billing_timing",
      "invested_timing",
      "cost_share_scope",
      "investment-0",
      "waiver",
      "late_investor",
      "offset",
    ]);
  });

  test("gives the known answer once the missing facts are filled in and confirmed", async () => {
    const { ws } = await openFundFile(OLD, "Carol");
    const v = ws.termsVersions[0]!;
    Object.assign(v.facts.investments[0]!, { purchaseDate: "2024-03-01", document: "Schedule", page: "3" });
    v.facts.billingTiming = "IN_ARREARS";
    v.facts.offsetAnswer = "NO";
    v.facts.investedTiming = "DAILY";
    v.facts.waiverAnswer = "NO";
    v.facts.lateInvestorAnswer = "NO";
    v.facts.costScope = "ENTERED_INVESTORS";
    for (const key of review(ws).unconfirmed) v.sources[key] = { document: "LPA", page: "1", confirmed: true };
    expect(review(ws).report!.items[0]!.expectedAmount).toBe("365479.45");
  });

  test("keeps a limit someone chose", async () => {
    const { ws } = await openFundFile(changed((r) => (r.approvalLimitUsd = "10000")), "Carol");
    expect(ws.approvalLimitUsd).toBe("10000");
  });

  test("income with no date stops the result instead of being left out", async () => {
    const text = changed((r) => (r.termsVersions[0].terms.portfolio_fee_items[0].gross_amount = "500.00"));
    const { ws } = await openFundFile(text, "Carol");
    const facts = ws.termsVersions[0]!.facts;
    expect(facts.companyFees[0]).toMatchObject({ amount: "500.00", creditDate: "" });
    facts.offsetAnswer = "YES";
    facts.noIncomeThisPeriod = true;
    expect(review(ws).problems.map((p) => p.id)).toContain("company-fee-0");
  });

  test("a changed history blocks sign-off, and a damaged file is refused", async () => {
    const { ws, check } = await openFundFile(changed((r) => (r.log[1].newValue = "ACCEPT")), "Carol");
    expect(check.ok).toBe(false);
    expect(ws.integrityFailure).toContain("changed outside Caliper");
    for (const bad of [
      '{"schemaVersion":1}',
      changed((r) => delete r.termsVersions[0].terms),
      changed((r) => (r.activeTermsVersion = 9)),
      changed((r) => (r.billVersions = null)),
      "not json",
    ]) {
      expect(openFundFile(bad, "Carol")).rejects.toThrow("Caliper fund file");
    }
  });

  test("a current file opens unchanged, and one that fails its check is marked", async () => {
    const text = JSON.stringify(await logged());
    const good = await openFundFile(text, "Carol");
    expect(good).toMatchObject({ upgraded: false, check: { ok: true } });
    expect(JSON.stringify(good.ws)).toBe(text);
    const bad = await openFundFile(text.replace("60000000", "50000000"), "Carol");
    expect(bad.check.ok).toBe(false);
    expect(bad.ws.integrityFailure).toBeTruthy();
  });
});
