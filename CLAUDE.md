# CLAUDE.md — Project Engineering & Verification Guide

## Repository Overview

`pe-fund-control-tower` (**Caliper**) checks private fund management fees and offsets against the fund's own terms. The product is the browser app in `apps/caliper` with its engine in `packages/engine`. Identity and claim limits: `docs/identity-and-claims.md` — never quote a claim stronger than stated there.

The Python tree under `src/pe_control_tower/` is **not an app**: it is the Python fee engine (`core/fee_verifier.py` + money/manifest/rule-interpreter/capital helper + schemas) plus hand-worked truth-set/tie-out fixtures, kept only as a cross-check guard for the TypeScript engine. The old Python web app, agents, forecast, waterfall, MCP server, benchmark, pilot and team/docker extras were deleted (step-3 cut) — do not re-add them without a decision recorded in the claims doc.

**NAV fee basis is `NOT_EVALUATED`.** The NAV verdict path (engine `navBasis`, tie-out NAV fields, Python mirror) was removed until the core is right. A NAV-basis fund must get no number and no verdict, in the fee engine and in tie-out alike.

**Cause finding has one source.** `packages/engine/src/ruleTest.ts` (`runRuleTest`), built on `causes.ts` candidate patches — the same patches the bill verifier names causes from. The old `diagnostics.ts` cause finder was deleted so the two cannot disagree. Several exact fits are ambiguity: all named, none crowned.

## Non-Negotiable Engineering Rules

1. **Zero `float` in `src/pe_control_tower/core/`**: monetary/rate/day-count maths uses `decimal.Decimal`. Verified by `tests/test_no_float_and_security.py::test_zero_float_in_core_ast`. The TS engine likewise uses exact rationals (`packages/engine/src/rational.ts`).
2. **Zero `eval()` / `exec()`**: custom rules use `core/rule_interpreter.py` (`MAX_DEPTH=12`, closed `CustomRuleOp` enum) in Python; the browser engine reports custom rules as not modelled.
3. **Epistemic honesty**: never use "all clear" or "catch your administrator" wording; always surface `NOT_EVALUATED` / `NOT_MODELLED` and ambiguous causes explicitly. A tie is "arithmetic matches entered terms — GP-only facts not verified", never proof the fee was right.
4. **Hand-worked expectations only**: do not change an expected amount in `tests/test_known_defects.py` or the truth set to match the engine. Work a new case out by hand and show the working in the test.
5. **No network in the browser app**: `connect-src 'none'`, enforced by `apps/caliper/test/csp.test.ts`.

## Key Commands

- `bun test packages/engine` — TS engine tests (from repo root).
- `cd apps/caliper && bun run test && bun run typecheck && bun run build` — app tests/type-check/build.
- `pytest -v` — Python guard tests (truth set, tie-out, known defects, proven causes).
- `python packages/engine/crosscheck/run_crosscheck.py --cases 5000` — Python vs TS fee cross-check.
- `python packages/engine/crosscheck/run_notice_crosscheck.py --cases 2000` — Python vs TS bill-check cross-check.
