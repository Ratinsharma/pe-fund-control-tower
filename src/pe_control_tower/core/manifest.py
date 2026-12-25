"""Run checksums and fail-closed file hashing.

The checksum covers the whole report except the checksum fields. It is not signed.
A report stored by an older engine, which hashed only five summary totals, has an
older checksum that does not cover individual lines.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from pe_control_tower import __version__


def canonical_sha256(payload: Any) -> str:
    """Compute deterministic SHA-256 over canonical JSON serialization."""
    serialized = json.dumps(payload, sort_keys=True, default=str, separators=(",", ":"))
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()


def sha256_file(path: Path) -> str:
    """Compute SHA-256 of an input file. Fails closed if missing or empty."""
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Required manifest input file missing: {p}")
    data = p.read_bytes()
    if len(data) == 0:
        raise ValueError(f"Required manifest input file is empty: {p}")
    return hashlib.sha256(data).hexdigest()


class RunManifest(BaseModel):
    """Provenance record for a verification or close run."""

    model_config = ConfigDict(extra="forbid")

    run_id: str
    created_at_utc: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    engine_version: str = __version__
    rule_version: str
    perspective: str
    input_file_hashes: dict[str, str] = Field(default_factory=dict)
    term_sheet_sha256: str
    output_summary_sha256: str
    manifest_sha256: str = ""

    @classmethod
    def build(
        cls,
        *,
        run_id: str,
        rule_version: str,
        perspective: str,
        input_files: list[Path] | None,
        term_sheet_payload: dict[str, Any],
        output_summary_payload: dict[str, Any],
    ) -> "RunManifest":
        file_hashes: dict[str, str] = {}
        for f in input_files or []:
            file_hashes[f.name] = sha256_file(f)

        ts_hash = canonical_sha256(term_sheet_payload)
        out_hash = canonical_sha256(output_summary_payload)
        manifest_body = {
            "run_id": run_id,
            "engine_version": __version__,
            "rule_version": rule_version,
            "perspective": perspective,
            "input_file_hashes": file_hashes,
            "term_sheet_sha256": ts_hash,
            "output_summary_sha256": out_hash,
        }
        return cls(
            run_id=run_id,
            rule_version=rule_version,
            perspective=perspective,
            input_file_hashes=file_hashes,
            term_sheet_sha256=ts_hash,
            output_summary_sha256=out_hash,
            manifest_sha256=canonical_sha256(manifest_body),
        )


_CHECKSUM_FIELDS = ("manifest_sha256", "manifest_summary")


def _manifest_body(
    *,
    run_id: str,
    engine_version: str,
    rule_version: str,
    perspective: str,
    input_file_hashes: dict[str, str],
    term_sheet_sha256: str,
    output_summary_sha256: str,
) -> dict[str, Any]:
    return {
        "run_id": run_id,
        "engine_version": engine_version,
        "rule_version": rule_version,
        "perspective": perspective,
        "input_file_hashes": input_file_hashes,
        "term_sheet_sha256": term_sheet_sha256,
        "output_summary_sha256": output_summary_sha256,
    }


def _legacy_summary(report_payload: dict[str, Any]) -> dict[str, Any]:
    """The five totals hashed by reports stored before line coverage."""
    return {
        "items_checked": report_payload.get("items_checked", 0),
        "disagreements": report_payload.get("disagreement_count", 0),
        "total_reported": str(report_payload.get("total_reported", "0.00")),
        "total_expected": str(report_payload.get("total_expected", "0.00")),
        "total_material_variance": str(report_payload.get("total_material_variance", "0.00")),
    }


def verify_report_manifest(
    terms_payload: dict[str, Any],
    report_payload: dict[str, Any],
    input_files: list[Path] | None = None,
) -> dict[str, Any]:
    """Recompute the checksum over the whole report, excluding the checksum fields."""
    file_hashes: dict[str, str] = {}
    for f in input_files or []:
        file_hashes[f.name] = sha256_file(f)

    manifest_summary = report_payload.get("manifest_summary") or {}
    file_hashes_used = file_hashes if input_files is not None else manifest_summary.get("input_file_hashes", {})
    ts_hash = canonical_sha256(terms_payload)
    covered = {key: value for key, value in report_payload.items() if key not in _CHECKSUM_FIELDS}
    expected_sha = str(report_payload.get("manifest_sha256", ""))

    def _sha_for(output_payload: dict[str, Any]) -> str:
        body = _manifest_body(
            run_id=str(report_payload.get("run_id", "")),
            engine_version=str(manifest_summary.get("engine_version", __version__)),
            rule_version=str(terms_payload.get("lpa_version", "LPA-v1.0")),
            perspective=str(terms_payload.get("perspective", report_payload.get("perspective", ""))),
            input_file_hashes=file_hashes_used,
            term_sheet_sha256=ts_hash,
            output_summary_sha256=canonical_sha256(output_payload),
        )
        return canonical_sha256(body)

    actual_sha = _sha_for(covered)
    if expected_sha and actual_sha == expected_sha:
        status = "VERIFIED_INTACT"
        intact = True
        covers = "the whole report except the checksum fields"
    elif expected_sha and _sha_for(_legacy_summary(report_payload)) == expected_sha:
        status = "OLDER_CHECKSUM"
        intact = False
        covers = "This report has an older checksum. It does not cover individual lines."
        actual_sha = expected_sha
    else:
        status = "TAMPERED"
        intact = False
        covers = "the whole report except the checksum fields"
    return {
        "status": status,
        "intact": intact,
        "covers": covers,
        "expected_sha256": expected_sha,
        "actual_sha256": actual_sha,
        "verified_at_utc": datetime.now(timezone.utc).isoformat(),
    }
