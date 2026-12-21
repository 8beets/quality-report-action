import { attrs, number, label, list, xmlBody, delta, } from "./metrics.js";
function complexity(raw, limit) {
    const data = JSON.parse(raw);
    const warnings = [];
    if (Array.isArray(data)) {
        for (const file of data) {
            if (!Array.isArray(file.functions))
                throw Error("Expected cycom functions");
            for (const fn of file.functions) {
                const value = number(fn.complexity);
                if (value > limit)
                    warnings.push({
                        id: JSON.stringify([file.path, fn.name]),
                        text: label(file.path) + " / " + label(fn.name) + " (" + value + ")",
                    });
            }
        }
    }
    else {
        if (!Array.isArray(data.diagnostics))
            throw Error("Expected Oxlint diagnostics");
        for (const d of data.diagnostics) {
            if (!/\bcomplexity\b/i.test(d.code))
                continue;
            const match = String(d.message).match(/complexity(?: of| is|:)?\s*([0-9]+)/i);
            const name = String(d.message)
                .split(/\bcomplexity\b/i)[0]
                .trim();
            if (!match || Number(match[1]) > limit)
                warnings.push({
                    id: JSON.stringify([d.filename, name]),
                    text: label(d.filename) + " — " + label(d.message),
                });
        }
    }
    return warnings;
}
// A previous occurrence can account for only one current warning, regardless of line moves.
function introduced(current, base) {
    const counts = new Map();
    for (const { id } of base)
        counts.set(id, (counts.get(id) ?? 0) + 1);
    return current.filter(({ id }) => {
        const remaining = counts.get(id) ?? 0;
        if (!remaining)
            return true;
        counts.set(id, remaining - 1);
        return false;
    });
}
function finding(c, key, metric, value) {
    const max = c.limit("max-" + key) ?? 0;
    return {
        metric,
        value: String(value),
        failed: value > max,
        limit: "≤ " + max,
    };
}
function complexities(c) {
    const limit = c.limit("complexity-threshold") ?? 15;
    const current = complexity(c.load("complexity"), limit);
    const compare = !!c.options["base-complexity"];
    const base = compare ? complexity(c.load("base-complexity"), limit) : [];
    const warnings = compare ? introduced(current, base) : current;
    const check = finding(c, "complexity", (compare ? "New complexity over " : "Complexity over ") + limit, warnings.length);
    check.details = warnings.map((w) => w.text);
    if (!compare)
        return [check];
    return [
        {
            metric: "Total complexity over " + limit,
            value: String(current.length),
            base: String(base.length),
            delta: delta(current.length, base.length),
        },
        check,
    ];
}
function junit(raw) {
    const root = /<testsuites\b/.test(raw) ? "testsuites" : "testsuite";
    const xml = xmlBody(raw, root);
    const suites = xml.match(/<testsuite\s[^>]*>/g) ?? [];
    if (!suites.length)
        throw Error("Missing JUnit test suites");
    return suites.reduce((sum, tag) => {
        const a = attrs(tag);
        return sum + number(a.failures) + number(a.errors ?? 0);
    }, 0);
}
function detekt(raw) {
    if (raw.trimStart().startsWith("<"))
        return (xmlBody(raw, "checkstyle").match(/<error\b/g) ?? []).length;
    const runs = JSON.parse(raw).runs;
    if (!Array.isArray(runs))
        throw Error("Expected Detekt SARIF runs");
    let count = 0;
    for (const run of runs)
        count += list(run.results).length;
    return count;
}
function playwright(c) {
    const d = c.json("playwright"), s = d.stats;
    const failed = number(s.unexpected), errors = list(d.errors ?? []).length, flaky = number(s.flaky);
    const max = c.limit("max-flaky");
    return {
        metric: "Playwright",
        value: number(s.expected) +
            " passed, " +
            failed +
            " failed, " +
            flaky +
            " flaky, " +
            number(s.skipped) +
            " skipped, " +
            errors +
            " errors",
        failed: failed + errors > 0 || (max !== undefined && flaky > max),
        limit: max === undefined ? undefined : "≤ " + max + " flaky",
    };
}
export function findings(c) {
    const checks = [];
    const o = c.options;
    if (o.architecture) {
        const d = c.json("architecture");
        checks.push(finding(c, "architecture", "Architecture violations", list(d.summary?.violations ?? d.violations).length));
    }
    if (o.knip) {
        const d = c.json("knip");
        checks.push(finding(c, "knip", "Knip files and issue groups", list(d.files).length + list(d.issues).length));
    }
    if (o.playwright)
        checks.push(playwright(c));
    if (o.detekt || o["base-detekt"]) {
        const count = detekt(c.load("detekt"));
        const check = finding(c, "detekt", "Detekt findings", count);
        if (o["base-detekt"]) {
            const old = detekt(c.load("base-detekt"));
            check.base = String(old);
            check.delta = delta(count, old);
        }
        checks.push(check);
    }
    if (o.konsist)
        checks.push(finding(c, "konsist", "Konsist failures", junit(c.load("konsist"))));
    if (o.complexity || o["base-complexity"])
        checks.push(...complexities(c));
    return checks;
}
