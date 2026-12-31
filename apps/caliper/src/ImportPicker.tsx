/**
 * Step 3: Self-contained sheet picker, dropdown column mapper (over the first
 * 5 rows), and blank CSV template download controls.
 */

import { useMemo, useState } from "react";
import {
  applyColumnMapping,
  suggestColumnMapping,
  type TargetFieldSpec,
} from "./columnMapping.ts";
import { downloadCsvTemplate, CSV_TEMPLATES, type TemplateKind } from "./templates.ts";
import type { ReadableSheetInfo } from "./xlsxImport.ts";

export interface SheetPickerProps {
  sheets: readonly ReadableSheetInfo[];
  onSelect: (sheetName: string) => void;
  onCancel?: () => void;
}

export function SheetPicker({ sheets, onSelect, onCancel }: SheetPickerProps) {
  return (
    <div className="panel" role="dialog" aria-label="Choose a worksheet">
      <div className="panel-head">
        <h3>Choose a sheet to import</h3>
        <p className="muted">
          This workbook has {sheets.length} sheets with readable data. Pick the one you want to load.
        </p>
      </div>
      <div style={{ display: "grid", gap: "0.5rem" }}>
        {sheets.map((sheet) => (
          <button
            key={sheet.name}
            type="button"
            className="btn"
            style={{ justifyContent: "space-between", display: "flex", alignItems: "center", textAlign: "left" }}
            onClick={() => onSelect(sheet.name)}
          >
            <span>
              <strong>{sheet.name}</strong>
              <span className="muted" style={{ marginLeft: "0.75rem", fontSize: "0.85em" }}>
                {sheet.rowCount} rows &middot; {sheet.columnCount} columns
              </span>
            </span>
            <span className="muted" style={{ fontSize: "0.85em" }}>
              {sheet.headers.slice(0, 4).join(", ")}
              {sheet.headers.length > 4 ? "…" : ""}
            </span>
          </button>
        ))}
      </div>
      {onCancel ? (
        <div style={{ marginTop: "0.75rem" }}>
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  );
}

export interface ColumnMapperProps {
  headers: readonly string[];
  rows: readonly (readonly string[])[];
  targetFields: readonly TargetFieldSpec[];
  onConfirm: (mappedRows: string[][], mapping: Record<string, string>) => void;
  onCancel?: () => void;
}

export function ColumnMapper({
  headers,
  rows,
  targetFields,
  onConfirm,
  onCancel,
}: ColumnMapperProps) {
  const initial = useMemo(
    () => suggestColumnMapping(headers, rows, targetFields),
    [headers, rows, targetFields],
  );
  const [mapping, setMapping] = useState<Record<string, string>>(initial.mapping);

  const missingRequired = useMemo(() => {
    const assigned = new Set(Object.values(mapping).filter(Boolean));
    return targetFields.filter((f) => f.required && !assigned.has(f.key));
  }, [mapping, targetFields]);

  const setColumn = (sourceHeader: string, targetKey: string) => {
    setMapping((prev) => {
      const next = { ...prev };
      if (!targetKey) delete next[sourceHeader];
      else next[sourceHeader] = targetKey;
      return next;
    });
  };

  return (
    <div className="panel" role="dialog" aria-label="Match spreadsheet columns">
      <div className="panel-head">
        <h3>Match columns</h3>
        <p className="muted">
          Confirm which spreadsheet column belongs to each field using the first {initial.sampleRows.length} rows.
        </p>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table className="table">
          <thead>
            <tr>
              <th>Spreadsheet column</th>
              <th>Sample values (first 5 rows)</th>
              <th>Maps to</th>
            </tr>
          </thead>
          <tbody>
            {headers.map((header, colIdx) => {
              const samples = initial.sampleRows
                .map((r) => r[colIdx] ?? "")
                .filter((v) => v.length > 0)
                .slice(0, 5);
              return (
                <tr key={`${header}-${colIdx}`}>
                  <td><strong>{header || `(Column ${colIdx + 1})`}</strong></td>
                  <td className="muted" style={{ fontSize: "0.85em" }}>
                    {samples.length > 0 ? samples.join(" | ") : "—"}
                  </td>
                  <td>
                    <select
                      aria-label={`Map column ${header || colIdx + 1}`}
                      value={mapping[header] ?? ""}
                      onChange={(e) => setColumn(header, e.target.value)}
                    >
                      <option value="">Ignore column</option>
                      {targetFields.map((field) => (
                        <option key={field.key} value={field.key}>
                          {field.label}{field.required ? " *" : ""}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {missingRequired.length > 0 ? (
        <p className="error" style={{ marginTop: "0.75rem" }}>
          Still needed: {missingRequired.map((f) => f.label).join(", ")}.
        </p>
      ) : null}
      <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.75rem" }}>
        <button
          type="button"
          className="btn primary"
          disabled={missingRequired.length > 0}
          onClick={() => onConfirm(applyColumnMapping(rows, mapping, headers), mapping)}
        >
          Use this mapping
        </button>
        {onCancel ? (
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function TemplateDownloads() {
  const kinds: TemplateKind[] = ["investors", "investments", "bills"];
  return (
    <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
      <span className="muted" style={{ fontSize: "0.85em" }}>Blank templates:</span>
      {kinds.map((kind) => {
        const tpl = CSV_TEMPLATES[kind];
        return (
          <button
            key={kind}
            type="button"
            className="btn ghost"
            onClick={() => downloadCsvTemplate(kind)}
            title={tpl.description}
          >
            {tpl.label}
          </button>
        );
      })}
    </div>
  );
}
