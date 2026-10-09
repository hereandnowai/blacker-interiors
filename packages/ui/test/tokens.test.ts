import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The design system rule from docs/plans/phase-1.md (S1): components use design tokens only. A raw Tailwind palette class
 * (`text-slate-700`, `bg-white`) would ignore the tokens and a workspace's own accent colour, so it fails here.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const SOURCES = ["packages/ui/src", "apps/web/src"];
const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const RAW = new RegExp(
  String.raw`\b(?:bg|text|border|outline|ring|divide|fill|stroke|from|via|to|decoration|accent|caret|shadow)-(?:(?:${PALETTE})-\d{2,3}|white|black)\b`,
  "g",
);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

describe("design tokens", () => {
  it("no component uses a raw palette colour class", () => {
    const hits = SOURCES.flatMap((source) =>
      files(join(root, source)).flatMap((path) =>
        [...readFileSync(path, "utf8").matchAll(RAW)].map((m) => `${relative(root, path)}: ${m[0]}`),
      ),
    );
    expect(hits).toEqual([]);
  });

  it("the pattern itself catches raw classes and allows token classes", () => {
    expect("text-slate-700 bg-white border-teal-200".match(RAW)).toHaveLength(3);
    expect("text-ink bg-surface border-line-strong text-on-accent bg-warn-tint".match(RAW)).toBeNull();
  });
});
