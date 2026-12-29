/**
 * Zero-dependency PDF 1.4 writer for investor statements and standalone audit packets.
 * Uses built-in Helvetica Type1 font (no embedded font bloat, no network calls).
 * Every page footer carries the GP-only caveat, whatever the body says.
 */

import { GP_ONLY_CAVEAT } from "./caveat.ts";

function escapePdfText(text: string): string {
  // Strip non-printable ASCII and escape PDF string literals.
  const ascii = text.replace(/[^\x20-\x7e]/g, " ");
  return ascii.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapLines(text: string, maxChars = 88): string[] {
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.length <= maxChars) {
      out.push(rawLine);
      continue;
    }
    let rest = rawLine;
    while (rest.length > maxChars) {
      let cut = rest.lastIndexOf(" ", maxChars);
      if (cut < 10) cut = maxChars;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut).trimStart();
    }
    if (rest.length > 0) out.push(rest);
  }
  return out;
}

export function buildPdfDocument(title: string, bodyText: string, draft = false): Uint8Array {
  const lines = wrapLines(bodyText, 88);
  const linesPerPage = 48;
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(1, lines.length); i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }

  const objects: string[] = [];
  const addObj = (body: string) => {
    objects.push(body);
    return objects.length; // 1-indexed object number
  };

  // Object 1: Catalog (placeholder kids patched after)
  const catalogId = addObj("");
  // Object 2: Pages (placeholder)
  const pagesId = addObj("");
  // Object 3: Font (Helvetica)
  const fontId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  const pageIds: number[] = [];
  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    const pageLines = pages[pIdx]!;
    const cmds: string[] = [];
    if (draft) {
      cmds.push("BT /F1 10 Tf 500 760 Td (DRAFT) Tj ET");
    }
    cmds.push("BT /F1 12 Tf 50 755 Td (" + escapePdfText(title) + ") Tj ET");
    cmds.push("BT /F1 9.5 Tf 50 732 Td 13 TL");
    for (const ln of pageLines) {
      cmds.push("(" + escapePdfText(ln) + ") Tj T*");
    }
    cmds.push("ET");
    cmds.push(`BT /F1 8 Tf 50 32 Td (Page ${pIdx + 1} of ${pages.length} - ${GP_ONLY_CAVEAT}. Names were typed, not proven.) Tj ET`);
    const stream = cmds.join("\n");
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  const enc = new TextEncoder();
  const parts: string[] = ["%PDF-1.4\n"];
  const offsets: number[] = [0];
  let bytePos = enc.encode(parts[0]!).length;

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(bytePos);
    const chunk = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    parts.push(chunk);
    bytePos += enc.encode(chunk).length;
  }

  const xrefPos = bytePos;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]!).padStart(10, "0")} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  parts.push(xrefLines.join(""), trailer);
  return enc.encode(parts.join(""));
}
