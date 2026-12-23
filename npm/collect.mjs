import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { NAME: name, SOURCE: source, MIN_ADDED_LINES: minAddedLines, BASE: base, GITHUB_OUTPUT: output } = process.env;
const summary = "coverage/coverage-summary.json";
const component = { name, source, coverage: summary };

const { default: config } = await import(pathToFileURL(resolve("vitest.config.ts")));
for (const [metric, limit] of Object.entries(config.test?.coverage?.thresholds ?? {}))
  if (["lines", "functions", "branches", "statements"].includes(metric)) component[`min-${metric}`] = limit;

// Keep results inside the workspace for the read-only report step.
const dir = mkdtempSync(".npm-");

function pack(key, cwd) {
  try {
    const json = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd, encoding: "utf8" });
    const file = join(dir, `${key}.json`);
    writeFileSync(file, JSON.stringify({ bytes: JSON.parse(json)[0].size }));
    component[key] = file;
  } catch {
    console.log(`::warning::Package size unavailable for ${key}`);
  }
}

pack("bundle", ".");
if (base) {
  if (component.bundle) pack("base-bundle", base);
  component["base-coverage"] = join(dir, "base-coverage.json");
  copyFileSync(join(base, summary), component["base-coverage"]);
  component.diff = join(dir, "changes.diff");
  const diff = ["-c", "core.quotePath=false", "diff", "--no-color", "--find-renames", "--unified=0", "HEAD^1", "HEAD", "--", source];
  writeFileSync(component.diff, execFileSync("git", diff, { maxBuffer: 2 ** 28 }));
  component["line-coverage"] = "coverage/coverage-final.json";
  component["min-added-lines"] = Number(minAddedLines);
}
appendFileSync(output, `components=${JSON.stringify([component])}\n`);
