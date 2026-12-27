import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const APP_DIR = join(import.meta.dir, "..");
const SRC_DIR = join(APP_DIR, "src");
const ENGINE_SRC_DIR = join(APP_DIR, "..", "..", "packages", "engine", "src");

function walkFiles(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkFiles(full, ext));
    else if (ext.test(name)) out.push(full);
  }
  return out;
}

describe("offline CSP and zero outside connections", () => {
  test("index.html sets strict offline Content-Security-Policy", () => {
    const html = readFileSync(join(APP_DIR, "index.html"), "utf8");
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("connect-src 'none'");
    expect(html).not.toMatch(/https?:\/\//i);
  });

  test("app and engine source trees make zero network calls or external URL references", () => {
    const files = [
      ...walkFiles(SRC_DIR, /\.(ts|tsx|css)$/),
      ...walkFiles(ENGINE_SRC_DIR, /\.(ts|tsx)$/),
    ];
    expect(files.length).toBeGreaterThan(5);
    const forbidden = [
      /\bfetch\s*\(/,
      /\bXMLHttpRequest\b/,
      /\bWebSocket\b/,
      /\bEventSource\b/,
      /\bsendBeacon\b/,
      /https?:\/\//i,
    ];
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      for (const re of forbidden) {
        expect(re.test(content), `${file} matched forbidden pattern ${re}`).toBe(false);
      }
    }
  });
});
