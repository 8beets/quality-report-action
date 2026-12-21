import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { report } from "../dist/report.js";
import { publish } from "../dist/publish.js";
const file = (p) => readFileSync("test/" + p + ".json", "utf8");
test("thresholds and base comparisons count each failed metric once", () => {
  const r = report(
    [
      {
        coverage: "coverage",
        "base-coverage": "base",
        "min-lines": 91,
        "min-functions": 90,
      },
    ],
    file,
    true,
  );
  assert.equal(r.violations, 1);
  assert.match(r.body, /Failed checks · 1/);
  assert.match(r.body, /-10 pp/);
  assert.match(r.body, /\+25 pp/);
});
test("LCOV aggregates counters across files", () => {
  const r = report(
    [{ coverage: "x" }],
    () => "SF:a\nLF:5\nLH:3\nSF:b\nLF:5\nLH:4\n",
  );
  assert.match(r.body, /70%/);
});
test("Kover root counts, Detekt and JUnit", () => {
  const r = report(
    [{ coverage: "xml", detekt: "d", konsist: "k" }],
    (p) =>
      ({
        xml: '<report><package><counter type="LINE" covered="1" missed="0"/></package><counter type="LINE" covered="3" missed="1"/></report>',
        d: '<checkstyle><file><error message="finding"/></file></checkstyle>',
        k: '<testsuite failures="0" errors="1"></testsuite>',
      })[p],
  );
  assert.match(r.body, /75%/);
  assert.equal(r.violations, 2);
});
test("combine components and escape report labels", () => {
  const data = {
    complexity: [
      { path: "a|b", functions: [{ name: "<b>@someone", complexity: 18 }] },
    ],
    architecture: { summary: { violations: [] } },
    knip: { files: ["a"], issues: [] },
    health: { score: 91 },
    bundle: { bytes: 512 },
    playwright: { stats: { expected: 2, unexpected: 1, skipped: 0, flaky: 0 } },
  };
  const r = report(
    [
      Object.fromEntries(Object.keys(data).map((k) => [k, k])),
      { complexity: "ox" },
    ],
    (key) =>
      JSON.stringify(
        key === "ox"
          ? {
              diagnostics: [
                {
                  code: "eslint(complexity)",
                  filename: "b",
                  message: "complexity of 16",
                },
              ],
            }
          : data[key],
      ),
  );
  assert.equal(r.violations, 4);
  assert.doesNotMatch(r.body, /@someone|<b>|a\|b/);
  assert.match(r.body, /512 B/);
});
test("invalid inputs never silently pass", () => {
  for (const g of [
    [],
    [{}],
    [{ coverage: "coverage", "min-lines": 101 }],
    [{ coverage: "coverage", "base-coverage": "bad" }],
  ])
    assert.throws(() => report(g, (p) => (p === "bad" ? "{}" : file(p))));
});
function run(inputs) {
  return spawnSync(process.execPath, ["dist/index.js"], {
    encoding: "utf8",
    env: {
      ...Object.fromEntries(
        Object.entries(inputs).map(([k, v]) => ["INPUT_" + k, v]),
      ),
      SystemRoot: process.env.SystemRoot,
    },
  });
}
test("blocking and advisory modes both emit the report", () => {
  const args = { COVERAGE: "test/coverage.json", "MIN-LINES": "95" };
  assert.equal(run(args).status, 0);
  const result = run({ ...args, BLOCKING: "true" });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /91%/);
  assert.equal(run({ COVERAGE: "../" }).status, 1);
});
test("markdown substitutions are literal and single pass", () => {
  const result = run({
    MARKDOWN: "Result {{status}}",
    VALUES: JSON.stringify({ status: "$& {{status}}" }),
  });
  assert.match(result.stdout, /Result \$& \{\{status\}\}/);
});
test("publish on same-repo PRs only and update only the bot comment", async (t) => {
  const repo = "example/project";
  const pr = {
    number: 7,
    head: { sha: "abc", repo: { full_name: repo } },
    html_url: "https://example.org/pull/7",
  };
  process.env.GITHUB_REPOSITORY = repo;
  process.env.GITHUB_ACTOR = "contributor";
  const calls = [];
  let previous;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url, init.method]);
    const payload = init.body && JSON.parse(init.body);
    if (init.method === "PUT") assert.equal(payload.commit_oid, "abc");
    if (init.method === "POST") previous = payload.body;
    return Response.json(
      init.method === "GET"
        ? previous
          ? [
              { id: 1, user: { login: "other" }, body: previous },
              { id: 2, user: { login: "github-actions[bot]" }, body: previous },
            ]
          : []
        : { number: 42 },
    );
  });
  await publish(
    { ...pr, head: { repo: null } },
    "Report",
    "x",
    true,
    true,
    "token",
  );
  assert.equal(calls.length, 0);
  assert.equal(
    await publish(pr, "Report", "x", true, true, "token"),
    pr.html_url + "/artifacts/42",
  );
  await publish(pr, "Report", "y", false, true, "token");
  assert.deepEqual(
    calls.map((c) => c[1]),
    ["PUT", "GET", "POST", "GET", "PATCH"],
  );
  assert.match(calls.at(-1)[0], /comments\/2$/);
});
