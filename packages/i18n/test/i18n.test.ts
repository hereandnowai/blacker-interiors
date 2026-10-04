import { describe, expect, it } from "vitest";
import {
  COMPLETE_LOCALES,
  directionOf,
  flattenKeys,
  isLocale,
  loadMessages,
  rawCatalogs,
  resolveLocale,
  type MessageTree,
} from "../src/index.js";

const enKeys = flattenKeys(rawCatalogs.en);

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? "").sort();
const valueAt = (tree: MessageTree, path: string): string => {
  let node: string | MessageTree = tree;
  for (const part of path.split(".")) node = (node as MessageTree)[part] ?? "";
  return node as string;
};

describe("catalog completeness", () => {
  it.each(COMPLETE_LOCALES)("%s has exactly the English keys", (locale) => {
    const keys = flattenKeys(rawCatalogs[locale]);
    expect(keys.filter((k) => !enKeys.includes(k))).toEqual([]);
    expect(enKeys.filter((k) => !keys.includes(k))).toEqual([]);
  });

  it("hindi only contains keys that exist in English (scaffold)", () => {
    expect(flattenKeys(rawCatalogs.hi).filter((k) => !enKeys.includes(k))).toEqual([]);
  });

  it.each(["ta", "ar", "hi"] as const)("%s keeps the same {placeholders} as English", (locale) => {
    for (const key of flattenKeys(rawCatalogs[locale])) {
      expect(placeholders(valueAt(rawCatalogs[locale], key)), `${locale}:${key}`).toEqual(
        placeholders(valueAt(rawCatalogs.en, key)),
      );
    }
  });

  it("never leaves an empty string", () => {
    for (const locale of ["en", "ta", "ar", "hi"] as const) {
      for (const key of flattenKeys(rawCatalogs[locale]))
        expect(valueAt(rawCatalogs[locale], key).trim().length, `${locale}:${key}`).toBeGreaterThan(0);
    }
  });

  it("uses the script of the language (Tamil and Arabic strings are not left in English)", () => {
    const ta = rawCatalogs.ta;
    const ar = rawCatalogs.ar;
    const untranslated = (tree: MessageTree, script: RegExp): string[] =>
      flattenKeys(tree).filter((k) => {
        const v = valueAt(tree, k);
        return !k.startsWith("languages.") && !k.endsWith("appName") && !script.test(v);
      });
    expect(untranslated(ta, /[஀-௿]/)).toEqual([]);
    expect(untranslated(ar, /[؀-ۿ]/)).toEqual([]);
  });
});

describe("loading and fallback", () => {
  it("falls back to English per key for the scaffolded hindi catalog", () => {
    const hi = loadMessages("hi");
    expect(hi.common.signIn).toBe("साइन इन करें");
    expect(hi.dashboard.title).toBe("Dashboard"); // not translated yet: English shows, never a raw key
  });
  it("returns the full catalog for the complete locales", () => {
    expect(flattenKeys(loadMessages("ta") as unknown as MessageTree)).toEqual(enKeys);
    expect(loadMessages("ar").common.signOut).toBe("تسجيل الخروج");
  });
});

describe("locale helpers", () => {
  it("marks Arabic as right-to-left and the rest left-to-right", () => {
    expect(directionOf("ar")).toBe("rtl");
    for (const l of ["en", "ta", "hi"] as const) expect(directionOf(l)).toBe("ltr");
  });
  it("resolves tags and falls back safely", () => {
    expect(resolveLocale("ta-IN,en;q=0.8")).toBe("ta");
    expect(resolveLocale("AR_AE")).toBe("ar");
    expect(resolveLocale("fr")).toBe("en");
    expect(resolveLocale(undefined, "ta")).toBe("ta");
    expect(isLocale("hi")).toBe(true);
    expect(isLocale("xx")).toBe(false);
  });
});
