# Code Quality Report

[![Checks](https://github.com/8beets/quality-report-action/actions/workflows/ci.yml/badge.svg)](https://github.com/8beets/quality-report-action/actions/workflows/ci.yml)

Turn existing test and analysis reports into a GitHub Actions job summary. Compare
against a baseline, flag regressions, and optionally update a pull request artifact
or one sticky comment. Runs on the GitHub Actions Node 24 runtime with zero
runtime dependencies. No test reruns, telemetry or external reporting service.

## Quick start

After your test command writes an Istanbul JSON summary, add this step.

```yaml
- uses: 8beets/quality-report-action@main
  with:
    coverage: coverage/coverage-summary.json
    min-lines: '90'
    min-functions: '80'
    min-branches: '80'
    blocking: 'true'
```

Pin the action to a reviewed commit SHA for production. A summary requires no
write permissions. A self-hosted runner must support Node 24 actions.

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
  - uses: 8beets/quality-report-action@main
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
placeholders once. Markdown is published verbatim, so never include secrets or
untrusted Markdown. Do not execute pull request code with a privileged token.

```yaml
- uses: 8beets/quality-report-action@main
  with:
    artifact: 'true'
    markdown: ${{ needs.analysis.outputs.report }}
    values: |
      {"browser": ${{ toJSON(needs.browser.outputs.summary) }}}
```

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
| `playwright` | Playwright JSON with stats and optional global errors. Flaky tests are informational. |
| `bundle`, `base-bundle` | JSON with numeric `bytes`. Bundle size and health deltas are informational. |
| `detekt`, `konsist` | Detekt Checkstyle XML and Konsist JUnit XML with suite failure and error counts. |
| `blocking` | Set true to fail after reporting threshold violations, lint findings or test failures. Advisory by default. Missing required data or API failures fail the step. |
| `title` | Report name and sticky comment identifier, default Code Quality. Use distinct titles for different jobs. |
| `artifact`, `comment` | Independently opt into PR publishing. Both default to false. |
| `token` | Defaults to the workflow token. Sticky comment updates identify the GitHub Actions bot. |
| `markdown`, `values` | Pre-rendered report and optional JSON replacements. Bypasses metric evaluation. |

The action writes `passed`, `violations` (number of failing checks) and, when
published, `artifact-url`. The report body is limited to 60 KB. XML support reads
the standard summary tags of the listed tools. It does not validate XML schemas.

## Development

Run `npm ci`, `npm run lint` and `npm test` with Node 24 or newer. Commit
regenerated `dist` alongside TypeScript changes. CI verifies the compiled output,
audits dependencies, runs zizmor and exercises the action.

MIT © 8beets
