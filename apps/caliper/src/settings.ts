/**
 * Local-only display preferences, saved views, and reusable administrator
 * column mappings. Never included in the signed fund record.
 */

export type ThemeId = "ledger" | "graphite" | "paper" | "forest" | "midnight" | "high-contrast";
export type LayoutMode = "side" | "top" | "focus";
export type RowHeight = 32 | 40 | 48;

export interface SavedColumnMap {
  administrator: string;
  columns: Record<string, string>;
  updatedAt: string;
}

export interface LocalSettings {
  theme: ThemeId;
  layout: LayoutMode;
  rowHeight: RowHeight;
  adminColumnMaps: SavedColumnMap[];
}

export const DEFAULT_SETTINGS: LocalSettings = {
  theme: "ledger",
  layout: "side",
  rowHeight: 40,
  adminColumnMaps: [],
};

const STORAGE_KEY = "caliper_local_settings_v1";

export function loadLocalSettings(): LocalSettings {
  if (typeof window === "undefined" || !window.localStorage) return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<LocalSettings>;
    return {
      theme: parsed.theme ?? "ledger",
      layout: parsed.layout ?? "side",
      rowHeight: parsed.rowHeight === 32 || parsed.rowHeight === 48 ? parsed.rowHeight : 40,
      adminColumnMaps: Array.isArray(parsed.adminColumnMaps) ? parsed.adminColumnMaps : [],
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
  graphite: "Graphite",
  paper: "Paper",
  forest: "Forest",
  midnight: "Midnight",
  "high-contrast": "High contrast",
};

export const LAYOUT_LABELS: Record<LayoutMode, string> = {
  side: "Side menu",
  top: "Top menu",
  focus: "Focus",
};
