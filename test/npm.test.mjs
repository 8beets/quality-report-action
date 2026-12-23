import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const script = resolve("npm/collect.mjs");

/** A library whose last commit adds a line, with a checkout of the commit before. */
function library(t) {
  const root = mkdtempSync(join(tmpdir(), "npm-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "head");
  const base = join(root, "base");
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", ...args], { cwd });
  mkdirSync(join(cwd, "src"), { recursive: true });
  mkdirSync(join(cwd, "coverage"));
  writeFileSync(join(cwd, "package.json"), '{"name":"library","version":"1.0.0","type":"module","files":["src"]}');
  writeFileSync(join(cwd, "vitest.config.ts"), "export default { test: { coverage: { thresholds: { lines: 90, branches: 80, autoUpdate: true } } } };");
  writeFileSync(join(cwd, "src/index.ts"), "export const one = 1;\n");
  writeFileSync(join(cwd, "coverage/coverage-summary.json"), '{"total":{}}');
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "feat: first");
  cpSync(cwd, base, { recursive: true });
  writeFileSync(join(cwd, "src/index.ts"), "export const one = 1;\nexport const two = 2;\n");
  git("commit", "-qam", "feat: second");
  const run = (extra) => {
    const output = join(root, "output");
    rmSync(output, { force: true });
    execFileSync(process.execPath, [script], {
      cwd,
      stdio: "ignore",
      env: { ...process.env, NAME: "Library", SOURCE: "src", MIN_ADDED_LINES: "80", BASE: "", GITHUB_OUTPUT: output, ...extra },
    });
    return JSON.parse(readFileSync(output, "utf8").replace("components=", ""));
  };
  const read = (file) => readFileSync(join(cwd, file), "utf8");
  return { base, run, read };
}

test("npm: collects coverage, Vitest's limits and the package size", (t) => {
  const { run, read } = library(t);
  const [{ bundle, ...component }] = run();
  assert.deepEqual(component, { name: "Library", source: "src", coverage: "coverage/coverage-summary.json", "min-lines": 90, "min-branches": 80 });
  assert.ok(JSON.parse(read(bundle)).bytes > 0);
});

test("npm: compares with a base", (t) => {
  const { base, run, read } = library(t);
  const [component] = run({ BASE: base });
  assert.ok(JSON.parse(read(component.bundle)).bytes > JSON.parse(read(component["base-bundle"])).bytes);
  assert.equal(read(component["base-coverage"]), '{"total":{}}');
  assert.match(read(component.diff), /^\+export const two = 2;$/m);
  assert.equal(component["line-coverage"], "coverage/coverage-final.json");
  assert.equal(component["min-added-lines"], 80);
});

test("npm: fails when the base has no coverage", (t) => {
  const { base, run } = library(t);
  rmSync(join(base, "coverage"), { recursive: true });
  assert.throws(() => run({ BASE: base }));
});
