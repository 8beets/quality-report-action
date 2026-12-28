# Code Quality Report

[![Checks](https://github.com/8beets/quality-report-action/actions/workflows/ci.yml/badge.svg)](https://github.com/8beets/quality-report-action/actions/workflows/ci.yml)

Turn existing test and analysis reports into a GitHub Actions job summary. Compare
against a baseline, flag regressions, and optionally update a pull request artifact
or one sticky comment. Runs on the GitHub Actions Node 24 runtime with zero
runtime dependencies. No test reruns, telemetry or external reporting service.

## Quick start

After your test command writes an Istanbul JSON summary, add this step.

```yaml
- uses: 8beets/quality-report-action@v1
  with:
    coverage: coverage/coverage-summary.json
    min-lines: '90'
    min-functions: '80'
    min-branches: '80'
    blocking: 'true'
```

Pin the action to a reviewed commit SHA for production. A summary requires no
write permissions. A self-hosted runner must support Node 24 actions.

The [Marketplace listing](https://github.com/marketplace/actions/code-quality-report)
tracks published releases. Use `@v1` for compatible updates or `@v1.0.0` for
a specific release.

## Sample reports

### Comparing coverage with a baseline

Set `base-coverage` to a second coverage file. This example enforces a 90%
line minimum. Function coverage fell by 10 percentage points, which is
informational unless you enable `fail-on-regression`.

[![Coverage comparison showing line coverage rising from 90% to 91%](docs/coverage.png)](docs/coverage.md)

### Checking multiple components

In this [example report](docs/components.md), API branch coverage falls five
percentage points short of its minimum. The client meets its line minimum.
Both results appear even when one check fails.

![API and client coverage tables with a failed API branch threshold](docs/components.png)

## Pull requests

Use the `pull_request` event. Grant `pull-requests: write` to the publishing job
only. Fork PRs and Dependabot runs skip publishing. Keep the summary on every
run. The artifact option uses GitHub's PR artifacts API and requires that feature
on the target repository. Use a comment if PR artifacts are unavailable.

```yaml
permissions:
  contents: read
  pull-requests: write
steps:
  # Produce or download the reports into the workspace first.
  - uses: 8beets/quality-report-action@v1
    with:
      title: Code Quality
      artifact: 'true'
      comment: 'false'
      fail-on-regression: 'true'
      components: |
        [
          {"name":"Library","coverage":"lib/lcov.info","base-coverage":"base/lcov.info","min-lines":85},
          {"name":"Mobile","coverage":"build/reports/kover/report.xml","detekt":"build/detekt.xml"}
        ]
```

For a separate publishing job, pass the Markdown output of a trusted reporting
job directly. This mode needs no checkout. Values replace matching double-brace
placeholders once. A value that starts with ❌ counts as a failed check, or as many as
its own `❌ Failed checks · 2` headline says, and updates the headline of the report.
The rest of the Markdown is published verbatim, so never include secrets or
untrusted Markdown. Do not execute pull request code with a privileged token.

```yaml
- uses: 8beets/quality-report-action@v1
  with:
    artifact: 'true'
    markdown: ${{ needs.analysis.outputs.report }}
    values: |
      {"browser": ${{ toJSON(needs.browser.outputs.summary) }}}
```

## Comparing pull requests

The action reads files you supply. It never checks out branches or invokes
project tools. For a PR tested on GitHub's merge commit, fetch at least two
commits and compare the merge result with its first parent.

```yaml
- name: Save changed lines
  run: git -c core.quotePath=false diff --no-color HEAD^1 HEAD -- > changes.diff
- uses: 8beets/quality-report-action@v1
  with:
    coverage: coverage/coverage-summary.json
    base-coverage: baseline/coverage-summary.json
    line-coverage: coverage/coverage-final.json
    diff: changes.diff
    min-added-lines: '80'
    fail-on-regression: 'true'
    regression-metrics: lines,branches
    regression-tolerance: '0.25'
    complexity: complexity.json
    base-complexity: baseline/complexity.json
    complexity-threshold: '15'
    max-complexity: '0'
    blocking: 'true'
```

This example allows a drop of up to 0.25 percentage points in lines or
branches. Without a tolerance, the action compares exact covered and total
counts, so even a decline hidden by two-decimal formatting can fail a check.
Floors and regression checks count at most once per metric.

Added-line coverage counts only added lines present in the supplied hit data.
Deletions, context, pure renames and uninstrumented lines are excluded. A line
with several statements is covered if any was hit. The result is N/A when
there are no matching executable additions. Ensure your test runner includes
untested source files and the paths match the diff. Use Git's default
`b/` path prefix and unquoted paths.

For a monorepo, reuse an Istanbul summary across components. Each directory's
percentage uses the sum of covered items divided by the sum of total items.
Keep file keys workspace-relative or use absolute paths rooted at the current
workspace, including in baseline reports.

```yaml
- uses: 8beets/quality-report-action@v1
  with:
    min-lines: '85'
    components: |
      [
        {"name":"API","coverage":"coverage/coverage-summary.json","coverage-path":"src/api","min-lines":95},
        {"name":"UI","coverage":"coverage/coverage-summary.json","coverage-path":"src/ui"}
      ]
```

## Optional limits and baselines

All limits are inclusive. Supply a limit inside a component to override a
shared limit. Put limits specific to a tool only on components that have its
report. Counts and byte budgets must be nonnegative integers.

| Input | Meaning |
| --- | --- |
| `coverage-path` | Select a directory in Istanbul summaries and restrict patch coverage to that directory. |
| `diff`, `line-coverage` | Unified Git diff and Istanbul coverage-final JSON, LCOV with DA records or Kover XML. With LCOV or Kover the main coverage file can supply the hits. |
| `source-root` | Prefix for Kover package and source file paths, e.g. `src/commonMain/kotlin`. |
| `min-added-lines` | Minimum percentage on executable additions. Omit for display only. |
| `regression-metrics`, `regression-tolerance` | Comma-separated subset of lines, functions, branches and statements, and allowed loss in percentage points. Default to all and zero when regression checks are on. |
| `min-health` | Minimum score in the producer's scale. No rescaling. |
| `max-bundle-bytes`, `max-bundle-growth` | Absolute size and allowed increase in bytes. Growth requires a base bundle. Supply comparable measurements, for example both gzipped. |
| `base-complexity`, `max-complexity` | When a baseline is present, gate only newly over-limit functions. Otherwise gate all over-limit functions. The default allowance is zero. |
| `base-detekt`, `max-detekt` | Show change in findings and gate the current total. Accepts Checkstyle XML or SARIF. |
| `max-architecture`, `max-knip`, `max-konsist` | Allowed architecture violations, Knip files plus issue groups, or test failures plus errors. Each defaults to zero. |
| `max-flaky` | Optional Playwright flaky-test allowance. Unexpected failures and global errors always count. |
| `detail-limit` | Maximum missed lines or complex functions displayed per check, from 0 to 100. Defaults to 30. All findings count toward limits. |

Complexity comparisons use the same threshold for both revisions. Kimün
functions match by file and name. Oxlint matches by file and diagnostic
prefix before the complexity score. Use the same tool and relative paths on
both sides. Line shifts are ignored and each previous match is consumed once.

## Inputs

Supply paths relative to the workspace, up to 32 MiB each. Use individual
paths or a JSON array in `components` with the same keys and a display `name`.
Thresholds apply to each component and can be overridden per component.
Provide baseline files yourself, for example from a previous workflow artifact.

| Input | Expected report or behavior |
| --- | --- |
| `coverage`, `base-coverage` | Istanbul json-summary totals, LCOV summary counters or Kover XML report counters. METHOD maps to functions. Empty totals count as 100%. |
| `min-lines`, `min-functions`, `min-branches`, `min-statements` | Optional percentage floors from 0 to 100. Changes are in percentage points. |
| `fail-on-regression` | Flag decreases in supplied coverage metrics, default false. |
| `health`, `base-health` | JSON with numeric `score` on a consistent scale, e.g. Kimün score output. |
| `complexity` | Kimün cycom JSON array or Oxlint JSON diagnostics. Set the linter rule to the same threshold. Up to 30 findings are shown. |
| `complexity-threshold` | Maximum allowed complexity, default 15. |
| `architecture` | Dependency Cruiser JSON with `summary.violations` or `violations`. |
| `knip` | Knip JSON with `files` and `issues` arrays. |
| `playwright` | Playwright JSON with stats and optional global errors. Flaky tests are informational by default. |
| `bundle`, `base-bundle` | JSON with numeric `bytes`. Bundle size and health are advisory unless configured. |
| `detekt`, `konsist` | Detekt Checkstyle XML or SARIF and Konsist JUnit XML with suite failure and error counts. |
| `blocking` | Set true to fail after reporting threshold violations, lint findings or test failures. Advisory by default. Missing required data or API failures fail the step. |
| `title` | Report name and sticky comment identifier, default Code Quality. Use distinct titles for different jobs. |
| `artifact`, `comment` | Independently opt into PR publishing. Both default to false. |
| `token` | Defaults to the workflow token. Sticky comment updates identify the GitHub Actions bot. |
| `markdown`, `values` | Pre-rendered report and optional JSON replacements. Bypasses metric evaluation. Values starting with ❌ count as failed checks. |

The action writes `passed`, `violations` (number of failing checks) and, when
published, `artifact-url`. The report body is limited to 60 KB. XML support reads
the standard summary tags of the listed tools. It does not validate XML schemas.

## Development

Run `npm ci`, `npm run lint` and `npm test` with Node 24 or newer. Commit
regenerated `dist` alongside TypeScript changes. CI verifies the compiled output,
audits dependencies, runs zizmor and exercises the action.

Run `npm run coverage` and `npm run complexity` to reproduce the advisory
report from CI. Coverage measures the JavaScript shipped in `dist`. Oxlint
measures the TypeScript in `src`. The pull request publisher uses a pinned
release in a separate job with no checkout.

## Releasing

Merging to `main` releases automatically with [release-action](https://github.com/8beets/release-action),
once verification and zizmor pass. The version comes from the
[Conventional Commits](https://www.conventionalcommits.org/) since the last release: `fix` and
`perf` release a patch, `feat` a minor version, and `!` or a `BREAKING CHANGE:` footer a major
one. Other types release nothing. A check requires the same format for pull request titles.

The release job then points the major tag, such as `v1`, at the latest release. If only that
step failed, rerun the job.

Marketplace publication remains a separate step. Edit the new release on
GitHub and confirm the Marketplace option before saving.

MIT © 8beets

### Separate evaluation and publication

The `report` output contains the generated Markdown, including when a blocking check fails.
Forward it through a job output to the publisher's `markdown` input. Use a read-only
job for evaluation and a separate job without checkout for publishing. Set
`advisory-findings: true` to show static analysis and test warnings while enforcing
coverage, health and bundle thresholds. Leave it off to enforce all configured checks.

The optional `kimun` sub-action installs a pinned, checksum-verified Kimün release
on Linux x86_64 and runs it with Bash, curl, jq and timeout. To use another build,
pass its absolute path as `binary`. Pass an optional base checkout as `base`, and a
`components` JSON array such as
`[{"name":"Library","source":"src","coverage":"coverage/coverage-summary.json"}]`.
Pass its `components` output to the report step in the same job. Failed
installations and scans are shown as unavailable. Use this helper only for advisory scans.

The optional `detekt` sub-action does the same for Kotlin with a pinned Detekt release
and Java 21 or earlier, preferring the `JAVA_HOME_21_X64` of GitHub's runners. Each
`source` can name several directories separated by commas. Pass a Detekt configuration
file as `config` to change its defaults. Both revisions use the workspace's file. To run
both helpers, pass the `components` output of one to the other.

The optional `dependency-cruiser` sub-action checks the imports of JavaScript and TypeScript
with [Dependency Cruiser](https://www.npmjs.com/package/dependency-cruiser), and adds its
report to each component as `architecture`. It uses the copy in the project's `node_modules`,
or else installs a pinned one. The rules come from `config`, or from the project's
`.dependency-cruiser` file, such as `.dependency-cruiser.js`. Without either, it reports circular
dependencies. Run it after installing the project's dependencies, on Node 22, 24 or 26. It needs
Bash, npm, jq and timeout. A failed installation or scan is shown as unavailable. A configuration
file can run the project's code, so keep this helper out of jobs with write permissions.

```yaml
- id: imports
  uses: 8beets/quality-report-action/dependency-cruiser@v1
  with:
    components: '[{"name":"Library","source":"src","coverage":"coverage/coverage-summary.json"}]'
- uses: 8beets/quality-report-action@v1
  with:
    components: ${{ steps.imports.outputs.components }}
```

The optional `npm` sub-action builds the `components` JSON of an npm library tested with
Vitest. It reads `coverage/coverage-summary.json`, takes the minimums from the coverage
thresholds in `vitest.config.ts` and measures the package with `npm pack`. Run it after
the build, with the Node version of the project. Pass a checkout of the merge commit's first
parent as `base` to add its coverage and package size, and the coverage of added lines from
`coverage/coverage-final.json`. That checkout needs its own coverage report. This helper runs
the project's Vitest configuration, so keep it out of jobs with write permissions.

```yaml
- id: inputs
  uses: 8beets/quality-report-action/npm@v1
  with:
    name: Library
    base: ${{ github.event_name == 'pull_request' && format('{0}/base', runner.temp) || '' }}
- id: scans
  uses: 8beets/quality-report-action/kimun@v1
  with:
    components: ${{ steps.inputs.outputs.components }}
- uses: 8beets/quality-report-action@v1
  with:
    components: ${{ steps.scans.outputs.components }}
```

The optional `vitest` sub-action does the same for an app made of several source directories.
Each component takes the coverage minimums that `vitest.config.ts` sets for its directory, such
as `"src/web/**": { lines: 90 }`. An app with a single component takes the global ones. Run it
after the coverage, on a checkout with `fetch-depth: 2`. On pull requests it adds the coverage
of added lines and, with a `base-command`, the coverage of the merge commit's first parent.
That comes from the cache that pushes to the default branch fill, or from running the command in a temporary
checkout. Other reports named in a component, such as `knip` and `architecture`, are kept, and
shown as unavailable if the file is missing. This helper also runs the project's code, so
keep it out of jobs with write permissions.

```yaml
- id: inputs
  uses: 8beets/quality-report-action/vitest@v1
  with:
    base-command: npm ci && npm run coverage
    components: |
      [
        {"name":"Web","source":"src/web","knip":"coverage/knip.json"},
        {"name":"Worker","source":"src/worker"}
      ]
- uses: 8beets/quality-report-action@v1
  with:
    components: ${{ steps.inputs.outputs.components }}
```
