"""Tests for Caliper v0.5.0 — 2026 Financial OS, Dual-Mode Storage & Home Verdict."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from pe_control_tower.config import Settings, get_settings
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.pecheck_store import PeCheckStore
from pe_control_tower.core.store_protocol import StateStoreProtocol
from pe_control_tower.fixtures.sec_cases import get_sec_fixture
from pe_control_tower.web.app import app


def test_store_protocol_and_team_vpc_blueprint(tmp_path: Path):
    store = PeCheckStore(tmp_path / "state.pecheck")
    assert isinstance(store, StateStoreProtocol)

    compose = Path("deploy/docker-compose.team.yml")
    dockerfile = Path("deploy/Dockerfile")
    assert compose.exists() and dockerfile.exists()
    compose_txt = compose.read_text(encoding="utf-8")
    assert "postgres:16-alpine" in compose_txt
    assert "internal: true" in compose_txt


def test_v05_home_summary_and_deployment_mode_apis(tmp_path: Path):
    db_path = tmp_path / "state.pecheck"
    store = PeCheckStore(db_path)
    fx = get_sec_fixture("TZP_2025")
    rep = verify_fee_notice(fx.term_sheet, fx.notice_items)
    store.save_fund(fx.term_sheet)
    store.save_report(rep, term_sheet=fx.term_sheet)

    def _override():
        return Settings(
            project_root=Path.cwd(),
            data_dir=tmp_path / "data",
            artifacts_dir=tmp_path / "artifacts",
            pecheck_db_path=db_path,
        )

    app.dependency_overrides[get_settings] = _override
    try:
        client = TestClient(app)
        mode_res = client.get("/api/system/deployment-mode")
        assert mode_res.status_code == 200
        mode_json = mode_res.json()
        assert mode_json["version"] == "0.6.0"
        assert mode_json["deployment_mode"] == "SQLITE_LOCAL"
        assert mode_json["local_only"] is True

        home_res = client.get("/api/home/summary?available_cash=15000000.00")
        assert home_res.status_code == 200
        home_json = home_res.json()
        assert home_json["rollup"]["saved_funds_count"] == 1
        assert len(home_json["action_queue"]) == 2
        assert home_json["action_queue"][0]["fund_id"] == "TZP-SYNTH-2025"
    finally:
        app.dependency_overrides.clear()
