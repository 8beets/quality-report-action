import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { report } from "../dist/report.js";

const script = resolve("vitest/collect.mjs");
const thresholds = { lines: 50, "src/web/**": { lines: 90, branches: 80 }, "src/worker/**": { lines: 97, functions: -3 } };
const components = [{ name: "Web", source: "src/web", knip: "coverage/knip.json" }, { name: "Worker", source: "src/worker" }];
const stats = (covered) => ({ lines: { covered, total: 10 }, branches: { covered, total: 10 } });
// Measures the base: 8 of 10 lines in web and 9 in the worker.
const baseCommand = `mkdir -p coverage && printf '{"total":{},"%s/src/web/a.ts":%s,"%s/src/worker/b.ts":%s}' "$PWD" '${JSON.stringify(stats(8))}' "$PWD" '${JSON.stringify(stats(9))}' > coverage/coverage-summary.json`;

/** An app whose last commit adds a line to the web, with its coverage measured. */
function app(t, limits = thresholds) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "vitest-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "head");
  const temp = join(root, "temp");
  mkdirSync(temp);
  const write = (file, text) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
  };
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  write("package.json", '{"type":"module"}');
  write(".gitignore", "coverage\n.vitest-*\n");
  write("vitest.config.ts", `export default { test: { coverage: { thresholds: ${JSON.stringify(limits)} } } };`);
  write("src/web/a.ts", "export const one = 1;\n");
  write("src/worker/b.ts", "export const two = 2;\n");
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "feat: first");
  write("src/web/a.ts", "export const one = 1;\nexport const three = 3;\n");
  git("commit", "-qam", "feat: second");
  write("coverage/coverage-summary.json", JSON.stringify({ total: {}, [join(cwd, "src/web/a.ts")]: stats(9), [join(cwd, "src/worker/b.ts")]: stats(9) }));
  write("coverage/coverage-final.json", JSON.stringify({ [join(cwd, "src/web/a.ts")]: { statementMap: { 0: { start: { line: 2 } } }, s: { 0: 1 } } }));
  const run = (extra) => {
    const output = join(root, "output");
    rmSync(output, { force: true });
    execFileSync(process.execPath, [script], {
      cwd,
      stdio: "ignore",
      env: { ...process.env, COMPONENTS: JSON.stringify(components), BASE_COMMAND: "", MIN_ADDED_LINES: "80", GITHUB_EVENT_NAME: "push", GITHUB_OUTPUT: output, RUNNER_TEMP: temp, ...extra },
    });
    return JSON.parse(readFileSync(output, "utf8").replace("components=", ""));
  };
  const render = (collected) => {
    const workspace = process.env.GITHUB_WORKSPACE;
    process.env.GITHUB_WORKSPACE = cwd;
    try {
      return report(collected, (file) => readFileSync(join(cwd, file), "utf8"));
    } finally {
      if (workspace === undefined) delete process.env.GITHUB_WORKSPACE;
      else process.env.GITHUB_WORKSPACE = workspace;
    }
  };
  return { run, render, write, git, baseline: join(temp, "vitest-baseline/coverage-summary.json") };
}

test("vitest: takes the limits of each directory and drops missing reports", (t) => {
  const { run, write } = app(t);
  const coverage = "coverage/coverage-summary.json";
  const web = { name: "Web", source: "src/web", coverage, "coverage-path": "src/web", "min-lines": 90, "min-branches": 80 };
  const worker = { name: "Worker", source: "src/worker", coverage, "coverage-path": "src/worker", "min-lines": 97 };
  assert.deepEqual(run(), [{ ...web, unavailable: ["knip"] }, worker]);
  write("coverage/knip.json", '{"issues":[]}');
  assert.deepEqual(run(), [{ ...web, knip: "coverage/knip.json" }, worker]);
});

test("vitest: uses the global limits for a single component", (t) => {
  const { run } = app(t, { lines: 50 });
  assert.equal(run({ COMPONENTS: '[{"name":"App","source":"src"}]' })[0]["min-lines"], 50);
  assert.equal(run()[0]["min-lines"], undefined);
});

test("vitest: measures the base of a pull request and reports the change", (t) => {
  const { run, render, git } = app(t);
  const collected = run({ GITHUB_EVENT_NAME: "pull_request", BASE_COMMAND: baseCommand });
  const { body } = render(collected);
  assert.match(body, /lines \| 90% \(9\/10\) \| 80% \| \+10 pp \| 90%/);
  assert.match(body, /Added lines \| 100% \(1\/1\)/);
  assert.match(body, /lines \| 90% \(9\/10\) \| 90% \| 0 pp \| 97%/);
  assert.equal(git("worktree", "list").trim().split("\n").length, 1);
});

test("vitest: a push saves the baseline that a pull request reuses", (t) => {
  const { run, render, baseline } = app(t);
  run({ BASE_COMMAND: "exit 1" });
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(baseline, "utf8"))), ["total", "src/web/a.ts", "src/worker/b.ts"]);
  const { body } = render(run({ GITHUB_EVENT_NAME: "pull_request", BASE_COMMAND: "exit 1" }));
  assert.match(body, /lines \| 90% \(9\/10\) \| 90% \| 0 pp/);
});

test("vitest: reports without a base when it can't be measured or lacks the directory", (t) => {
  const { run, render, baseline } = app(t);
  const pull = { GITHUB_EVENT_NAME: "pull_request", BASE_COMMAND: "exit 1" };
  const failed = run(pull);
  assert.ok(!existsSync(baseline));
  assert.deepEqual(failed[1].unavailable, ["base-coverage"]);
  assert.match(render(failed).body, /base-coverage \| Unavailable/);
  mkdirSync(dirname(baseline), { recursive: true });
  writeFileSync(baseline, JSON.stringify({ total: {}, "src/web/a.ts": stats(9) }));
  const [web, worker] = run(pull);
  assert.ok(web["base-coverage"]);
  assert.equal(worker["base-coverage"], undefined);
  assert.equal(worker.unavailable, undefined);
});
