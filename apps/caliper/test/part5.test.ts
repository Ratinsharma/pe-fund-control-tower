import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("Part 5: auditor record print view", () => {
  test("styles.css defines black-and-white print styles that keep rows whole", () => {
    const css = readFileSync(join(import.meta.dir, "..", "src", "styles.css"), "utf8");
    expect(css).toContain("@media print");
    expect(css).toContain("break-inside: avoid");
    expect(css).toContain(".auditor-record");
    expect(css).toContain(".print-draft-mark");
  });

  test("AuditorRecord includes required wording and sections", () => {
    const src = readFileSync(join(import.meta.dir, "..", "src", "AuditorRecord.tsx"), "utf8");
    expect(src).toContain("Names were typed, not proven");
    expect(src).toContain("DRAFT");
    expect(src).toContain("Not checked");
    expect(src).toContain("Last hash:");
    expect(src).toContain("Fee waiver");
    expect(src).toContain("Sign-off");
  });
});
