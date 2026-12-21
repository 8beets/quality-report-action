export type Options = Record<string, string | number>;
type Read = (path: string) => string;
export const metrics = ["lines", "functions", "branches", "statements"];
export function label(value: unknown) {
  return (
    String(value)
      .replace(/[^\p{L}\p{N} ./_-]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120) || "Unnamed"
  );
}
export function number(v: unknown, max = Number.MAX_SAFE_INTEGER) {
  if (typeof v === "string" && /^\d+(?:\.\d+)?$/.test(v)) v = Number(v);
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max)
    throw Error("Invalid numeric value in input or report");
  return v;
}
export function list(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw Error("Expected an array in report");
  return v;
}
export const signed = (n: number) => (n > 0 ? "+" : "") + n;
export function attrs(tag: string) {
  return Object.fromEntries(
    [...tag.matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g)].map((m) => [
      m[1],
      m[2],
    ]),
  );
}
export function xmlBody(xml: string, root: string) {
  const clean = xml.replace(/<!--[\s\S]*?-->/g, "").trim();
  if (
    !new RegExp("<" + root + "(?:\\s[^>]*)?>[\\s\\S]*</" + root + ">$").test(
      clean,
    )
  )
    throw Error("Expected " + root + " XML");
  return clean;
}

export type Check = {
  metric: string;
  value: string;
  failed?: boolean;
  base?: string;
  delta?: string;
  limit?: string;
  details?: string[];
};
export class Component {
  constructor(
    readonly options: Options,
    private read: Read,
  ) {
    for (const [key, report] of Object.entries({
      "min-health": "health",
      "max-bundle-bytes": "bundle",
      "max-bundle-growth": "bundle",
      "max-flaky": "playwright",
      "max-complexity": "complexity",
      "max-architecture": "architecture",
      "max-knip": "knip",
      "max-detekt": "detekt",
      "max-konsist": "konsist",
    })) {
      if (options[key] !== undefined && !options[report])
        throw Error("Missing report for " + key);
    }
  }
  load(key: string) {
    const path = this.options[key];
    if (typeof path !== "string" || !path)
      throw Error("Missing report for " + key);
    return this.read(path);
  }
  json(key: string) {
    return JSON.parse(this.load(key));
  }
  limit(key: string, max?: number) {
    const v = this.options[key];
    if (v === undefined) return undefined;
    const value = number(v, max);
    if (
      (key.startsWith("max-") || key === "detail-limit") &&
      !Number.isSafeInteger(value)
    )
      throw Error("Expected an integer for " + key);
    return value;
  }
}
export function delta(value: number, base: number, unit = "") {
  return signed(Math.round((value - base) * 100) / 100) + unit;
}
