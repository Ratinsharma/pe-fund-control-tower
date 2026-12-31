/**
 * Rule test (enterprise plan, Antigravity's idea): every cause hypothesis
 * recalculated and drawn landing on or missing the billed amount.
 *
 * Built on `causeCandidatePatches` — the same single source the bill
 * verifier names causes from — so the picture can never disagree with the
 * verdict. Pairs are tested only when no single rule lands exactly.
 * Several exact fits are ambiguity: all are named, none is crowned.
 */

import { causeCandidatePatches, causeLabel } from "./causes.ts";
import { computePeriodFeesForComparison } from "./feeEngine.ts";
import { formatCents, parseDecimal, ratToCents } from "./rational.ts";
import type { FeeTermSheetInput } from "./types.ts";

export type RuleLanding = "EXACT" | "NEAR" | "MISS" | "NO_EFFECT";

export interface RuleTestEntry {
  code: string;
  label: string;
  /** Fee if only this rule were broken. */
  recalculated: string;
  /** recalculated − billed. Zero lands on the bill. */
  missFromBilled: string;
  /** recalculated − correct. What this mistake alone is worth. */
  impactVsCorrect: string;
  landing: RuleLanding;
}

export interface RulePairEntry {
  first: string;
  second: string;
  firstLabel: string;
  secondLabel: string;
  recalculated: string;
  missFromBilled: string;
  firstImpact: string;
  secondImpact: string;
}

export interface RuleTestReport {
  partnerId: string;
  billed: string;
  correct: string;
  /** billed − correct. */
  variance: string;
  /** Half the rounding unit the bill is presented in; NEAR band. */
  nearTolerance: string;
  tests: RuleTestEntry[];
  /** Codes landing EXACT. More than one is ambiguity, not a finding. */
  singleMatches: string[];
  pairs: {
    status: "NOT_TESTED_SINGLE_MATCH" | "MATCHED_PAIR" | "AMBIGUOUS" | "NOT_FOUND";
    /** Every exact pair, named. Empty unless pairs were tested. */
    matches: RulePairEntry[];
    /** The pair, only when exactly one fits. Null when ambiguous. */
    crowned: RulePairEntry | null;
  };
  verdict:
    | "SINGLE_CAUSE"
    | "AMBIGUOUS_SINGLES"
    | "PAIR_CAUSE"
    | "AMBIGUOUS_PAIRS"
    | "NOT_IDENTIFIED";
}

function centsOf(raw: string): bigint {
  const r = parseDecimal(raw);
  if (r === null) throw new Error(`invalid decimal amount: ${raw}`);
  return ratToCents(r);
}

function partnerFeeCents(
  terms: FeeTermSheetInput,
  partnerId: string,
  feeLineBasis: "GROSS" | "NET",
): bigint {
  const p = computePeriodFeesForComparison(terms).partners.find((x) => x.partnerId === partnerId);
  if (!p) throw new Error(`partner ${partnerId} not in terms`);
  return centsOf(feeLineBasis === "GROSS" ? p.feeLineGross : p.netFee);
}

export function runRuleTest(
  terms: FeeTermSheetInput,
  partnerId: string,
  billedAmount: string,
  options?: { nearTolerance?: string; feeLineBasis?: "GROSS" | "NET" },
): RuleTestReport {
  const feeLineBasis: "GROSS" | "NET" =
    options?.feeLineBasis ?? (terms.fee_line_basis === "GROSS" ? "GROSS" : "NET");
  const billedCents = centsOf(billedAmount);
  const correctCents = partnerFeeCents(terms, partnerId, feeLineBasis);
  const nearCents = centsOf(String(options?.nearTolerance ?? terms.rounding_tolerance_per_lp ?? "0.05"));
  const candidates = causeCandidatePatches(terms);

  const tests: RuleTestEntry[] = candidates.map(([code, change]) => {
    const recalcCents = partnerFeeCents({ ...terms, ...change }, partnerId, feeLineBasis);
    const miss = recalcCents - billedCents;
    const landing: RuleLanding =
      recalcCents === correctCents
        ? "NO_EFFECT"
        : miss === 0n
          ? "EXACT"
          : (miss < 0n ? -miss : miss) <= nearCents
            ? "NEAR"
            : "MISS";
    return {
      code,
      label: causeLabel(code),
      recalculated: formatCents(recalcCents),
      missFromBilled: formatCents(miss),
      impactVsCorrect: formatCents(recalcCents - correctCents),
      landing,
    };
  });

  const singleMatches = tests.filter((t) => t.landing === "EXACT").map((t) => t.code);

  let pairs: RuleTestReport["pairs"] = {
    status: "NOT_TESTED_SINGLE_MATCH",
    matches: [],
    crowned: null,
  };
  if (singleMatches.length === 0) {
    const matches: RulePairEntry[] = [];
    for (let i = 0; i < candidates.length; i += 1) {
      for (let j = i + 1; j < candidates.length; j += 1) {
        const [c1, p1] = candidates[i]!;
        const [c2, p2] = candidates[j]!;
        // Patches are partial term sheets; second wins on shared keys, which
        // is correct only when the two mistakes touch different rules. Skip
        // pairs whose patches overwrite the same key with different values —
        // composing them would silently drop one mistake.
        const shared = Object.keys(p1).filter(
          (k) =>
            k in p2 &&
            JSON.stringify(p1[k as keyof FeeTermSheetInput]) !==
              JSON.stringify(p2[k as keyof FeeTermSheetInput]),
        );
        if (shared.length > 0) continue;
        const recalcCents = partnerFeeCents({ ...terms, ...p1, ...p2 }, partnerId, feeLineBasis);
        if (recalcCents !== billedCents) continue;
        matches.push({
          first: c1,
          second: c2,
          firstLabel: causeLabel(c1),
          secondLabel: causeLabel(c2),
          recalculated: formatCents(recalcCents),
          missFromBilled: "0.00",
          firstImpact: tests[i]!.impactVsCorrect,
          secondImpact: tests[j]!.impactVsCorrect,
        });
      }
    }
    pairs =
      matches.length === 1
        ? { status: "MATCHED_PAIR", matches, crowned: matches[0]! }
        : matches.length > 1
          ? { status: "AMBIGUOUS", matches, crowned: null }
          : { status: "NOT_FOUND", matches, crowned: null };
  }

  const verdict: RuleTestReport["verdict"] =
    singleMatches.length === 1
      ? "SINGLE_CAUSE"
      : singleMatches.length > 1
        ? "AMBIGUOUS_SINGLES"
        : pairs.status === "MATCHED_PAIR"
          ? "PAIR_CAUSE"
          : pairs.status === "AMBIGUOUS"
            ? "AMBIGUOUS_PAIRS"
            : "NOT_IDENTIFIED";

  return {
    partnerId,
    billed: formatCents(billedCents),
    correct: formatCents(correctCents),
    variance: formatCents(billedCents - correctCents),
    nearTolerance: formatCents(nearCents),
    tests,
    singleMatches,
    pairs,
    verdict,
  };
}
