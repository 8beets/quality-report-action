import { Component, number, label, delta, } from "./metrics.js";
import { coverageChecks } from "./coverage.js";
import { findings } from "./findings.js";
export { label } from "./metrics.js";
function measurements(c) {
    const checks = [];
    for (const [key, field, unit, threshold] of [
        ["health", "score", "", "min-health"],
        ["bundle", "bytes", " B", "max-bundle-bytes"],
    ]) {
        const floor = key === "health";
        const base = "base-" + key;
        if (!c.options[key] && !c.options[base])
            continue;
        const measure = (path) => {
            const raw = number(c.json(path)[field]);
            return floor ? Math.round(raw * 10) / 10 : raw;
        };
        const value = measure(key);
        const old = c.options[base] ? measure(base) : undefined;
        const limit = c.limit(threshold);
        checks.push({
            metric: key,
            value: value + unit,
            failed: limit !== undefined && (floor ? value < limit : value > limit),
            base: old === undefined ? undefined : old + unit,
            delta: old === undefined ? undefined : delta(value, old, unit),
            limit: limit === undefined ? undefined : (floor ? "≥ " : "≤ ") + limit + unit,
        });
        if (!floor && c.options["max-bundle-growth"] !== undefined)
            checks.push(bundleGrowth(c, value, old));
    }
    return checks;
}
function bundleGrowth(c, value, old) {
    if (old === undefined)
        throw Error("Missing baseline for bundle growth");
    const max = c.limit("max-bundle-growth");
    const growth = value - old;
    return {
        metric: "Bundle growth",
        value: growth + " B",
        failed: growth > max,
        limit: "≤ " + max + " B",
    };
}
function row(check) {
    const { metric, value, failed, base = "—", delta = "—", limit = "—" } = check;
    return ("| " +
        [(failed ? "❌ " : "") + metric, value, base, delta, limit].join(" | ") +
        " |");
}
function component(c, regression) {
    const checks = [
        ...coverageChecks(c, regression),
        ...measurements(c),
        ...findings(c).map((check) => c.options.advisory
            ? {
                ...check,
                metric: (check.failed ? "⚠️ " : "") + check.metric + " (advisory)",
                failed: false,
            }
            : check),
    ];
    if (Array.isArray(c.options.unavailable))
        for (const key of c.options.unavailable)
            checks.push({ metric: label(key), value: "Unavailable" });
    if (!checks.length)
        throw Error("No reports configured");
    const rows = [
        "### " + label(c.options.name ?? "Project"),
        "",
        "| Metric | Current | Base | Change | Limit |",
        "| --- | ---: | ---: | ---: | ---: |",
        ...checks.map(row),
    ];
    const max = c.limit("detail-limit", 100) ?? 30;
    for (const check of checks) {
        const details = check.details;
        if (!details?.length || !max)
            continue;
        rows.push("", "**" + check.metric + "**", "", ...details.slice(0, max).map((d) => "- " + d));
        if (details.length > max)
            rows.push("- " + (details.length - max) + " more");
    }
    return { rows, violations: checks.filter((x) => x.failed).length };
}
export const headline = (violations) => violations ? "❌ Failed checks · " + violations : "✅ All checks passed";
export function report(groups, read, regression = false) {
    if (!Array.isArray(groups) || !groups.length || groups.length > 40)
        throw Error("Expected 1 to 40 report components");
    let violations = 0;
    const rows = [];
    for (const options of groups) {
        const result = component(new Component(options, read), regression);
        violations += result.violations;
        rows.push(...result.rows, "");
    }
    const body = [
        headline(violations),
        "",
        ...rows,
    ].join("\n");
    if (Buffer.byteLength(body) > 60000)
        throw Error("Report exceeds 60 KB. Split into smaller reports");
    return { body, violations };
}
