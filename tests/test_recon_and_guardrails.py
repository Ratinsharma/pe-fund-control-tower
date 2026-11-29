"""Tests for 3-way reconciliation, PDF cross-foot trap, and anti-hallucination verifier."""

from decimal import Decimal
from pathlib import Path

from pe_control_tower.agents.notice_extractor import extract_notice_from_pdf
from pe_control_tower.agents.verifier import verify_text_grounding
from pe_control_tower.config import Settings
from pe_control_tower.pipeline import run_quarter_end_close


def test_recon_and_guardrails(tmp_path: Path):
    cfg = Settings(
        data_dir=tmp_path / "data",
        artifacts_dir=tmp_path / "artifacts",
        llm_provider="replay",
    )
    pkg = run_quarter_end_close(cfg)

    # Split wire auto-cleared
    split = next(b for b in pkg.recon_breaks if b.counterparty_id == "LP-01")
    assert split.classification == "MATCHED_SPLIT"
    assert split.signoff_status == "AUTO_CLEARED"

    # LP-08 SLA breach
    lp08 = next(b for b in pkg.recon_breaks if b.counterparty_id == "LP-08")
    assert lp08.classification == "MATERIAL_BREAK"
    assert lp08.sla_breach is True

    # Corrupted trap PDF blocked
    trap_res = extract_notice_from_pdf(cfg.data_dir / "notices" / "capital_call_corrupted_trap.pdf")
    assert trap_res.cross_foot_passed is False
    assert trap_res.control_status == "CONTROL_BLOCKED"
    assert trap_res.cross_foot_diff == Decimal("-10000.00")

    # Anti-hallucination catches injected claim
    assert pkg.grounding_report.passed is True
    bad = verify_text_grounding(pkg.cfo_commentary + " Fake adjustment $77,777,777.00.", pkg)
    assert bad.passed is False
    assert "$77,777,777.00" in bad.ungrounded_claims
