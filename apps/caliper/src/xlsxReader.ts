/**
 * Small .xlsx reader with no dependencies. It reads one sheet's saved values as
 * text and nothing else: no formulas are run, no macros, no links are followed.
 *
 * It refuses what it cannot read exactly (error cells, formulas without a saved
 * result, dates it cannot convert) instead of returning a guess.
 */

const MAX_PART_BYTES = 64 * 1024 * 1024;
const MAX_ROWS = 200_000;
const MAX_COLUMNS = 16_384;

export interface SheetText {
  sheetName: string;
  rows: string[][];
}

function fail(message: string): never {
  throw new Error(message);
}

async function inflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PART_BYTES) {
      await reader.cancel();
      fail("The workbook is too large to read safely.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** Returns a function that reads one named part of the zip as text, or null when it is absent. */
function openZip(buffer: ArrayBuffer): (name: string) => Promise<string | null> {
  const view = new DataView(buffer);
  let end = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65_557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) {
    fail("This is not an .xlsx file. Old .xls and password-protected files are not supported. Save it as .xlsx or .csv.");
  }
  const parts = new Map<string, { method: number; size: number; offset: number; encrypted: boolean }>();
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) fail("The workbook's file list is damaged.");
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLength));
    parts.set(name.replace(/^\//, "").toLowerCase(), {
      encrypted: (view.getUint16(at + 8, true) & 1) === 1,
      method: view.getUint16(at + 10, true),
      size: view.getUint32(at + 20, true),
      offset: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return async (name) => {
    const part = parts.get(name.toLowerCase());
    if (!part) return null;
    if (part.encrypted) fail("The workbook is encrypted. Save a copy without a password.");
    if (part.size > MAX_PART_BYTES) fail("The workbook is too large to read safely.");
    const start = part.offset + 30 + view.getUint16(part.offset + 26, true) + view.getUint16(part.offset + 28, true);
    const data = new Uint8Array(buffer, start, part.size);
    if (part.method !== 0 && part.method !== 8) fail("The workbook uses a compression method that is not supported.");
    return new TextDecoder().decode(part.method === 0 ? data : await inflate(data));
  };
}

function unescapeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (whole, code: string) => {
    const named: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
    if (code in named) return named[code]!;
    const point = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });
}

interface Element {
  attrs: Record<string, string>;
  inner: string;
}

/** Yields each `<tag>` element, with or without a namespace prefix. These tags never nest in themselves. */
function* elements(xml: string, tag: string): Generator<Element> {
  const open = new RegExp(`<((?:[\\w.-]+:)?${tag})(\\s[^>]*?)?(/?)>`, "g");
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    const attrs: Record<string, string> = {};
    for (const a of (m[2] ?? "").matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attrs[a[1]!] = unescapeXml(a[2] ?? a[3] ?? "");
    }
    if (m[3] === "/") {
      yield { attrs, inner: "" };
      continue;
    }
    const close = xml.indexOf(`</${m[1]}>`, open.lastIndex);
    if (close < 0) fail("The workbook contains damaged data.");
    yield { attrs, inner: xml.slice(open.lastIndex, close) };
    open.lastIndex = close;
  }
}

function first(xml: string, tag: string): Element | null {
  return elements(xml, tag).next().value ?? null;
}

/** Text of a shared or inline string. Phonetic hints are not part of the value. */
function richText(xml: string): string {
  const visible = xml.replace(/<((?:[\w.-]+:)?rPh)\b[\s\S]*?<\/\1>/g, "");
  let out = "";
  for (const t of elements(visible, "t")) out += unescapeXml(t.inner);
  return out;
}

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0]?.toUpperCase() ?? fail(`Cell reference "${ref}" is not valid.`);
  let n = 0;
  for (const ch of letters) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

/** Writes 1.5E-2 as 0.015 so that later parsing stays exact. */
export function plainNumber(raw: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(raw.trim());
  if (!m) return fail(`"${raw}" is not a number.`);
  const [, sign, whole, frac = "", expText = "0"] = m;
  const exp = Number(expText);
  if (Math.abs(exp) > 400) fail(`"${raw}" is out of range.`);
  let digits = whole! + frac;
  let point = whole!.length + exp;
  if (point <= 0) {
    digits = "0".repeat(1 - point) + digits;
    point = 1;
  }
  digits = digits.padEnd(point, "0");
  const left = digits.slice(0, point).replace(/^0+(?=\d)/, "");
  const right = digits.slice(point).replace(/0+$/, "");
  // Two decimals at least, so a cell holding 250.125 is never read as 250 thousand.
  const shown = right.length === 3 ? `${right}0` : right;
  return `${sign}${left}${shown ? `.${shown}` : ""}`;
}

