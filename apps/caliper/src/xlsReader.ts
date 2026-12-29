/**
 * Small reader for old .xls workbooks (Excel 97 to 2003), with no dependencies.
 * It reads one sheet's saved values as text, under the same rules as .xlsx: no
 * formulas are run, and what cannot be read exactly is refused.
 *
 * Layout: an .xls file is a set of streams ([MS-CFB]). The "Workbook" stream is
 * a list of records, each a type, a length and data ([MS-XLS]).
 */

import {
  cellRef,
  fail,
  importFileSizeError,
  isDateFormat,
  MAX_ROWS,
  MAX_SHARED_STRINGS,
  MAX_TOTAL_CELLS,
  plainNumber,
  serialToIso,
  type SheetText,
} from "./sheet.ts";

const END_OF_CHAIN = 0xfffffffe;
const FREE = 0xffffffff;

export function isCompoundFile(buffer: ArrayBuffer): boolean {
  return buffer.byteLength > 512 && new DataView(buffer).getUint32(0) === 0xd0cf11e0;
}

/** Joins the sectors of one stream. A chain that loops or leaves the file is refused. */
function follow(start: number, table: readonly number[], sector: (n: number) => Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let n = start; n !== END_OF_CHAIN && n !== FREE; n = table[n]!) {
    if (n >= table.length || parts.length > table.length) fail("The file is damaged.");
    const part = sector(n);
    parts.push(part);
    size += part.length;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function numbers(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: bytes.length >> 2 }, (_, i) => view.getUint32(i * 4, true));
}

/** Reads the named streams of the file. */
function openCompound(buffer: ArrayBuffer): Map<string, () => Uint8Array> {
  const head = new DataView(buffer);
  const size = 1 << head.getUint16(30, true);
  const miniSize = 1 << head.getUint16(32, true);
  if ((size !== 512 && size !== 4096) || miniSize !== 64) fail("The file is damaged.");
  const bytes = new Uint8Array(buffer);
  const sector = (n: number) => {
    const at = (n + 1) * size;
    if (at >= bytes.length) fail("The file is damaged.");
    // The last sector may be short when the file was cut at its real end.
    return bytes.subarray(at, at + size);
  };

  const fatSectors = Array.from({ length: 109 }, (_, i) => head.getUint32(76 + i * 4, true));
  let next = head.getUint32(68, true);
  for (let left = head.getUint32(72, true); left > 0 && next < END_OF_CHAIN; left -= 1) {
    if (fatSectors.length * size > bytes.length) fail("The file is damaged.");
    const list = numbers(sector(next));
    next = list.pop()!;
    fatSectors.push(...list);
  }
  const fat = fatSectors.filter((n) => n < END_OF_CHAIN - 1).flatMap((n) => numbers(sector(n)));

  const directory = follow(head.getUint32(48, true), fat, sector);
  const miniFat = numbers(follow(head.getUint32(60, true), fat, sector));
  const cutoff = head.getUint32(56, true);
  const dir = new DataView(directory.buffer);
  const streams = new Map<string, () => Uint8Array>();
  let mini = new Uint8Array();
  for (let at = 0; at + 128 <= directory.length; at += 128) {
    const nameBytes = dir.getUint16(at + 64, true);
    const type = directory[at + 66];
    if (nameBytes < 2 || nameBytes > 64) continue;
    const name = new TextDecoder("utf-16le").decode(directory.subarray(at, at + nameBytes - 2));
    const start = dir.getUint32(at + 116, true);
    const length = dir.getUint32(at + 120, true);
    if (type === 5) mini = new Uint8Array(follow(start, fat, sector));
    if (type !== 2 || streams.has(name.toLowerCase())) continue;
    streams.set(name.toLowerCase(), () => {
      const data =
        length < cutoff
          ? follow(start, miniFat, (n) => mini.subarray(n * miniSize, (n + 1) * miniSize))
          : follow(start, fat, sector);
      if (data.length < length) fail("The file is damaged.");
      return data.subarray(0, length);
    });
  }
  return streams;
}

interface Rec {
  type: number;
  data: DataView;
}

