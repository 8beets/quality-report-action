import { appendFileSync, readFileSync, realpathSync, statSync } from "node:fs";
import { resolve, relative, isAbsolute, sep } from "node:path";
import { report, label } from "./report.js";
import { publish } from "./publish.js";
const env = process.env;
const input = (key) => env["INPUT_" + key.toUpperCase()]?.trim() ?? "";
function flag(key) {
    const value = input(key);
    if (value && value !== "true" && value !== "false")
        throw Error("Expected true or false for " + key);
    return value === "true";
}
function read(path) {
    const root = realpathSync(env.GITHUB_WORKSPACE ?? process.cwd());
    const file = realpathSync(resolve(root, path));
    const rel = relative(root, file);
    if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel))
        throw Error("Report must be inside workspace");
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024)
        throw Error("Expected a regular report file up to 32 MiB");
    return readFileSync(file, "utf8");
}
function output(key, value) {
    if (env.GITHUB_OUTPUT)
        appendFileSync(env.GITHUB_OUTPUT, key + "=" + value.replace(/[\r\n]/g, "") + "\n");
}
function render(markdown, values) {
    const text = markdown.replace(/\{\{([a-zA-Z0-9_-]+)\}\}/g, (token, key) => Object.hasOwn(values, key) ? String(values[key]) : token);
    if (Buffer.byteLength(text) > 60000)
        throw Error("Report exceeds 60 KB");
    return text;
}
function evaluate() {
    const thresholds = [
        "regression-metrics",
        "min-added-lines",
        "regression-tolerance",
        "min-health",
        "max-bundle-bytes",
        "max-bundle-growth",
        "max-flaky",
        "max-architecture",
        "max-knip",
        "max-complexity",
        "max-detekt",
        "max-konsist",
        "detail-limit",
        "min-lines",
        "min-functions",
        "min-branches",
        "min-statements",
        "complexity-threshold",
    ];
    const paths = [
        "coverage-path",
        "diff",
        "line-coverage",
        "source-root",
        "base-complexity",
        "base-detekt",
        "coverage",
        "base-coverage",
        "complexity",
        "health",
        "base-health",
        "bundle",
        "base-bundle",
        "knip",
        "architecture",
        "playwright",
        "detekt",
        "konsist",
    ];
    const options = (keys) => Object.fromEntries(keys.filter(input).map((k) => [k, input(k)]));
    const files = options(paths);
    const groups = input("components")
        ? JSON.parse(input("components"))
        : [files];
    if (input("components") && Object.keys(files).length)
        throw Error("Use components or individual report paths");
    const markdown = input("markdown");
    if (markdown &&
        (input("components") ||
            Object.keys(files).length ||
            Object.keys(options(thresholds)).some((k) => k !== "complexity-threshold") ||
            flag("fail-on-regression")))
        throw Error("Markdown mode cannot evaluate report inputs");
    return markdown
        ? {
            body: render(markdown, JSON.parse(input("values") || "{}")),
            violations: 0,
        }
        : report(groups.map((g) => ({
            ...options(thresholds),
            ...g,
            advisory: Number(flag("advisory-findings")),
        })), read, flag("fail-on-regression"));
}
async function run() {
    const title = label(input("title") || "Code Quality");
    if (title === "." || title === "..")
        throw Error("Invalid title");
    const { body, violations } = evaluate();
    if (env.GITHUB_OUTPUT) {
        const delimiter = crypto.randomUUID();
        appendFileSync(env.GITHUB_OUTPUT, "report<<" + delimiter + "\n" + body + "\n" + delimiter + "\n");
    }
    output("passed", String(!violations));
    output("violations", String(violations));
    const summary = (text) => env.GITHUB_STEP_SUMMARY
        ? appendFileSync(env.GITHUB_STEP_SUMMARY, text + "\n")
        : console.log(text);
    summary("## " + title + "\n\n" + body);
    const artifact = flag("artifact"), comment = flag("comment");
    if ((artifact || comment) && env.GITHUB_EVENT_NAME === "pull_request") {
        const pr = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")).pull_request;
        const url = await publish(pr, title, body, artifact, comment, input("token"));
        if (url) {
            output("artifact-url", url);
            summary("[View report](" + url + ")");
        }
    }
    if (flag("blocking") && violations)
        process.exitCode = 1;
}
try {
    await run();
}
catch (e) {
    const message = e instanceof SyntaxError
        ? "Malformed JSON report or input"
        : e instanceof Error
            ? e.message
            : "Unable to generate report";
    console.error("Quality report failed: " + message.replace(/[\r\n]/g, " ").slice(0, 200));
    process.exitCode = 1;
}
