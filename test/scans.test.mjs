import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
