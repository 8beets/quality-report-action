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
                        text: label(file.path) +
                            (Number.isSafeInteger(fn.start_line) ? ":" + fn.start_line : "") +
                            " / " +
                            label(fn.name) +
                            " (" +
                            value +
                            ")",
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
            details: c.options.advisory
                ? current.filter((w) => !warnings.includes(w)).map((w) => w.text)
                : undefined,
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
function detekt(raw, rules) {
    if (raw.trimStart().startsWith("<"))
        return (xmlBody(raw, "checkstyle").match(/<error\b/g) ?? []).length;
    const runs = JSON.parse(raw).runs;
    if (!Array.isArray(runs))
        throw Error("Expected Detekt SARIF runs");
    let count = 0;
    for (const run of runs)
        for (const result of list(run.results ?? [])) {
            count++;
            const rule = label(result.ruleId);
            rules?.set(rule, (rules.get(rule) ?? 0) + 1);
        }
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
function violation(item) {
    if (typeof item === "string")
        return label(item);
    const { from, to, rule, cycle } = (item ?? {});
    if (!from || !rule?.name)
        return label(JSON.stringify(item));
    // A cycle lists the modules after the first and ends with it. A rule on a single module repeats it.
    const next = Array.isArray(cycle)
        ? cycle.map((step) => (typeof step === "string" ? step : step.name))
        : to && to !== from
            ? [to]
            : [];
    return label(rule.name) + " · " + [from, ...next].map(label).join(" → ");
}
function architecture(c) {
    const d = c.json("architecture");
    const items = list(d.summary?.violations ?? d.violations);
    const check = finding(c, "architecture", "Architecture violations", items.length);
    check.details = items.map(violation);
    if (Number.isSafeInteger(d.count))
        check.value += " across " + d.count + " files";
    else if (Number.isSafeInteger(d.summary?.totalCruised))
        check.value += " across " + d.summary.totalCruised + " modules";
    return check;
}
export function findings(c) {
    const checks = [];
    const o = c.options;
    if (o.architecture)
        checks.push(architecture(c));
    if (o.knip)
        checks.push(knip(c));
    if (o.playwright)
        checks.push(playwright(c));
    if (o.detekt || o["base-detekt"]) {
        const rules = new Map();
        const count = detekt(c.load("detekt"), rules);
        const check = finding(c, "detekt", "Detekt findings", count);
        check.details = [...rules]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([rule, n]) => rule + " × " + n);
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
function knip(c) {
    const data = c.json("knip");
    const issues = list(data.issues);
    const details = list(data.files ?? []).map(label);
    for (const issue of issues) {
        const { file, ...groups } = issue;
        for (const [kind, items] of Object.entries(groups)) {
            if (Array.isArray(items))
                for (const item of items)
                    details.push(label(kind) +
                        " · " +
                        label(file) +
                        " " +
                        (item?.name ? label(item.name) : ""));
        }
    }
    if (!c.options.advisory)
        return finding(c, "knip", "Knip files and issue groups", list(data.files ?? []).length + issues.length);
    return {
        ...finding(c, "knip", "Knip unused items", details.length),
        details,
    };
}
