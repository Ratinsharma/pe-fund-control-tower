"""Standalone runner for the 22-case Adversarial & Accounting Eval Suite."""

import sys
from pe_control_tower.eval_runner import print_eval_scorecard, run_all_evals

if __name__ == "__main__":
    rep = run_all_evals()
    print_eval_scorecard(rep)
    sys.exit(0 if rep["failed"] == 0 else 1)
