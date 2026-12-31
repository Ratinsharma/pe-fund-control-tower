import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEMO_CASES, SAMPLE_VERDICT } from "../src/demo.ts";
import { RULE_LANDING_LABELS } from "../src/DiagnosticsPanel.tsx";

const DIAGNOSTICS_SRC = readFileSync(
  join(import.meta.dir, "..", "src", "DiagnosticsPanel.tsx"),
  "utf8",
);

describe("step 4 demo polish & internal-code cleanup", () => {
  test("DiagnosticsPanel does not render raw ({t.code}) internal rule-test codes", () => {
    expect(DIAGNOSTICS_SRC).not.toContain("({t.code})");
    expect(DIAGNOSTICS_SRC).not.toMatch(/>\s*\{t\.code\}\s*</);
    expect(DIAGNOSTICS_SRC).toContain("<td>{t.label}</td>");
    expect(DIAGNOSTICS_SRC).not.toContain("report.singleMatches.join");
    expect(DIAGNOSTICS_SRC).not.toContain("report.pairs.crowned.first}");
    expect(DIAGNOSTICS_SRC).not.toContain("report.pairs.crowned.second}");
    expect(DIAGNOSTICS_SRC).not.toContain("<td>{t.landing}</td>");
  });

  test("DiagnosticsPanel maps every RuleLanding enum code to plain English", () => {
    expect(RULE_LANDING_LABELS).toEqual({
      EXACT: "Exact match",
      NEAR: "Near match",
      MISS: "Does not match",
      NO_EFFECT: "No effect",
    });
    for (const label of Object.values(RULE_LANDING_LABELS)) {
      expect(label).not.toMatch(/^[A-Z_]+$/);
    }
  });

  test("DEMO_CASES honestly documents TCW real filing and SAMPLE Meridian fund", () => {
    expect(DEMO_CASES).toHaveLength(2);

    const tcw = DEMO_CASES.find((c) => c.id === "tcw");
    expect(tcw).toBeDefined();
    expect(tcw!.isSample).toBe(false);
    expect(tcw!.source).toContain("1603480");
    expect(tcw!.scope.toLowerCase()).toContain("fund totals only");
    expect(tcw!.limits.toLowerCase()).toContain("no per-investor fee");
    expect(tcw!.limits.toLowerCase()).toContain("not an accuracy score");

    const meridian = DEMO_CASES.find((c) => c.id === "meridian");
    expect(meridian).toBeDefined();
    expect(meridian!.isSample).toBe(true);
    expect(meridian!.label).toBe("SAMPLE");
    expect(meridian!.name).toContain("SAMPLE");
    expect(meridian!.limits).toContain("SAMPLE");
    expect(meridian!.limits).toContain(SAMPLE_VERDICT.difference);
  });

  test("SAMPLE_VERDICT math remains exact to the cent", () => {
    const cents = (s: string) => BigInt(s.replace(".", ""));
    expect(cents(SAMPLE_VERDICT.billed) - cents(SAMPLE_VERDICT.correct)).toBe(
      cents(SAMPLE_VERDICT.difference),
    );
  });
});
