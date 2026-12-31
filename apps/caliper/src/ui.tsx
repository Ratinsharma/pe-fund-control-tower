import { useEffect, useRef, useState } from "react";
import { decimalToPercent, parsePercentInput, type PercentBounds } from "./percent.ts";

/** Scrutra B1: Brutalist Swiss Block S (five audit blocks) + wordmark, slate #334155. */
export function ScrutraLogo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="logo" aria-label="Scrutra">
      <span className="logo-mark" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      {!compact && (
        <span className="logo-text">
          <span className="logo-word">
            Scrutra<b>.</b>
          </span>
          <span className="logo-sub">PRIVATE MARKETS · CLOSE TOWER</span>
        </span>
      )}
    </span>
  );
}

/**
 * Percent input with bounds. The stored value is a decimal ("0.1" = 10%);
 * the field shows and accepts percent ("10" = 10%, never 1000%).
 * Out-of-bounds text is shown as an error and never committed.
 */
export function PercentInput(props: {
  label: string;
  /** Stored decimal, e.g. "0.015". */
  value: string;
  bounds: PercentBounds;
  disabled?: boolean;
  hint?: string;
  onCommit: (decimal: string) => void;
}) {
  const [text, setText] = useState(() => decimalToPercent(props.value));
  const [error, setError] = useState<string | null>(null);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) {
      setText(decimalToPercent(props.value));
      setError(null);
    }
  }, [props.value]);

  const commit = (raw: string) => {
    if (!raw.trim()) {
      setError(null);
      return;
    }
    const parsed = parsePercentInput(raw, props.bounds);
    if (parsed.ok) {
      setError(null);
      if (parsed.decimal !== props.value) props.onCommit(parsed.decimal);
    } else {
      setError(parsed.error);
    }
  };

  return (
    <label className="field">
      <span className="field-label">{props.label} (%)</span>
      <span className="pct-wrap">
        <input
          inputMode="decimal"
          aria-label={`${props.label} in percent`}
          aria-invalid={error !== null}
          value={text}
          disabled={props.disabled}
          placeholder={props.bounds.max <= 10 ? "e.g. 2" : "e.g. 10"}
          onFocus={() => {
            focused.current = true;
          }}
          onChange={(e) => {
            setText(e.target.value);
            commit(e.target.value);
          }}
          onBlur={() => {
            focused.current = false;
            if (error || !text.trim()) {
              // Revert to the last valid stored value; nothing half-typed sticks.
              setText(decimalToPercent(props.value));
              if (!text.trim()) setError(null);
            } else {
              setText(decimalToPercent(props.value) || text.replace(/%$/, ""));
            }
          }}
        />
        <span className="pct-suffix" aria-hidden="true">
          %
        </span>
      </span>
      {error ? (
        <span className="small field-error" role="alert">
          {error}
        </span>
      ) : props.hint ? (
        <span className="small muted">{props.hint}</span>
      ) : (
        <span className="small muted">
          {props.bounds.min}–{props.bounds.max}%. 10 means 10%.
        </span>
      )}
    </label>
  );
}