function* records(stream: Uint8Array, from: number): Generator<Rec> {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  for (let at = from; at + 4 <= stream.length; ) {
    const length = view.getUint16(at + 2, true);
    if (at + 4 + length > stream.length) fail("The file is damaged.");
    yield { type: view.getUint16(at, true), data: new DataView(stream.buffer, stream.byteOffset + at + 4, length) };
    at += 4 + length;
  }
}

/** Reads text that may run on into the records that follow. */
class TextReader {
  private block = 0;
  private at = 0;
  constructor(private readonly blocks: DataView[]) {}

  private room(): number {
    while (this.at >= this.blocks[this.block]!.byteLength) {
      if (this.block + 1 >= this.blocks.length) fail("The file is damaged.");
      this.block += 1;
      this.at = 0;
    }
    return this.blocks[this.block]!.byteLength - this.at;
  }

  byte(): number {
    this.room();
    return this.blocks[this.block]!.getUint8(this.at++);
  }

  number(bytes: number): number {
    let value = 0;
    for (let i = 0; i < bytes; i += 1) value += this.byte() * 2 ** (8 * i);
    return value;
  }

  skip(bytes: number): void {
    for (let left = bytes; left > 0; ) {
      const step = Math.min(left, this.room());
      this.at += step;
      left -= step;
    }
  }

  /** `lengthBytes` is the width of the character count in front of the text. */
  text(lengthBytes: 1 | 2): string {
    const count = this.number(lengthBytes);
    const flags = this.byte();
    const runs = flags & 8 ? this.number(2) : 0;
    const extra = flags & 4 ? this.number(4) : 0;
    let wide = (flags & 1) === 1;
    let out = "";
    for (let i = 0; i < count; i += 1) {
      if (this.at >= this.blocks[this.block]!.byteLength) {
        // Text that runs on starts the next record with a new width flag.
        wide = (this.byte() & 1) === 1;
      }
      out += String.fromCharCode(this.number(wide ? 2 : 1));
    }
    this.skip(runs * 4 + extra);
    return out;
  }
}

/** A short number form: 30 bits, whole or the top of a decimal, possibly in hundredths. */
function shortNumber(raw: number): number {
  let value: number;
  if (raw & 2) value = raw >> 2;
  else {
    const view = new DataView(new ArrayBuffer(8));
    view.setInt32(0, raw & ~3);
    value = view.getFloat64(0);
  }
  return raw & 1 ? value / 100 : value;
}

const ERRORS: Record<number, string> = {
  0x00: "#NULL!",
  0x07: "#DIV/0!",
  0x0f: "#VALUE!",
  0x17: "#REF!",
  0x1d: "#NAME?",
  0x24: "#NUM!",
  0x2a: "#N/A",
};

