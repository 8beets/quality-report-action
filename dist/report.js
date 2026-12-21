const metrics = ["lines", "functions", "branches", "statements"];
export function label(value) {
    return (String(value)
        .replace(/[^\p{L}\p{N} ./_-]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120) || "Unnamed");
}
function number(v, max = Number.MAX_SAFE_INTEGER) {
    if (typeof v === "string" && /^\d+(?:\.\d+)?$/.test(v))
        v = Number(v);
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max)
        throw Error("Invalid numeric value in input or report");
    return v;
}
function list(v) {
    if (!Array.isArray(v))
        throw Error("Expected an array in report");
    return v;
}
const signed = (n) => (n > 0 ? "+" : "") + n;
function attrs(tag) {
    return Object.fromEntries([...tag.matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g)].map((m) => [
        m[1],
        m[2],
    ]));
}
function xmlBody(xml, root) {
    const clean = xml.replace(/<!--[\s\S]*?-->/g, "").trim();
    if (!new RegExp("<" + root + "(?:\\s[^>]*)?>[\\s\\S]*</" + root + ">$").test(clean))
        throw Error("Expected " + root + " XML");
    return clean;
}
function coverage(raw) {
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
                result[metric] = percent(number(totals.get(hit)), number(totals.get(found)));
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
                ["BRANCH", "branches"],
            ]).get(type);
            if (key)
                result[key] = percent(number(covered), number(covered) + number(missed));
        }
    }
    else {
        const data = JSON.parse(raw).total;
        for (const key of metrics) {
            const m = data?.[key];
            if (m)
                result[key] = percent(number(m.covered), number(m.total));
        }
    }
    if (!Object.keys(result).length)
        throw Error("Missing coverage totals");
    return result;
}
function percent(covered, total) {
    if (covered > total)
        throw Error("Coverage exceeds total");
    return total ? Math.floor((covered * 10000) / total) / 100 : 100;
}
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
                    warnings.push(label(file.path) + " / " + label(fn.name) + " (" + value + ")");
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
            if (!match || Number(match[1]) > limit)
                warnings.push(label(d.filename) + " — " + label(d.message));
        }
    }
    return warnings;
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
export function report(groups, read, regression = false) {
    if (!Array.isArray(groups) || !groups.length || groups.length > 40)
        throw Error("Expected 1 to 40 report components");
    let violations = 0;
    const rows = [];
    for (const o of groups) {
        const load = (key) => {
            if (typeof o[key] !== "string" || !o[key])
                throw Error("Missing report for " + key);
            return read(o[key]);
        };
        const json = (key) => JSON.parse(load(key));
        const start = rows.length;
        rows.push("### " + label(o.name ?? "Project"), "", "| Metric | Current | Base | Change | Minimum |", "| --- | ---: | ---: | ---: | ---: |");
        function row(metric, value, failed = false, base = "—", delta = "—", min = "—") {
            if (failed)
                violations++;
            rows.push("| " +
                (failed ? "❌ " : "") +
                metric +
                " | " +
                value +
                " | " +
                base +
                " | " +
                delta +
                " | " +
                min +
                " |");
        }
        const current = o.coverage ? coverage(load("coverage")) : {};
        const base = o["base-coverage"] ? coverage(load("base-coverage")) : {};
        for (const key of metrics) {
            const v = current[key], b = base[key], input = o["min-" + key];
            if (v === undefined && b === undefined && input === undefined)
                continue;
            if (v === undefined || (o["base-coverage"] && b === undefined))
                throw Error("Incomplete coverage for " + key);
            const min = input === undefined ? undefined : number(input, 100);
            row(key, v + "%", v < (min ?? 0) || (regression && b !== undefined && v < b), b === undefined ? "—" : b + "%", b === undefined ? "—" : signed(Math.round((v - b) * 100) / 100) + " pp", min === undefined ? "—" : min + "%");
        }
        for (const [key, field, unit] of [
            ["health", "score", ""],
            ["bundle", "bytes", " B"],
        ]) {
            if (!o[key] && !o["base-" + key])
                continue;
            const value = number(json(key)[field]);
            const old = o["base-" + key]
                ? number(json("base-" + key)[field])
                : undefined;
            row(key, value + unit, false, old === undefined ? "—" : old + unit, old === undefined
                ? "—"
                : signed(Math.round((value - old) * 100) / 100) + unit);
        }
        function findings(metric, count) {
            row(metric, String(count), count > 0);
        }
        if (o.architecture) {
            const d = json("architecture");
            findings("Architecture violations", list(d.summary?.violations ?? d.violations).length);
        }
        if (o.knip) {
            const d = json("knip");
            findings("Knip files and issue groups", list(d.files).length + list(d.issues).length);
        }
        if (o.playwright) {
            const s = json("playwright").stats;
            const failed = number(s.unexpected);
            const errors = list(json("playwright").errors ?? []).length;
            row("Playwright", number(s.expected) +
                " passed, " +
                failed +
                " failed, " +
                number(s.flaky) +
                " flaky, " +
                number(s.skipped) +
                " skipped, " +
                errors +
                " errors", failed + errors > 0);
        }
        if (o.detekt)
            findings("Detekt findings", (xmlBody(load("detekt"), "checkstyle").match(/<error\b/g) ?? []).length);
        if (o.konsist)
            findings("Konsist failures", junit(load("konsist")));
        if (o.complexity) {
            const limit = number(o["complexity-threshold"] ?? 15);
            const warnings = complexity(load("complexity"), limit);
            findings("Complexity over " + limit, warnings.length);
            if (warnings.length)
                rows.push("", ...warnings.slice(0, 30).map((s) => "- " + s));
        }
        if (rows.length === start + 4)
            throw Error("No reports configured");
        rows.push("");
    }
    const body = [
        violations
            ? "❌ " + violations + " failing checks"
            : "✅ All checks passed",
        "",
        ...rows,
    ].join("\n");
    if (Buffer.byteLength(body) > 60000)
        throw Error("Report exceeds 60 KB. Split into smaller reports");
    return { body, violations };
}
