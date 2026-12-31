"""Capital event, PDF extraction, and 3-way reconciliation feed models."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field


class CapitalEvent(BaseModel):
    event_id: str
    event_type: Literal["CALL", "DISTRIBUTION", "RECALLABLE_DISTRIBUTION", "EQUALIZATION"]
    event_date: date
    due_date: date
    investment_id: str | None = None
    deal_amount: Decimal = Decimal("0.00")
    fee_and_expense_amount: Decimal = Decimal("0.00")
    total_amount: Decimal
    return_of_capital_amount: Decimal = Decimal("0.00")
    realized_gain_amount: Decimal = Decimal("0.00")
    is_recallable: bool = False
    description: str


class FieldCitation(BaseModel):
    field_name: str
    page: int
    line_number: int
    snippet: str
    confidence: Decimal


class ExtractedNotice(BaseModel):
    source_file: str
    notice_type: Literal["CAPITAL_CALL", "DISTRIBUTION", "SIDE_LETTER"]
    event_id: str
    notice_date: date
    due_date: date | None = None
    stated_total: Decimal
    partner_amounts: dict[str, Decimal] = Field(default_factory=dict)
    extracted_sum: Decimal
    cross_foot_diff: Decimal
    cross_foot_passed: bool
    control_status: Literal["VERIFIED", "CONTROL_BLOCKED"]
    citations: list[FieldCitation] = Field(default_factory=list)
    notes: str = ""


class LedgerRow(BaseModel):
    entry_id: str
    posting_date: date
    account_code: str
    account_name: str
    reference_id: str
    counterparty_id: str
    amount: Decimal
    currency: str = "USD"
    description: str


class CustodianRow(BaseModel):
    custodian_id: str
    as_of_date: date
    asset_id: str
    asset_name: str
    local_currency: str
    local_value: Decimal
    fx_rate_used: Decimal
    usd_value: Decimal
    reference_id: str


class BankWireRow(BaseModel):
    wire_id: str
    initiated_date: date
    value_date: date
    counterparty_id: str
    counterparty_name: str
    reference_id: str
    direction: Literal["INFLOW", "OUTFLOW"]
    amount: Decimal
    currency: str = "USD"
    bank_memo: str
