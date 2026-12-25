"""Caliper says fund data stays on this computer. These tests are what backs that up."""

from __future__ import annotations

import ast
import ipaddress
import socket
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from pe_control_tower.config import Settings, get_settings
from pe_control_tower.fixtures.sec_cases import SEC_CASE_IDS
from pe_control_tower.web.app import app

SRC = Path(__file__).resolve().parents[1] / "src" / "pe_control_tower"
NETWORK_CLIENTS = {
    "aiohttp", "anthropic", "ftplib", "http.client", "httpx", "openai",
    "requests", "smtplib", "socket", "urllib.request", "urllib3", "websockets",
}


def _is_this_computer(host: object) -> bool:
    if host in (None, "", "localhost"):
        return True
    try:
        return ipaddress.ip_address(str(host)).is_loopback
    except ValueError:
        return False


@pytest.fixture
def outside_connections(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Refuse and record every attempt to look up or connect to another computer."""
    attempts: list[str] = []
    real_connect, real_connect_ex = socket.socket.connect, socket.socket.connect_ex
    real_lookup = socket.getaddrinfo

    def check(host: object) -> None:
        if not _is_this_computer(host):
            attempts.append(str(host))
            raise OSError(f"test refused an outside connection to {host}")

    def connect(self, address):
        check(address[0] if isinstance(address, tuple) else None)
        return real_connect(self, address)

    def connect_ex(self, address):
        check(address[0] if isinstance(address, tuple) else None)
        return real_connect_ex(self, address)

    def getaddrinfo(host, *args, **kwargs):
        check(host.decode() if isinstance(host, bytes) else host)
        return real_lookup(host, *args, **kwargs)

    monkeypatch.setattr(socket.socket, "connect", connect)
    monkeypatch.setattr(socket.socket, "connect_ex", connect_ex)
    monkeypatch.setattr(socket, "getaddrinfo", getaddrinfo)
    return attempts


def test_the_guard_itself_works(outside_connections: list[str]):
    """192.0.2.1 and .invalid are reserved for examples, so nothing real is contacted."""
    with socket.socket() as s, pytest.raises(OSError, match="refused"):
        s.connect(("192.0.2.1", 443))
    with pytest.raises(OSError, match="refused"):
        socket.create_connection(("caliper.invalid", 443), timeout=1)
    assert outside_connections == ["192.0.2.1", "caliper.invalid"]


def test_a_full_check_connects_to_nothing_outside(tmp_path: Path, outside_connections: list[str]):
    """Save terms, verify, explain, export, sign off and read back, with the network refused."""
    cfg = Settings(
        data_dir=tmp_path / "data",
        artifacts_dir=tmp_path / "artifacts",
        pecheck_db_path=tmp_path / "artifacts" / "state.pecheck",
        llm_provider="none",
    )
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app)

        def ok(response):
            assert response.status_code == 200, response.text[:300]
            return response

        for path in ("/", "/api/health", "/api/sec-cases", "/api/templates", "/api/system/offline-proof"):
            ok(client.get(path))
        for case_id in SEC_CASE_IDS:
            fixture = ok(client.get(f"/api/sec-cases/{case_id}/fixture")).json()
            ok(client.post("/api/funds", json=fixture["term_sheet"]))
            ok(client.post(f"/api/sec-cases/{case_id}/verify"))
            ok(client.get(f"/api/sec-cases/{case_id}/report.xlsx"))
            ok(client.get(f"/api/sec-cases/{case_id}/report.pdf"))
        sample = ok(client.get("/api/samples/ilpa-v2-notice.xlsx")).content
        ok(client.post("/api/workbook/explore-upload", files={"file": ("sample.xlsx", sample)}))
        ok(client.get("/api/home/summary"))
        ok(client.get("/api/workspace/export"))
        ok(client.get("/api/procurement/bundle.zip"))
    finally:
        app.dependency_overrides.clear()
    assert outside_connections == []


def test_the_source_contains_no_network_client():
    found = []
    for path in SRC.rglob("*.py"):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom) and node.level == 0:
                names = [node.module or ""] + [f"{node.module}.{a.name}" for a in node.names]
            else:
                continue
            for name in names:
                if any(name == c or name.startswith(c + ".") for c in NETWORK_CLIENTS):
                    found.append(f"{path.relative_to(SRC)}: {name}")
    assert found == []
