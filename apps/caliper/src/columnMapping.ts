/**
 * Step 5: Reusable administrator column mapping helpers.
 * Stored inside local settings so a second quarter from the same administrator
 * loads without matching columns again.
 */

import type { SavedColumnMap } from "./settings.ts";

export function upsertColumnMap(
  maps: readonly SavedColumnMap[],
  administrator: string,
  columns: Record<string, string>,
): SavedColumnMap[] {
  const key = administrator.trim().toLowerCase();
  const next: SavedColumnMap = {
    administrator: administrator.trim(),
    columns: { ...columns },
    updatedAt: new Date().toISOString(),
  };
  const rest = maps.filter((m) => m.administrator.trim().toLowerCase() !== key);
  return [...rest, next].sort((a, b) => a.administrator.localeCompare(b.administrator));
}

export function findColumnMap(
  maps: readonly SavedColumnMap[],
  administrator: string,
): SavedColumnMap | null {
  const key = administrator.trim().toLowerCase();
  return maps.find((m) => m.administrator.trim().toLowerCase() === key) ?? null;
}

export function applyColumnMapToCsv(
  csvText: string,
  map: SavedColumnMap,
): string {
  const lines = csvText.split(/\r?\n/);
  if (lines.length === 0) return csvText;
  const header = lines[0]!.split(",").map((h) => {
    const clean = h.trim();
    return map.columns[clean] ?? clean;
  });
  return [header.join(","), ...lines.slice(1)].join("\n");
}
