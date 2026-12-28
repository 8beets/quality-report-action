import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { COMPONENTS, BASE_COMMAND: baseCommand, MIN_ADDED_LINES: minAddedLines, GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: output, RUNNER_TEMP: temp } = process.env;
const metrics = ["lines", "functions", "branches", "statements"];
const reports = ["architecture", "bundle", "knip", "playwright"];
const summary = "coverage/coverage-summary.json";
const baseline = join(temp, "vitest-baseline", "coverage-summary.json");
const pullRequest = event === "pull_request";

const components = JSON.parse(COMPONENTS);
const { default: config } = await import(pathToFileURL(resolve("vitest.config.ts")));
const thresholds = config.test?.coverage?.thresholds ?? {};

// Keep results inside the workspace for the read-only report step.
const dir = mkdtempSync(".vitest-");

function readable(path) {
  try {
    JSON.parse(readFileSync(path, "utf8"));
    return true;
  } catch {
    return false;
  }
}

/** Vitest writes absolute paths. Relative ones let checkouts in different directories be compared. */
function saveBaseline(checkout) {
  const files = Object.entries(JSON.parse(readFileSync(join(checkout, summary), "utf8")));
  const root = realpathSync(checkout);
  const relativeFiles = files.map(([file, stats]) => [file === "total" ? file : relative(root, file), stats]);
  mkdirSync(join(temp, "vitest-baseline"), { recursive: true });
  writeFileSync(baseline, JSON.stringify(Object.fromEntries(relativeFiles)));
}

function measureBase() {
  const checkout = join(mkdtempSync(join(temp, "vitest-base-")), "base");
  try {
    execFileSync("git", ["worktree", "add", "--detach", checkout, "HEAD^1"], { stdio: "inherit" });
    // Tests fail the command after writing the coverage, which is still worth comparing with.
    try {
      execFileSync("bash", ["-eo", "pipefail", "-c", baseCommand], { cwd: checkout, stdio: "inherit" });
    } catch {
      console.log("::warning::The base command failed");
    }
    saveBaseline(checkout);
  } catch (error) {
    console.log(`::warning::Base coverage unavailable: ${String(error.message).split("\n")[0]}`);
  } finally {
    // Self-hosted runners keep the repository between jobs.
    if (existsSync(checkout)) execFileSync("git", ["worktree", "remove", "--force", checkout]);
  }
}

if (baseCommand) {
  if (!pullRequest) saveBaseline(".");
  else if (!readable(baseline)) measureBase();
}

const shared = { coverage: summary };
if (pullRequest) {
  shared.diff = join(dir, "changes.diff");
  const sources = components.map(({ source }) => source);
  const diff = ["-c", "core.quotePath=false", "diff", "--no-color", "--find-renames", "--unified=0", "HEAD^1", "HEAD", "--", ...sources];
  writeFileSync(shared.diff, execFileSync("git", diff, { maxBuffer: 2 ** 28 }));
  shared["line-coverage"] = "coverage/coverage-final.json";
  shared["min-added-lines"] = Number(minAddedLines);
}

/** The minimums Vitest sets for the directory, or its global ones when the app is a single component. */
function limits(source) {
  const own = thresholds[`${source}/**`] ?? (components.length === 1 ? thresholds : {});
  return Object.fromEntries(metrics.filter((metric) => own[metric] >= 0).map((metric) => [`min-${metric}`, own[metric]]));
}

const inBase = (source) => Object.keys(JSON.parse(readFileSync(baseline, "utf8"))).some((file) => file.startsWith(`${source}/`));
const collected = components.map((component) => {
  const { source } = component;
  const result = { ...shared, "coverage-path": source, ...limits(source), ...component };
  const unavailable = reports.filter((key) => result[key] && !readable(result[key]));
  for (const key of unavailable) delete result[key];
  if (pullRequest && baseCommand) {
    if (!readable(baseline)) unavailable.push("base-coverage");
    // A directory that the pull request adds has nothing to compare with.
    else if (inBase(source)) {
      result["base-coverage"] = join(dir, "base-coverage.json");
      writeFileSync(result["base-coverage"], readFileSync(baseline));
    }
  }
  if (unavailable.length) result.unavailable = [...(result.unavailable ?? []), ...unavailable];
  return result;
});
appendFileSync(output, `components=${JSON.stringify(collected)}\n`);
