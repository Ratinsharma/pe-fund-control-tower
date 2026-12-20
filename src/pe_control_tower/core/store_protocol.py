"""Dual-mode storage protocol (Solo Local SQLite vs. Self-Hosted Team VPC Postgres)."""

from __future__ import annotations

from decimal import Decimal
from typing import Any, Protocol, runtime_checkable

from pe_control_tower.schemas.fee_terms import FeeTermSheet
from pe_control_tower.schemas.verification import FeeVerificationReport


@runtime_checkable
class StateStoreProtocol(Protocol):
    """Typed storage contract separating pure-Decimal math from persistence."""

    def schema_version(self) -> int: ...

    def save_fund(self, terms: FeeTermSheet) -> None: ...

    def list_funds(self) -> list[dict[str, Any]]: ...

    def save_report(
        self,
        report: FeeVerificationReport,
        term_sheet: FeeTermSheet | None = None,
    ) -> None: ...

    def get_report_record(
        self, run_id: str
    ) -> tuple[FeeVerificationReport, dict[str, Any] | None] | None: ...

    def list_runs(self, fund_id: str | None = None) -> list[dict[str, Any]]: ...

    def record_exception_signoff(
        self,
        *,
        run_id: str,
        item_id: str,
        fund_id: str,
        status: str,
        preparer: str,
        reviewer: str,
        note: str = "",
    ) -> dict[str, str]: ...

    def list_exception_signoffs(self) -> list[dict[str, str]]: ...

    def get_portfolio_rollup(self, available_cash: Decimal = ...) -> dict[str, Any]: ...
