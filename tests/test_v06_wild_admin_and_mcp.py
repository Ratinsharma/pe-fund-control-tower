"""Wild admin notice validation (Citco, SS&C EU, Alter Domus GBP, Juniper PDF) & 6-tool MCP tests."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from pe_control_tower.agents.workbook_explorer import explore_workbook
from pe_control_tower.cli import fee_check_main
from pe_control_tower.config import Settings, get_settings
from pe_control_tower.core.controller_tieout import reconcile_against_controller_signoff
from pe_control_tower.core.fee_verifier import verify_fee_notice
from pe_control_tower.core.notice_parser import extract_staged_pdf_notice
from pe_control_tower.fixtures.wild_admin_cases import generate_wild_admin_cases
from pe_control_tower.importers.excel_csv_importer import import_notice_file, parse_money_decimal
from pe_control_tower.mcp_server import (
    inspect_notice_intake,
    register_fund_terms,
    resolve_sandboxed_path,
    tieout_against_controller_sheet,
    verify_fund_notice,
)
from pe_control_tower.reporting.exception_report import build_fee_exception_excel
from pe_control_tower.schemas.verification import (
    BlockingFlag,
    ItemCategory,
    NoticeLineItem,
    VerificationStatus,
)
from pe_control_tower.web.app import app


def test_parse_money_accounting_dashes():
    for dash in ("-", "—", "–", "$-", "€-", "£-", "$ -", "€ -", "£ -"):
        assert parse_money_decimal(dash, "US") == Decimal("0.00")
        assert parse_money_decimal(dash, "EU") == Decimal("0.00")
    with pytest.raises(ValueError):
        parse_money_decimal("N/A", "US")


def test_wild_admin_cases_end_to_end_and_live_excel(tmp_path: Path):
    cases = generate_wild_admin_cases(tmp_path / "wild")
    assert len(cases) == 4

    for case, fpath in cases:
        if fpath.suffix.lower() == ".pdf":
            staged = extract_staged_pdf_notice(fpath)
            assert len(staged["staged_items"]) == 1
            items = [
                NoticeLineItem(
                    item_id=r["item_id"],
                    partner_id=r["partner_id"],
                    category=ItemCategory(r["category"]),
                    reported_amount=r["reported_amount"],
                )
                for r in staged["staged_items"]
            ]
        else:
            prof = explore_workbook(fpath)
            assert prof.confidence == "HIGH"
            assert prof.suggested_mapping.get("reported_amount") != "Commitment Amount"
            imp = import_notice_file(fpath)
            assert imp.subtotal_tied is True
            # No footnote rows should leak in as partners
            assert not any(
                it.partner_id.lower().startswith(("note", "prepared by", "confidential"))
                for it in imp.items
            )
            items = imp.items

        rep = verify_fee_notice(case.term_sheet, items, input_files=[fpath])
        assert rep.verification_status == case.expected_status, case.case_id
        assert rep.disagreement_count == case.expected_disagreements, case.case_id
        assert rep.total_material_variance == case.expected_variance, case.case_id
        assert rep.total_abs_material_variance == case.expected_abs_variance, case.case_id
        assert rep.missing_partner_ids == [], case.case_id

        if case.case_id == "CITCO_BUYOUT_IV":
            assert rep.material_variance_by_category == {
                "MANAGEMENT_FEE": Decimal("42000.00"),
                "FEE_OFFSET": Decimal("-42000.00"),
            }
            assert any("gross exposure $84,000.00" in line for line in rep.executive_summary)

        wp_path = build_fee_exception_excel(rep, tmp_path / "wp" / f"{case.case_id}.xlsx")
        wb = openpyxl.load_workbook(wp_path, data_only=False)
        ws1 = wb["1_Executive_Summary"]
        ws2 = wb["2_Item_Exceptions"]
        ws3 = wb["3_ILPA_v2_Fee_Schedule"]
        assert str(ws1["B12"].value).startswith("=SUM('2_Item_Exceptions'!D2:")
        assert str(ws2["F2"].value).startswith("=ROUND(D2-E2,2)")
        assert str(ws3["M2"].value).startswith("=MAX(0,ROUND(F2-I2-K2+L2,2))")
        for ws in (ws1, ws2, ws3):
            for row in ws.iter_rows(values_only=True):
                for val in row:
                    if isinstance(val, str):
                        assert "SEC_" not in val


def test_total_prefix_partner_not_dropped_and_duplicate_name_fails_closed(tmp_path: Path):
    csv_p = tmp_path / "total_energies.csv"
    csv_p.write_text(
        "Investor Name,Commitment Amount,Net Management Fee\n"
        "TotalEnergies Pension,50000000.00,250000.00\n"
        "Total All Partners,50000000.00,250000.00\n"
        "Note 1: Trailing footnote,0.00,0.00\n",
        encoding="utf-8",
    )
    imp = import_notice_file(csv_p)
    assert len(imp.items) == 1
    assert imp.items[0].partner_id == "TotalEnergies Pension"
    assert imp.subtotal_tied is True

    # Duplicate normalized partner_name must fail closed to AMBIGUOUS_MATCH
    from pe_control_tower.core.lpa_templates import build_term_sheet_from_template

    ts = build_term_sheet_from_template("ILPA_2020_WOF")
    dup_partners = list(ts.partners)
    dup_partners[1] = dup_partners[1].model_copy(update={"partner_name": "Shared Name LLC"})
    dup_partners[2] = dup_partners[2].model_copy(update={"partner_name": " shared  name llc "})
    ts_dup = ts.model_copy(update={"partners": dup_partners})
    rep = verify_fee_notice(
        ts_dup,
        [NoticeLineItem(item_id="X1", partner_id="Shared Name LLC", category=ItemCategory.MANAGEMENT_FEE, reported_amount=Decimal("1000.00"))],
    )
    assert BlockingFlag.AMBIGUOUS_MATCH in rep.items[0].blocking_flags


def test_api_upload_wild_citco_and_ssc_eu(tmp_path: Path):
    cases = {c.case_id: p for c, p in generate_wild_admin_cases(tmp_path / "wild")}
    cfg = Settings(
        project_root=Path.cwd(),
        data_dir=tmp_path / "data",
        artifacts_dir=tmp_path / "artifacts",
        pecheck_db_path=tmp_path / "artifacts" / "state.pecheck",
        llm_provider="none",
    )
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app)

        citco_bytes = cases["CITCO_BUYOUT_IV"].read_bytes()
        r_citco = client.post(
            "/api/workbook/explore-upload",
            files={"file": (cases["CITCO_BUYOUT_IV"].name, citco_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert r_citco.status_code == 200
        body = r_citco.json()
        assert body["profile"]["suggested_mapping"].get("reported_amount") is None
        assert body["profile"]["suggested_mapping"]["net_fee"] == "Net Management Fee"
        assert body["import"]["subtotal_tied"] is True
        assert body["import"]["sheet_used"] == "Fee_Allocation_Schedule"
        assert body["import"]["header_row_used"] == 5

        ssc_bytes = cases["SSC_EUROPA_EU"].read_bytes()
        r_ssc = client.post(
            "/api/workbook/explore-upload",
            files={"file": (cases["SSC_EUROPA_EU"].name, ssc_bytes, "text/csv")},
        )
        assert r_ssc.status_code == 200
        s_body = r_ssc.json()
        assert s_body["import"]["detected_locale"] == "EU"
        assert s_body["import"]["subtotal_tied"] is True
        assert len(s_body["import"]["items"]) == 3
    finally:
        app.dependency_overrides.clear()


def test_mcp_six_tools_register_wild_citco_and_idempotency(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    ws = tmp_path / "workspace"
    ws.mkdir()
    monkeypatch.setenv("CALIPER_WORKSPACE_DIR", str(ws))
    iso_cfg = Settings(
        project_root=Path.cwd(),
        data_dir=tmp_path / "data",
        artifacts_dir=tmp_path / "artifacts",
        pecheck_db_path=tmp_path / "artifacts" / "state.pecheck",
        workspace_sandbox_dir=ws,
        llm_provider="none",
    )
    monkeypatch.setattr("pe_control_tower.mcp_server.get_settings", lambda: iso_cfg)

    with pytest.raises(PermissionError):
        resolve_sandboxed_path("../../escape.xlsx", ws)

    cases = generate_wild_admin_cases(ws / "inbox")
    citco_case, citco_path = cases[0]
    rel_notice = f"inbox/{citco_path.name}"

    reg = register_fund_terms(citco_case.term_sheet.model_dump(mode="json"))
    assert reg["saved"] is True
    assert reg["fund_id"] == "NORTHSTAR-IV"

    prof = inspect_notice_intake(rel_notice)
    assert prof["suggested_header_row"] == 5

    res1 = verify_fund_notice("NORTHSTAR-IV", rel_notice, export_workpaper=True)
    assert res1["verification_status"] == "DISAGREEMENTS_FOUND"
    assert res1["disagreement_count"] == 6
    assert res1["deduplicated"] is False
    wp_path = resolve_sandboxed_path(res1["workpaper_relative_path"], ws)
    pdf_path = resolve_sandboxed_path(res1["pdf_relative_path"], ws)
    assert wp_path.exists() and pdf_path.exists()

    # Check live formula in MCP-generated Excel workpaper
    wb = openpyxl.load_workbook(wp_path, data_only=False)
    assert str(wb["3_ILPA_v2_Fee_Schedule"]["O2"].value) == "=ROUND(M2-N2,2)"

    # Repeat MCP call is idempotent
    res2 = verify_fund_notice("NORTHSTAR-IV", rel_notice, export_workpaper=True)
    assert res2["deduplicated"] is True
    assert res2["run_id"] == res1["run_id"]


def test_controller_signoff_tieout_cli_and_mcp_tool(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    ws = tmp_path / "workspace"
    ws.mkdir()
    monkeypatch.setenv("CALIPER_WORKSPACE_DIR", str(ws))
    iso_cfg = Settings(
        project_root=Path.cwd(),
        data_dir=tmp_path / "data",
        artifacts_dir=tmp_path / "artifacts",
        pecheck_db_path=tmp_path / "artifacts" / "state.pecheck",
        workspace_sandbox_dir=ws,
        llm_provider="none",
    )
    monkeypatch.setattr("pe_control_tower.mcp_server.get_settings", lambda: iso_cfg)

    cases = generate_wild_admin_cases(ws / "inbox")

    # 1. Exact controller tie-out across all 4 wild admin cases
    for case, fpath in cases:
        if fpath.suffix.lower() == ".pdf":
            staged = extract_staged_pdf_notice(fpath)
            items = [
                NoticeLineItem(
                    item_id=r["item_id"],
                    partner_id=r["partner_id"],
                    category=ItemCategory(r["category"]),
                    reported_amount=r["reported_amount"],
                )
                for r in staged["staged_items"]
            ]
        else:
            items = import_notice_file(fpath).items

        rep = verify_fee_notice(case.term_sheet, items, input_files=[fpath])
        wp_path = build_fee_exception_excel(rep, tmp_path / "wp" / f"{case.case_id}.xlsx")

        # Write matching controller sign-off CSV from expected amounts
        signoff_csv = ws / "inbox" / f"{case.case_id}_controller_signoff.csv"
        lines = ["Investor Name,Category,Reported Amount"]
        name_by_id = {p.partner_id: p.partner_name for p in case.term_sheet.partners}
        for it in rep.items:
            if it.expected_amount is not None:
                disp = name_by_id.get(it.partner_id, it.partner_id)
                lines.append(f"{disp},{it.category.value},{it.expected_amount}")
        signoff_csv.write_text("\n".join(lines) + "\n", encoding="utf-8")

        res = reconcile_against_controller_signoff(case.term_sheet, rep, signoff_csv, wp_path)
        assert res.status == "TIED_TO_PENNY", case.case_id
        assert res.excel_formula_checks_passed is True
        assert res.excel_formula_max_diff == "0.00"
        assert res.mismatch_count == 0

    # 2. MCP tool #7 + sandbox traversal rejection
    citco_case, citco_path = cases[0]
    register_fund_terms(citco_case.term_sheet.model_dump(mode="json"))
    mcp_res = tieout_against_controller_sheet(
        "NORTHSTAR-IV",
        f"inbox/{citco_path.name}",
        "inbox/CITCO_BUYOUT_IV_controller_signoff.csv",
    )
    assert mcp_res["status"] == "TIED_TO_PENNY"
    assert mcp_res["total_abs_material_variance"] == "84000.00"
    with pytest.raises(PermissionError):
        tieout_against_controller_sheet("NORTHSTAR-IV", f"inbox/{citco_path.name}", "../outside.csv")

    # 3. CLI pilot-tieout returns 0 on match, 2 on $100 mismatch
    terms_json = tmp_path / "citco_terms.json"
    terms_json.write_text(citco_case.term_sheet.model_dump_json(), encoding="utf-8")
    good_signoff = ws / "inbox" / "CITCO_BUYOUT_IV_controller_signoff.csv"
    rc_ok = fee_check_main([
        "pilot-tieout",
        "--terms", str(terms_json),
        "--notice", str(citco_path),
        "--signoff", str(good_signoff),
        "--out-dir", str(tmp_path / "cli_out"),
    ])
    assert rc_ok == 0

    bad_signoff = tmp_path / "bad_signoff.csv"
    bad_signoff.write_text(
        good_signoff.read_text(encoding="utf-8").replace("270000.00", "270100.00"),
        encoding="utf-8",
    )
    rc_bad = fee_check_main([
        "pilot-tieout",
        "--terms", str(terms_json),
        "--notice", str(citco_path),
        "--signoff", str(bad_signoff),
        "--out-dir", str(tmp_path / "cli_out"),
    ])
    assert rc_bad == 2


def test_ilpa_v2_reporting_template_importer(tmp_path: Path):
    wb = openpyxl.Workbook()
    ws_guide = wb.active
    ws_guide.title = "Suggested Guidance"
    ws_guide["B2"] = "Overview"

    ws = wb.create_sheet("Reporting Template")
    ws["B6"] = "Example Fund II, L.P."
    ws["E6"] = "QTD"
    ws["F6"] = "YTD"
    ws["B10"] = "A. Capital Account Statement for LP #5"
    ws["B11"] = "A.1 NAV Reconciliation and Summary of Fees, Expenses & Carried Interest"
    ws["E11"] = "LP #5's Allocation of Total Fund"
    ws["B21"] = "(Management Fees \u2013 Gross of Offsets, Waivers & Rebates)"
    ws["E21"] = -187500
    ws["B22"] = "Less Management Fee Rebate (input positive values)"
    ws["E22"] = 0
    ws["B23"] = "Less Fee Waivers (input positive values)"
    ws["E23"] = 0
    ws["B24"] = "Less Offsets to Management Fees (Applied During Period) (input positive values)"
    ws["E24"] = 82600
    ws["B25"] = "(Management Fees \u2013 Net of Offsets, Waivers & Rebates)"
    ws["E25"] = -104900

    p = tmp_path / "ilpa_reporting_v2.xlsx"
    wb.save(p)

    prof = explore_workbook(p)
    assert prof.detected_format == "ILPA_V2_REPORTING_TEMPLATE"
    assert prof.confidence == "HIGH"
    assert prof.primary_sheet == "Reporting Template"

    res = import_notice_file(p)
    assert res.detected_format == "ILPA_V2_REPORTING_TEMPLATE"
    assert res.sheet_used == "Reporting Template"
    assert res.subtotal_tied is True
    assert res.stated_subtotal == Decimal("104900.00")
    assert res.computed_subtotal == Decimal("104900.00")
    assert len(res.items) == 2
    mf, off = res.items
    assert mf.partner_id == "LP #5"
    assert mf.category == ItemCategory.MANAGEMENT_FEE
    assert mf.reported_amount == Decimal("104900.00")
    assert mf.source_ref and mf.source_ref.cell_ref == "E25"
    assert off.partner_id == "LP #5"
    assert off.category == ItemCategory.FEE_OFFSET
    assert off.reported_amount == Decimal("82600.00")
    assert off.source_ref and off.source_ref.cell_ref == "E24"

    # Tampered net line must fail subtotal tie-out gate
    ws["E25"] = -99999
    p_bad = tmp_path / "ilpa_reporting_v2_bad.xlsx"
    wb.save(p_bad)
    with pytest.raises(ValueError, match="tie-out failed"):
        import_notice_file(p_bad)


def test_ilpa_v2_capital_call_template_importer(tmp_path: Path):
    wb = openpyxl.Workbook()
    ws_guide = wb.active
    ws_guide.title = "Suggested Guidance"
    ws_guide["B2"] = "Overview"

    ws = wb.create_sheet("Call & Distribution Template")
    ws["B1"] = "ILPA Capital Call & Distribution Template"
    ws["B10"] = "LP / ID Number"
    ws["C10"] = "LP #5"
    ws["E20"] = "LP Total Net Amount Called / (Distributed)"
    ws["F20"] = 125000
    ws["B23"] = "Transaction Description"
    ws["E23"] = "Transaction Type"
    ws["H23"] = "LP Amount\n(Input Positive Values)"
    ws["K23"] = "Net Amount \nCalled / (Distributed)\n(Value)"

    ws["B24"] = "Follow-on investment into XYZ Co"
    ws["E24"] = "Capital Call: Investments"
    ws["H24"] = 20000
    ws["K24"] = 20000

    ws["B25"] = "Q2 Management Fee Call"
    ws["E25"] = "Capital Call: Management Fees"
    ws["H25"] = 105000
    ws["K25"] = 105000

    p = tmp_path / "ilpa_call_v2.xlsx"
    wb.save(p)

    prof = explore_workbook(p)
    assert prof.detected_format == "ILPA_V2_CAPITAL_CALL_TEMPLATE"
    assert prof.confidence == "HIGH"
    assert prof.primary_sheet == "Call & Distribution Template"

    res = import_notice_file(p)
    assert res.detected_format == "ILPA_V2_CAPITAL_CALL_TEMPLATE"
    assert res.sheet_used == "Call & Distribution Template"
    assert res.subtotal_tied is True
    assert res.stated_subtotal == Decimal("125000.00")
    assert res.computed_subtotal == Decimal("125000.00")
    assert len(res.items) == 2
    assert res.items[0].category == ItemCategory.CAPITAL_CALL
    assert res.items[0].reported_amount == Decimal("20000.00")
    assert res.items[0].source_ref and res.items[0].source_ref.cell_ref == "H24"
    assert res.items[1].category == ItemCategory.MANAGEMENT_FEE
    assert res.items[1].reported_amount == Decimal("105000.00")
    assert res.items[1].source_ref and res.items[1].source_ref.cell_ref == "H25"
