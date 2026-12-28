import test from "node:test";
import assert from "node:assert/strict";
import { report } from "../dist/report.js";

function render(files, options = {}, regression = false) {
  const paths = Object.fromEntries(Object.keys(files).map((key) => [key, key]));
  return report(
    [{ ...paths, ...options }],
    (key) =>
      typeof files[key] === "string" ? files[key] : JSON.stringify(files[key]),
    regression,
  );
}
const summary = (covered, total) => ({ total: { lines: { covered, total } } });
test("use exact fractions for regressions with the same displayed percentage", () => {
  const data = {
    coverage: summary(80000, 100000),
    "base-coverage": summary(80001, 100000),
  };
  assert.equal(render(data, {}, true).violations, 1);
  assert.equal(
    render(data, { "regression-tolerance": 0.001 }, true).violations,
    0,
  );
  assert.equal(
    render(data, { "regression-tolerance": 0.0005 }, true).violations,
    1,
  );
  assert.equal(render(data).violations, 0);
  assert.equal(
    render(
      { coverage: summary(0, 0), "base-coverage": summary(0, 0) },
      {},
      true,
    ).violations,
    0,
  );
  assert.throws(() => render({ coverage: summary(2, 1) }));
  assert.throws(() =>
    render({
      coverage: summary(1, 1),
      "base-coverage": { total: { branches: { covered: 1, total: 1 } } },
    }),
  );
});
const diff = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 context
-removed
+first
+second
 context
