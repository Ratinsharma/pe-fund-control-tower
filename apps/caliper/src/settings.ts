/**
 * Local-only display preferences, saved views, and reusable administrator
 * column mappings. Never included in the signed fund record.
 */

export type ThemeId = "ledger" | "high-contrast";
export type RowHeight = 32 | 40 | 48;

export interface SavedColumnMap {
  administrator: string;
  columns: Record<string, string>;
  updatedAt: string;
}

export interface LocalSettings {
  theme: ThemeId;
  rowHeight: RowHeight;
  adminColumnMaps: SavedColumnMap[];
  /** Typed name for confirmations/decisions. Settings only — never fund data. */
  actorName: string;
}

export const DEFAULT_SETTINGS: LocalSettings = {
  theme: "ledger",
  rowHeight: 40,
  adminColumnMaps: [],
  actorName: "",
};

const STORAGE_KEY = "caliper_local_settings_v1";

export function loadLocalSettings(): LocalSettings {
  if (typeof window === "undefined" || !window.localStorage) return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<LocalSettings>;
    // Removed themes/layouts in stored settings fall back to ledger/side.
    const themes: ThemeId[] = ["ledger", "high-contrast"];
    return {
      theme: themes.includes(parsed.theme as ThemeId) ? (parsed.theme as ThemeId) : "ledger",
      rowHeight: parsed.rowHeight === 32 || parsed.rowHeight === 48 ? parsed.rowHeight : 40,
      adminColumnMaps: Array.isArray(parsed.adminColumnMaps) ? parsed.adminColumnMaps : [],
      actorName: typeof parsed.actorName === "string" ? parsed.actorName.slice(0, 120) : "",
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveLocalSettings(settings: LocalSettings): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors in restricted browsers.
  }
}

export const THEME_LABELS: Record<ThemeId, string> = {
  ledger: "Ledger",
  "high-contrast": "High contrast",
};
