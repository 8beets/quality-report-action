import { attrs, metrics, number, xmlBody, delta, } from "./metrics.js";
import { patch, pathOf } from "./patch.js";
function ratio(covered, total) {
    if (!Number.isSafeInteger(covered) ||
        !Number.isSafeInteger(total) ||
        covered > total)
        throw Error("Invalid coverage counters");
    return {
        covered,
        total,
        pct: total ? Math.floor((covered * 10000) / total) / 100 : 100,
    };
}
function decreased(now, old, tolerance) {
    if (tolerance)
        return ((old.total ? old.covered / old.total : 1) * 100 -
            (now.total ? now.covered / now.total : 1) * 100 >
            tolerance + 1e-10);
    if (!now.total || !old.total)
        return now.pct < old.pct;
    return (BigInt(now.covered) * BigInt(old.total) <
        BigInt(old.covered) * BigInt(now.total));
}
function aggregate(raw, prefix) {
    const totals = {};
    const files = JSON.parse(raw);
    for (const [path, file] of Object.entries(files)) {
        if (!pathOf(path).startsWith(prefix + "/"))
            continue;
        for (const metric of metrics) {
            const m = file[metric];
            if (!m)
                continue;
            const counts = ratio(number(m.covered), number(m.total));
            const sum = (totals[metric] ??= { covered: 0, total: 0 });
            sum.covered += counts.covered;
            sum.total += counts.total;
        }
    }
    return totals;
}
function coverage(raw, prefix) {
    const result = {};
    if (/^SF:/m.test(raw)) {
        const totals = new Map();
        for (const [, key, value] of raw.matchAll(/^(LF|LH|FNF|FNH|BRF|BRH):(\d+)\r?$/gm))
            totals.set(key, (totals.get(key) ?? 0) + number(value));
        for (const [metric, found, hit] of [
            ["lines", "LF", "LH"],
            ["functions", "FNF", "FNH"],
            ["branches", "BRF", "BRH"],
        ]) {
            if (totals.has(found))
                result[metric] = ratio(number(totals.get(hit)), number(totals.get(found)));
        }
    }
    else if (raw.trimStart().startsWith("<")) {
        const xml = xmlBody(raw, "report");
        const tail = xml.slice(Math.max(xml.lastIndexOf("</package>"), xml.lastIndexOf("</group>"), xml.lastIndexOf("</class>"), 0));
        for (const [tag] of tail.matchAll(/<counter\s[^>]*>/g)) {
            const { type, covered, missed } = attrs(tag);
            const key = new Map([
                ["LINE", "lines"],
                ["METHOD", "functions"],
                ["INSTRUCTION", "instructions"],
                ["BRANCH", "branches"],
            ]).get(type);
            if (key)
                result[key] = ratio(number(covered), number(covered) + number(missed));
        }
    }
    else {
        const data = prefix ? aggregate(raw, prefix) : JSON.parse(raw).total;
        for (const key of metrics) {
            const m = data?.[key];
            if (m)
                result[key] = ratio(number(m.covered), number(m.total));
        }
    }
    if (!Object.keys(result).length)
        throw Error("Missing coverage totals");
    return result;
}
function selectedMetrics(value) {
    if (value === undefined)
        return metrics;
    const keys = String(value)
        .split(",")
        .map((key) => key.trim());
    if (keys.some((key) => !metrics.includes(key)))
        throw Error("Unknown regression metric");
    return keys;
}
function readCoverage(c, key) {
    if (!c.options[key])
        return {};
    const raw = c.load(key);
    const prefix = String(c.options["coverage-path"] ?? "").replace(/\/$/, "");
    if (prefix && !raw.trimStart().startsWith("{"))
        throw Error("coverage-path requires Istanbul summaries");
    return coverage(raw, prefix);
}
export function coverageChecks(c, regression) {
    const o = c.options;
    const current = readCoverage(c, "coverage");
    const keys = selectedMetrics(o["regression-metrics"]);
    const base = readCoverage(c, "base-coverage");
    const tolerance = c.limit("regression-tolerance", 100) ?? 0;
    const checks = [];
    for (const metric of [...metrics, "instructions"]) {
        const v = current[metric], b = base[metric], min = c.limit("min-" + metric, 100);
        if (!v && !b && min === undefined)
            continue;
        if (!v || (o["base-coverage"] && !b))
            throw Error("Incomplete coverage for " + metric);
        checks.push(metricCheck(metric, v, b, min, regression && keys.includes(metric), tolerance));
    }
    if (o.diff || o["line-coverage"] || o["min-added-lines"] !== undefined)
        checks.push(added(c));
    return checks;
}
function added(c) {
    const min = c.limit("min-added-lines", 100);
    const { total, covered, missed } = patch(c);
    const value = total
        ? ratio(covered, total).pct + "% (" + covered + "/" + total + ")"
        : "N/A";
    return {
        metric: "Added lines",
        value,
        failed: covered * 100 < total * (min ?? 0),
        limit: min === undefined ? undefined : min + "%",
        details: missed,
    };
}
function metricCheck(metric, v, b, min, regression, tolerance) {
    return {
        metric,
        value: v.pct + "% (" + v.covered + "/" + v.total + ")",
        failed: v.covered * 100 < v.total * (min ?? 0) ||
            Boolean(regression && b && decreased(v, b, tolerance)),
        base: b && b.pct + "%",
        delta: b && delta(v.pct, b.pct, " pp"),
        limit: min === undefined ? undefined : min + "%",
    };
}
