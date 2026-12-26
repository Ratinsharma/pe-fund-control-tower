import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const APP_DIR = join(import.meta.dir, "..");
const SRC_DIR = join(APP_DIR, "src");

describe("offline CSP and zero outside connections", () => {
  test("index.html sets strict offline Content-Security-Policy", () => {
    const html = readFileSync(join(APP_DIR, "index.html"), "utf8");
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("connect-src 'none'");
    expect(html).not.toMatch(/https?:\/\//i);
  });

  test("source files make zero network calls or external URL references", () => {
    const files = readdirSync(SRC_DIR).filter((f) => /\.(ts|tsx|css)$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    const forbidden = [
      /\bfetch\s*\(/,
      /\bXMLHttpRequest\b/,
      /\bWebSocket\b/,
      /\bEventSource\b/,
      /\bsendBeacon\b/,
      /https?:\/\//i,
    ];
    for (const file of files) {
      const content = readFileSync(join(SRC_DIR, file), "utf8");
      for (const re of forbidden) {
        expect(re.test(content), `${file} matched forbidden pattern ${re}`).toBe(false);
      }
    }
  });
});
