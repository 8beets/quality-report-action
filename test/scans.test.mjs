import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

/** Runs a sub-action's scripts with a stand-in for curl. */
function run(name, curl) {
  const temp = mkdtempSync(join(tmpdir(), "scan-"));
  const output = join(temp, "output");
  writeFileSync(join(temp, "curl"), `#!/usr/bin/env bash\n${curl}\n`);
  chmodSync(join(temp, "curl"), 0o755);
  const env = { ...process.env, PATH: `${temp}:${process.env.PATH}`, RUNNER_TEMP: temp, GITHUB_OUTPUT: output, BASE: "", COMPONENTS: '[{"source":"src"}]' };
  const value = key => readFileSync(output, "utf8").match(new RegExp(`^${key}=(.*)$`, "m"))[1];
  const script = (file, extra) => execFileSync("bash", [resolve(name, file)], { env: { ...env, ...extra }, cwd: temp, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  let log = "";
  if (name === "kimun") log = script("install.sh");
  log += script("scan.sh", { KM: name === "kimun" ? value("binary") : "", CONFIG: "" });
  return { log, components: JSON.parse(value("components")) };
}

for (const [name, tool, scans] of [["kimun", "Kimün", ["health", "complexity"]], ["detekt", "Detekt", ["detekt"]]])
  for (const [problem, curl] of [
    ["a failed download", "exit 22"],
    ["a file with another checksum", 'echo other > "${@: -1}"'],
  ])
    test(`${tool}: ${problem} leaves the scans unavailable without failing the job`, { skip: process.platform !== "linux" }, () => {
      const { log, components } = run(name, curl);
      assert.match(log, new RegExp(`::warning::Could not install ${tool}`));
      assert.deepEqual(components, [{ source: "src", unavailable: scans }]);
    });

/** Runs the Dependency Cruiser scan in a project, with a stand-in for npm. */
function cruise(npm, project = {}) {
  const temp = mkdtempSync(join(tmpdir(), "scan-"));
  const files = { npm, ...project };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(temp, file)), { recursive: true });
    writeFileSync(join(temp, file), text, { mode: 0o755 });
  }
  const output = join(temp, "output");
  const env = { ...process.env, PATH: `${temp}:${process.env.PATH}`, RUNNER_TEMP: temp, GITHUB_OUTPUT: output, CONFIG: "", COMPONENTS: '[{"source":"src"}]' };
  const log = execFileSync("bash", [resolve("dependency-cruiser/scan.sh")], { env, cwd: temp, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const [component] = JSON.parse(readFileSync(output, "utf8").replace("components=", ""));
  const report = component.architecture && JSON.parse(readFileSync(join(temp, component.architecture), "utf8"));
  return { log, component, report };
}

const linux = { skip: process.platform !== "linux" };
const noNpm = "#!/usr/bin/env bash\nexit 1\n";
// Prints a report that also holds the arguments it received.
const cruiser = (modules) => `#!/usr/bin/env bash\njq -n '{args: $ARGS.positional, summary: {violations: [], totalCruised: ${modules}}}' --args -- "$@"\n`;

test("Dependency Cruiser: a failed installation leaves the scan unavailable without failing the job", linux, () => {
  const { log, component } = cruise(noNpm);
  assert.match(log, /::warning::Could not install Dependency Cruiser/);
  assert.deepEqual(component, { source: "src", unavailable: ["architecture"] });
});

test("Dependency Cruiser: prefers the project's copy and configuration", linux, () => {
  const bin = "node_modules/.bin/depcruise";
  const own = cruise(noNpm, { [bin]: cruiser(3), ".dependency-cruiser.cjs": "" });
  assert.equal(own.log, "");
  assert.deepEqual(own.report.args, ["--config", ".dependency-cruiser.cjs", "--output-type", "json", "src"]);
  assert.equal(cruise(noNpm, { [bin]: cruiser(3) }).report.args[1], resolve("dependency-cruiser/default.cjs"));
});

test("Dependency Cruiser: a scan that finds no modules is unavailable", linux, () => {
  const { component } = cruise(noNpm, { "node_modules/.bin/depcruise": cruiser(0) });
  assert.deepEqual(component.unavailable, ["architecture"]);
});