/** Excel stores dates as day numbers. Only whole days are accepted. */
function serialToIso(raw: string, date1904: boolean): string {
  const text = plainNumber(raw);
  if (!/^\d+$/.test(text)) return fail(`A date cell holds a time of day (${raw}). Use whole dates.`);
  const serial = Number(text) + (date1904 ? 1462 : 0);
  if (serial < 61 || serial > 2_958_465) return fail(`Date number ${raw} is out of range.`);
  return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
}

function dateStyles(stylesXml: string): boolean[] {
  const custom = new Map<string, boolean>();
  for (const f of elements(stylesXml, "numFmt")) {
    const code = (f.attrs.formatCode ?? "").replace(/"[^"]*"|\\.|\[[^\]]*\]|_./g, "");
    custom.set(f.attrs.numFmtId ?? "", /[dy]/i.test(code));
  }
  const cellXfs = first(stylesXml, "cellXfs")?.inner ?? "";
  return [...elements(cellXfs, "xf")].map(({ attrs }) => {
    const id = attrs.numFmtId ?? "0";
    const n = Number(id);
    return custom.get(id) ?? ((n >= 14 && n <= 17) || n === 22 || (n >= 27 && n <= 36) || (n >= 50 && n <= 58));
  });
}

function sheetPath(target: string): string {
  return target.startsWith("/") ? target.slice(1) : `xl/${target}`;
}

export async function readXlsx(buffer: ArrayBuffer, wanted?: string): Promise<SheetText> {
  const read = openZip(buffer);
  const workbook = await read("xl/workbook.xml");
  const rels = await read("xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) return fail("This file is not an .xlsx workbook. Save it as .xlsx or .csv.");

  const sheets = [...elements(workbook, "sheet")].map(({ attrs }) => ({
    name: attrs.name ?? "",
    rel: Object.entries(attrs).find(([k]) => /(^|:)id$/.test(k))?.[1] ?? "",
  }));
  const chosen = (wanted && sheets.find((s) => s.name === wanted)) || sheets[0];
  if (!chosen) return fail("The workbook has no sheets.");
  const target = [...elements(rels, "Relationship")].find((r) => r.attrs.Id === chosen.rel)?.attrs.Target;
  const sheet = target ? await read(sheetPath(target)) : null;
  if (sheet === null) return fail(`Sheet "${chosen.name}" could not be found in the file.`);

  const sharedXml = (await read("xl/sharedStrings.xml")) ?? "";
  const shared = [...elements(sharedXml, "si")].map((si) => richText(si.inner));
  const isDate = dateStyles((await read("xl/styles.xml")) ?? "");
  const flag1904 = first(workbook, "workbookPr")?.attrs.date1904;
  const date1904 = flag1904 === "1" || flag1904 === "true";

  const rows: string[][] = [];
  let rowIndex = -1;
  for (const row of elements(first(sheet, "sheetData")?.inner ?? "", "row")) {
    rowIndex = row.attrs.r ? Number(row.attrs.r) - 1 : rowIndex + 1;
    if (!(rowIndex >= 0 && rowIndex < MAX_ROWS)) fail("The sheet has too many rows.");
    while (rows.length <= rowIndex) rows.push([]);
    const cells = rows[rowIndex]!;
    let col = -1;
    for (const cell of elements(row.inner, "c")) {
      const ref = cell.attrs.r ?? `(row ${rowIndex + 1})`;
      col = cell.attrs.r ? columnIndex(cell.attrs.r) : col + 1;
      if (col >= MAX_COLUMNS) fail("The sheet has too many columns.");
      const type = cell.attrs.t ?? "n";
      const raw = first(cell.inner, "v")?.inner;
      let value = "";
      if (type === "inlineStr") value = richText(cell.inner);
      else if (raw === undefined) {
        if (first(cell.inner, "f")) {
          fail(`Cell ${ref} holds a formula without a saved result. Open the file in Excel, save it, and try again.`);
        }
      } else if (type === "e") fail(`Cell ${ref} shows the error ${unescapeXml(raw)}.`);
      else if (type === "s") value = shared[Number(raw)] ?? fail(`Cell ${ref} points to missing text.`);
      else if (type === "str") value = unescapeXml(raw);
      else if (type === "d") value = raw.slice(0, 10);
      else if (type === "b") value = raw === "1" ? "true" : "false";
      else value = isDate[Number(cell.attrs.s ?? "0")] ? serialToIso(raw, date1904) : plainNumber(raw);
      while (cells.length < col) cells.push("");
      cells[col] = value.replace(/\s+/g, " ").trim();
    }
  }
  return { sheetName: chosen.name, rows };
}

export function rowsToCsv(rows: readonly (readonly string[])[]): string {
  return rows
    .map((r) => r.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(","))
    .join("\n");
}
