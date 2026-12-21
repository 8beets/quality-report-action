import { relative, isAbsolute } from "node:path";
import { attrs, label, number, xmlBody } from "./metrics.js";
export function pathOf(file) {
    const path = isAbsolute(file)
        ? relative(process.env.GITHUB_WORKSPACE ?? process.cwd(), file)
        : file;
    return path.replaceAll("\\", "/").replace(/^\.\//, "");
}
// Walk actual added records, including diffs with context. Never expand a hunk's declared length.
function hunkStart(header) {
    const start = Number(/^@@ -[\d,]+ \+(\d+)/.exec(header)?.[1]);
    if (!Number.isSafeInteger(start))
        throw Error("Invalid diff hunk");
    return start;
}
function changes(diff) {
    const files = new Map();
    let lines;
    let next = 0;
    for (const line of diff.split(/\r?\n/)) {
        if (line.startsWith("diff --git ")) {
            lines = undefined;
            next = 0;
        }
        else if (!next && line === "+++ /dev/null")
            lines = new Set();
        else if (!next && line.startsWith("+++ b/")) {
            const path = line.slice(6).replace(/\t$/, "");
            lines = files.get(path) ?? new Set();
            files.set(path, lines);
        }
        else if (line.startsWith("@@ ")) {
            if (!lines)
                throw Error("Expected an unquoted git diff with b/ paths");
            next = hunkStart(line);
        }
        else if (next && line.startsWith("+"))
            lines.add(next++);
        else if (next && line.startsWith(" "))
            next++;
    }
    return files;
}
function record(lines, n, hits) {
    const line = number(n);
    lines.set(line, number(hits) > 0 || !!lines.get(line));
}
function istanbul(raw) {
    const files = new Map();
    for (const [name, file] of Object.entries(JSON.parse(raw))) {
        if (!file?.statementMap || !file.s)
            throw Error("Provide Istanbul coverage-final.json as line-coverage");
        const lines = new Map();
        for (const [id, statement] of Object.entries(file.statementMap))
            record(lines, statement.start.line, file.s[id]);
        files.set(pathOf(name), lines);
    }
    return files;
}
function lcov(raw) {
    const files = new Map();
    for (const section of raw.split(/^SF:/m).slice(1)) {
        const name = pathOf(section.split(/\r?\n/, 1)[0]);
        const lines = files.get(name) ?? new Map();
        for (const [, n, hits] of section.matchAll(/^DA:(\d+),(\d+)/gm))
            record(lines, n, hits);
        files.set(name, lines);
    }
    return files;
}
function kover(raw, root) {
    const files = new Map();
    for (const [, pkg, body] of xmlBody(raw, "report").matchAll(/<package\s([^>]*)>([\s\S]*?)<\/package>/g)) {
        for (const [, file, content] of body.matchAll(/<sourcefile\s([^>]*)>([\s\S]*?)<\/sourcefile>/g)) {
            const name = [root, attrs(pkg).name, attrs(file).name]
                .filter(Boolean)
                .join("/");
            const lines = new Map();
            for (const [tag] of content.matchAll(/<line\s[^>]*>/g)) {
                const { nr, ci } = attrs(tag);
                record(lines, nr, ci);
            }
            files.set(pathOf(name), lines);
        }
    }
    return files;
}
function lineHits(c) {
    const raw = c.load(c.options["line-coverage"] ? "line-coverage" : "coverage");
    if (/^SF:/m.test(raw))
        return lcov(raw);
    if (raw.trimStart().startsWith("<"))
        return kover(raw, String(c.options["source-root"] ?? "").replace(/\/$/, ""));
    return istanbul(raw);
}
export function patch(c) {
    const diff = changes(c.load("diff"));
    const files = lineHits(c);
    if (![...files.values()].some((lines) => lines.size))
        throw Error("Expected line-level coverage");
    const prefix = String(c.options["coverage-path"] ?? "").replace(/\/$/, "");
    const missed = [];
    let total = 0;
    for (const [file, lines] of files) {
        if (prefix && !file.startsWith(prefix + "/"))
            continue;
        const added = diff.get(file);
        if (!added)
            continue;
        for (const [line, hit] of lines) {
            if (!added.has(line))
                continue;
            total++;
            if (!hit)
                missed.push(label(file) + ":" + line);
        }
    }
    return { total, covered: total - missed.length, missed };
}
