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
test("markdown headlines count the values that report failures", () => {
  const publish = (markdown, values, extra) =>
    run({ MARKDOWN: markdown, VALUES: JSON.stringify(values), ...extra });
  const passed = "✅ All checks passed\n\n{{mobile}}\n- Chromium · {{chromium}}";
  const mixed = {
    mobile: "❌ Failed checks · 3\n\n### App",
    chromium: "❌ 57 passed · 2 failed",
    unused: "❌",
  };
  assert.match(publish(passed, mixed).stdout, /^## Code Quality\n\n❌ Failed checks · 4\n/);
  assert.match(
    publish(passed.replace("✅ All checks passed", "❌ Failed checks · 2"), mixed).stdout,
    /\n❌ Failed checks · 6\n/,
  );
  const fine = { mobile: "✅ All checks passed", chromium: "✅ 59 passed" };
  assert.match(publish(passed, fine).stdout, /^## Code Quality\n\n✅ All checks passed\n/);
  assert.equal(publish(passed, fine, { BLOCKING: "true" }).status, 0);
  assert.equal(publish(passed, mixed, { BLOCKING: "true" }).status, 1);
  // Markdown without the action's headline is left as written.
  assert.match(publish("Tests · {{chromium}}", mixed).stdout, /\n\nTests · ❌ 57 passed/);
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
test("component overrides take precedence over shared limits", () => {
  const inputs = {
    "MIN-LINES": "99",
    COMPONENTS: JSON.stringify([
      { coverage: "test/coverage.json", "min-lines": 90 },
    ]),
  };
  assert.match(run(inputs).stdout, /All checks passed/);
  assert.equal(run({ ...inputs, COVERAGE: "test/coverage.json" }).status, 1);
  assert.equal(run({ MARKDOWN: "custom", "MIN-LINES": "1" }).status, 1);
  assert.equal(run({ MARKDOWN: "custom", TITLE: ".." }).status, 1);
  assert.equal(run({ MARKDOWN: "custom", BLOCKING: "yes" }).status, 1);
  assert.equal(run({ MARKDOWN: "custom", VALUES: "{" }).status, 1);
});
test("write PR URL, outputs and summary using the local entry point", async (t) => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = mkdtempSync(join(tmpdir(), "quality-test-"));
  const repo = "example/tools";
  const pr = {
    number: 4,
    head: { sha: "123", repo: { full_name: repo } },
    html_url: "https://example.org/pull/4",
  };
  const event = join(root, "event");
  writeFileSync(event, JSON.stringify({ pull_request: pr }));
  const old = process.env;
  process.env = {
    ...old,
    GITHUB_REPOSITORY: repo,
    GITHUB_ACTOR: "contributor",
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_EVENT_PATH: event,
    GITHUB_STEP_SUMMARY: join(root, "summary"),
    GITHUB_OUTPUT: join(root, "outputs"),
    INPUT_TOKEN: "test",
    INPUT_ARTIFACT: "true",
    INPUT_COVERAGE: "test/coverage.json",
  };
  t.after(() => {
    process.env = old;
  });
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ number: 3 }),
  );
  await import("../dist/index.js");
  assert.match(
    readFileSync(join(root, "outputs"), "utf8"),
    /report<<([a-f0-9-]+)\n[\s\S]+\n\1\n/,
  );
  assert.match(readFileSync(join(root, "summary"), "utf8"), /View report/);
  assert.match(
    readFileSync(join(root, "outputs"), "utf8"),
    /artifact-url=https:\/\/example.org\/pull\/4\/artifacts\/3/,
  );
  const post = (token = "test") =>
    publish(pr, "Test", "body", true, false, token);
  await assert.rejects(post(""), /token/);
  fetch.mock.mockImplementation(async () => Response.json({}));
  await assert.rejects(post(), /artifact number/);
  fetch.mock.mockImplementation(async () => new Response("", { status: 403 }));
  await assert.rejects(post(), /403/);
});
test("stop after 100 full pages without posting a duplicate comment", async (t) => {
  const repo = "example/sample";
  const previous = process.env;
  process.env = {
    ...previous,
    GITHUB_REPOSITORY: repo,
    GITHUB_ACTOR: "contributor",
  };
  t.after(() => {
    process.env = previous;
  });
  const pr = { number: 1, head: { repo: { full_name: repo } } };
  const page = Array(100).fill({ user: { login: "other" } });
  const calls = t.mock.method(globalThis, "fetch", async (url, { method }) => {
    assert.equal(method, "GET");
    return { ok: true, json: async () => page };
  });
  await assert.rejects(
    publish(pr, "Coverage", "x", false, true, "token"),
    /Too many comments/,
  );
  assert.equal(calls.mock.callCount(), 100);
});