export function readXls(buffer: ArrayBuffer, wanted?: string): SheetText {
  const tooLarge = importFileSizeError(buffer.byteLength);
  if (tooLarge) fail(tooLarge);
  const streams = openCompound(buffer);
  if (streams.has("encryptedpackage")) fail("The workbook has a password. Save a copy without one.");
  const open = streams.get("workbook");
  if (!open) {
    return fail(
      streams.has("book")
        ? "This file is from Excel 95 or earlier. Save it as .xlsx or .csv."
        : "This file is not an Excel workbook. Save it as .xlsx or .csv.",
    );
  }
  const stream = open();

  const sheets: { name: string; offset: number }[] = [];
  const formats = new Map<number, string>();
  const cellFormats: number[] = [];
  const textBlocks: DataView[] = [];
  let date1904 = false;
  let previous = 0;
  for (const { type, data } of records(stream, 0)) {
    if (type === 0x0a) break;
    if (type === 0x0809 && data.getUint16(0, true) !== 0x0600) {
      fail("This file is from Excel 95 or earlier. Save it as .xlsx or .csv.");
    } else if (type === 0x2f) fail("The workbook has a password. Save a copy without one.");
    else if (type === 0x22) date1904 = data.getUint16(0, true) === 1;
    else if (type === 0x85 && data.getUint8(5) === 0) {
      const rest = new DataView(data.buffer, data.byteOffset + 6, data.byteLength - 6);
      sheets.push({ name: new TextReader([rest]).text(1), offset: data.getUint32(0, true) });
    } else if (type === 0x041e) {
      const rest = new DataView(data.buffer, data.byteOffset + 2, data.byteLength - 2);
      formats.set(data.getUint16(0, true), new TextReader([rest]).text(2));
    } else if (type === 0xe0) cellFormats.push(data.getUint16(2, true));
    else if (type === 0xfc || (type === 0x3c && previous === 0xfc)) textBlocks.push(data);
    // A run of continuation records belongs to the record that started it.
    if (type !== 0x3c) previous = type;
  }
  const isDate = cellFormats.map((id) => isDateFormat(id, formats.get(id)));

  const shared: string[] = [];
  if (textBlocks.length > 0) {
    const reader = new TextReader(textBlocks);
    reader.skip(4);
    const count = reader.number(4);
    if (count > MAX_SHARED_STRINGS) fail("The workbook has too many text values to read safely.");
    for (let i = 0; i < count; i += 1) shared.push(reader.text(2));
  }

  const chosen = (wanted && sheets.find((s) => s.name === wanted)) || sheets[0];
  if (!chosen) return fail("The workbook has no sheets.");

  const rows: string[][] = [];
  let totalCells = 0;
  const put = (row: number, col: number, value: string) => {
    if (row >= MAX_ROWS) fail("The sheet has too many rows.");
    while (rows.length <= row) rows.push([]);
    const cells = rows[row]!;
    // Count materialised cells (padding included) before allocating them.
    totalCells += Math.max(1, col + 1 - cells.length);
    if (totalCells > MAX_TOTAL_CELLS) fail("The sheet has too many cells to read safely.");
    while (cells.length < col) cells.push("");
    cells[col] = value.replace(/\s+/g, " ").trim();
  };
  const putNumber = (row: number, col: number, style: number, value: number) => {
    if (!Number.isFinite(value)) fail(`Cell ${cellRef(row, col)} holds a number that cannot be read.`);
    put(row, col, isDate[style] ? serialToIso(String(value), date1904) : plainNumber(String(value)));
  };
  const putOther = (row: number, col: number, isError: boolean, code: number) => {
    if (isError) fail(`Cell ${cellRef(row, col)} shows the error ${ERRORS[code] ?? "code " + code}.`);
    put(row, col, code === 1 ? "true" : "false");
  };

  let depth = 0;
  let ended = false;
  let textFormula: { row: number; col: number } | null = null;
  for (const { type, data } of records(stream, chosen.offset)) {
    // Charts inside the sheet have their own start and end marks.
    if (type === 0x0809) depth += 1;
    else if (type === 0x0a) {
      depth -= 1;
      if (depth <= 0) {
        ended = true;
        break;
      }
    }
    if (depth !== 1) continue;
    if (type === 0x0207 && textFormula) {
      put(textFormula.row, textFormula.col, new TextReader([data]).text(2));
      textFormula = null;
      continue;
    }
    if (![0x0203, 0x027e, 0xbd, 0xfd, 0x0204, 0x0205, 0x06].includes(type)) continue;
    const row = data.getUint16(0, true);
    const col = data.getUint16(2, true);
    const style = data.getUint16(4, true);
    if (type === 0x0203) putNumber(row, col, style, data.getFloat64(6, true));
    else if (type === 0x027e) putNumber(row, col, style, shortNumber(data.getInt32(6, true)));
    else if (type === 0xbd) {
      for (let at = 4, c = col; at + 8 <= data.byteLength; at += 6, c += 1) {
        putNumber(row, c, data.getUint16(at, true), shortNumber(data.getInt32(at + 2, true)));
      }
    } else if (type === 0xfd) {
      put(row, col, shared[data.getUint32(6, true)] ?? fail(`Cell ${cellRef(row, col)} points to missing text.`));
    } else if (type === 0x0204) {
      put(row, col, new TextReader([new DataView(data.buffer, data.byteOffset + 6, data.byteLength - 6)]).text(2));
    } else if (type === 0x0205) putOther(row, col, data.getUint8(7) === 1, data.getUint8(6));
    else if (data.getUint16(12, true) !== 0xffff) putNumber(row, col, style, data.getFloat64(6, true));
    else {
      const kind = data.getUint8(6);
      if (kind === 0) textFormula = { row, col };
      else if (kind === 1 || kind === 2) putOther(row, col, kind === 2, data.getUint8(8));
      else put(row, col, "");
    }
  }
  if (!ended) fail("The file is damaged.");
  return { sheetName: chosen.name, rows };
}
