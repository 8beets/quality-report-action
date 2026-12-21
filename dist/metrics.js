export const metrics = ["lines", "functions", "branches", "statements"];
export function label(value) {
    return (String(value)
        .replace(/[^\p{L}\p{N} ./_-]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120) || "Unnamed");
}
export function number(v, max = Number.MAX_SAFE_INTEGER) {
    if (typeof v === "string" && /^\d+(?:\.\d+)?$/.test(v))
        v = Number(v);
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max)
        throw Error("Invalid numeric value in input or report");
    return v;
}
export function list(v) {
    if (!Array.isArray(v))
        throw Error("Expected an array in report");
    return v;
}
export const signed = (n) => (n > 0 ? "+" : "") + n;
export function attrs(tag) {
    return Object.fromEntries([...tag.matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g)].map((m) => [
        m[1],
        m[2],
    ]));
}
export function xmlBody(xml, root) {
    const clean = xml.replace(/<!--[\s\S]*?-->/g, "").trim();
    if (!new RegExp("<" + root + "(?:\\s[^>]*)?>[\\s\\S]*</" + root + ">$").test(clean))
        throw Error("Expected " + root + " XML");
    return clean;
}
export class Component {
    options;
    read;
    constructor(options, read) {
        this.options = options;
        this.read = read;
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
    load(key) {
        const path = this.options[key];
        if (typeof path !== "string" || !path)
            throw Error("Missing report for " + key);
        return this.read(path);
    }
    json(key) {
        return JSON.parse(this.load(key));
    }
    limit(key, max) {
        const v = this.options[key];
        if (v === undefined)
            return undefined;
        const value = number(v, max);
        if ((key.startsWith("max-") || key === "detail-limit") &&
            !Number.isSafeInteger(value))
            throw Error("Expected an integer for " + key);
        return value;
    }
}
export function delta(value, base, unit = "") {
    return signed(Math.round((value - base) * 100) / 100) + unit;
}