@@ -9,0 +11 @@
+third
diff --git a/old b/old
--- a/old
+++ /dev/null
@@ -1 +0,0 @@
-removed`;
test("Istanbul counts overlapping statements once and excludes context and deletions", () => {
  const hits = {
    "src/a.ts": {
      statementMap: [1, 2, 2, 3, 11].map((line) => ({ start: { line } })),
      s: [0, 0, 1, 0, 0],
    },
  };
  const result = render(
    { diff, "line-coverage": hits },
    { "min-added-lines": 80, "detail-limit": 1 },
  );
  assert.equal(result.violations, 1);
  assert.match(result.body, /33.33% \(1\/3\)/);
  assert.match(result.body, /src\/a.ts:3\n- 1 more/);
  assert.doesNotMatch(result.body, /src\/a.ts:2/);
});
test("LCOV reads absolute paths and skips nonexecutable additions", () => {
  const coverage =
    "SF:" +
    process.cwd() +
    "/src/a.ts\nDA:2,1\nDA:4,0\nLH:1\nLF:2\nend_of_record";
  assert.equal(
    render({ coverage, diff }, { "min-added-lines": 100 }).violations,
    0,
  );
  assert.match(
    render({ coverage, diff: "" }, { "min-added-lines": 100 }).body,
    /N\/A/,
  );
  assert.throws(() => render({ coverage, diff: "@@ -1 +1 @@" }));
  assert.throws(() => render({ coverage, diff: "+++ b/a\n@@ invalid" }));
  assert.throws(() => render({ coverage }, { "min-added-lines": 90 }));
  assert.throws(() => render({ diff, "line-coverage": {} }));
});
test("Kover maps package names and instruction hits under the configured source root", () => {
  const coverage =
    '<report><package name="org/sample"><sourcefile name="A.kt"><line nr="2" ci="1"/><line nr="3" ci="0"/></sourcefile></package><counter type="LINE" covered="1" missed="1"/></report>';
  const result = render(
    { coverage, diff: diff.replaceAll("src/a.ts", "src/main/org/sample/A.kt") },
    { "source-root": "src/main/", "min-added-lines": 50 },
  );
  assert.equal(result.violations, 0);
  assert.match(result.body, /src\/main\/org\/sample\/A.kt:3/);
});
test("complexity matches duplicate names once, ignores line changes and counts only over-limit functions", () => {
  const functions = (...values) => [
    {
      path: "a.ts",
      functions: values.map((complexity, line) => ({
        name: "f",
        complexity,
        line,
      })),
    },
  ];
  const files = {
    complexity: functions(10, 11, 14, 16),
    "base-complexity": functions(12, 13),
  };
  const r = render(files, { "complexity-threshold": 10, "max-complexity": 1 });
  assert.equal(r.violations, 0);
  assert.match(r.body, /New complexity over 10 \| 1/);
  assert.match(r.body, /a.ts \/ f \(16\)/);
  assert.doesNotMatch(r.body, /a.ts \/ f \(11\)/);
  assert.throws(() => render({ complexity: [{}] }));
  assert.throws(() => render({ complexity: {} }));
});
test("Oxlint matches a named function even if its score changes", () => {
  const ox = (n) => ({
    diagnostics: [
      { code: "no-console" },
      {
        code: "eslint(complexity)",
        filename: "a",
        message: "function run has a complexity of " + n,
      },
    ],
  });
  assert.equal(
    render({ complexity: ox(25), "base-complexity": ox(23) }).violations,
    0,
  );
  assert.equal(render({ complexity: ox(15) }).violations, 0);
});
test("health and bundle size support independent absolute and change budgets", () => {
  const files = {
    health: { score: 8.5 },
    "base-health": { score: 8 },
    bundle: { bytes: 512 },
    "base-bundle": { bytes: 500 },
  };
  const r = render(files, {
    "min-health": 9,
    "max-bundle-growth": 11,
    "max-bundle-bytes": 510,
  });
  assert.equal(r.violations, 3);
  assert.match(r.body, /\+0.5/);
  assert.equal(
    render(files, {
      "min-health": 8.5,
      "max-bundle-growth": 12,
      "max-bundle-bytes": 512,
    }).violations,
    0,
  );
  assert.throws(() =>
    render({ bundle: files.bundle }, { "max-bundle-growth": 10 }),
  );
});
test("advisory findings use configurable inclusive budgets", () => {
  const files = {
    detekt: { runs: [{ results: [{}] }, { results: [{}] }] },
    "base-detekt": "<checkstyle><error/></checkstyle>",
    architecture: { violations: [{}] },
    knip: { files: [], issues: [{}] },
    konsist: '<testsuite failures="1"></testsuite>',
    playwright: { stats: { expected: 0, flaky: 1, unexpected: 0, skipped: 1 } },
  };
  assert.equal(render(files, { "max-flaky": 0 }).violations, 5);
  assert.equal(
    render(files, {
      "max-architecture": 1,
      "max-konsist": 1,
      "max-knip": 1,
      "max-detekt": 2,
    }).violations,
    0,
  );
  assert.throws(() => render({ detekt: {} }));
  assert.throws(() => render({ konsist: "<testsuites></testsuites>" }));
  assert.throws(() => render({ detekt: "<wrong/>" }));
  assert.throws(() => render({ knip: {} }));
});
test("weighted component totals filter complete path segments and restrict regressions", () => {
  const data = {
    total: summary(1, 1).total,
    "src/a.ts": summary(1, 1).total,
    "src/b.ts": summary(2, 9).total,
    "src2/foo": summary(100, 100).total,
  };
  const inputs = {
    coverage: data,
    "base-coverage": { ...data, "src/a.ts": summary(2, 2).total },
  };
  const options = {
    "coverage-path": "src/",
    "regression-metrics": "functions, branches",
  };
  const r = render(inputs, options, true);
  assert.match(r.body, /lines \| 30%/);
  assert.equal(r.violations, 0);
  assert.equal(
    render(inputs, { ...options, "regression-metrics": "lines" }, true)
      .violations,
    1,
  );
  assert.throws(() => render(inputs, { "coverage-path": "missing" }));
  assert.throws(() => render(inputs, { "regression-metrics": "other" }));
  assert.throws(() =>
    render({ coverage: "SF:a\nLF:1\nLH:0" }, { "coverage-path": "src" }),
  );
  assert.throws(() => render(inputs, { "min-health": 8 }));
});
test("line coverage rejects summaries, fractional counts and unavailable data", () => {
  assert.throws(
    () => render({ coverage: summary(1, 2), diff }),
    /coverage-final/,
  );
  assert.throws(
    () => render({ coverage: summary(1, 2) }, { "detail-limit": 2.5 }),
    /integer/,
  );
  assert.throws(
    () => render({ diff, "line-coverage": "SF:a\nLF:1\nLH:0" }),
    /line-level/,
  );
});
test("advisory findings retain actionable details and coverage gates", () => {
  const r = render(
    {
      coverage:
        '<report><counter type="LINE" covered="1" missed="1"/><counter type="INSTRUCTION" covered="2" missed="1"/></report>',
      complexity: [
        {
          path: "a",
          functions: [{ name: "f", complexity: 18, start_line: 9 }],
        },
      ],
      knip: { issues: [{ file: "a", exports: [{ name: "foo" }] }] },
      detekt: { runs: [{ results: [{ ruleId: "Style" }] }] },
    },
    { advisory: 1, "min-lines": 80 },
  );
  assert.equal(r.violations, 1);
  for (const detail of [
    "instructions | 66.66% (2/3)",
    "a:9 / f",
    "exports · a foo",
    "Style × 1",
  ])
    assert.ok(r.body.includes(detail), r.body);
});
test("architecture details show the rule and the path of each violation", () => {
  const rule = (name) => ({ severity: "error", name });
  const violations = [
    { type: "cycle", from: "src/a.ts", to: "src/b.ts", rule: rule("no-circular"), cycle: [{ name: "src/b.ts" }, { name: "src/a.ts" }] },
    { type: "cycle", from: "src/a.ts", to: "src/b.ts", rule: rule("old-cycle"), cycle: ["src/b.ts", "src/a.ts"] },
    { type: "dependency", from: "src/web.ts", to: "src/db.ts", rule: rule("no-db") },
    { type: "module", from: "src/c.ts", to: "src/c.ts", rule: rule("no-orphans") },
    { file: "other" },
    "plain text",
  ];
  const { body } = render({ architecture: { summary: { violations, totalCruised: 12 } } });
  assert.match(body, /6 across 12 modules/);
  for (const line of [
    "no-circular · src/a.ts → src/b.ts → src/a.ts",
    "old-cycle · src/a.ts → src/b.ts → src/a.ts",
    "no-db · src/web.ts → src/db.ts",
    "no-orphans · src/c.ts",
    "file other",
    "plain text",
  ])
    assert.ok(body.includes(`- ${line}\n`) || body.endsWith(`- ${line}`), line);
});
