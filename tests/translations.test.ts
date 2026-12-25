import { describe, expect, it } from "vitest";
import en from "../client/locales/en.json";
import zhCN from "../client/locales/zh-CN.json";

function flattenStrings(
  obj: Record<string, unknown>,
  prefix = "",
): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      result.set(fullKey, value);
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [nestedKey, nestedVal] of flattenStrings(
        value as Record<string, unknown>,
        fullKey,
      )) {
        result.set(nestedKey, nestedVal);
      }
    }
  }
  return result;
}

function extractPlaceholders(text: string): string[] {
  return Array.from(text.matchAll(/\{\{\s*([^},\s]+)(?:,[^}]*)?\s*\}\}/gu))
    .map((m) => m[1]!)
    .sort();
}

describe("translations parity", () => {
  it("keeps identical keys and placeholders between en.json and zh-CN.json", () => {
    const enFlat = flattenStrings(en as unknown as Record<string, unknown>);
    const zhFlat = flattenStrings(zhCN as unknown as Record<string, unknown>);

    const enKeys = Array.from(enFlat.keys()).sort();
    const zhKeys = Array.from(zhFlat.keys()).sort();
    expect(zhKeys).toEqual(enKeys);

    for (const key of enKeys) {
      expect(extractPlaceholders(zhFlat.get(key)!), `placeholders mismatch at ${key}`).toEqual(
        extractPlaceholders(enFlat.get(key)!),
      );
      expect(zhFlat.get(key)!.trim().length, `empty zh-CN string at ${key}`).toBeGreaterThan(0);
    }
  });
});
