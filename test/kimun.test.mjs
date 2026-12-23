import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

/** Installs with a stand-in for curl, then scans with the result, as the sub-action does. */
function run(curl) {
  const temp = mkdtempSync(join(tmpdir(), "kimun-"));
  const output = join(temp, "output");
  writeFileSync(join(temp, "curl"), `#!/usr/bin/env bash\n${curl}\n`);
  chmodSync(join(temp, "curl"), 0o755);
  const env = { ...process.env, PATH: `${temp}:${process.env.PATH}`, RUNNER_TEMP: temp, GITHUB_OUTPUT: output, BASE: "", COMPONENTS: '[{"source":"src"}]' };
  const value = key => readFileSync(output, "utf8").match(new RegExp(`^${key}=(.*)$`, "m"))[1];
  const log = execFileSync("bash", [resolve("kimun/install.sh")], { env, cwd: temp, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const binary = value("binary");
  execFileSync("bash", [resolve("kimun/scan.sh")], { env: { ...env, KM: binary }, cwd: temp, stdio: "ignore" });
  return { log, binary, components: JSON.parse(value("components")) };
}

for (const [name, curl] of [
  ["a failed download", "exit 22"],
  ["an archive with another checksum", 'echo other > "${@: -1}"'],
]) {
  test(`${name} leaves the scans unavailable without failing the job`, { skip: process.platform !== "linux" }, () => {
    const { log, binary, components } = run(curl);
    assert.match(log, /::warning::Could not install Kimün/);
    assert.equal(existsSync(binary), false);
    assert.deepEqual(components, [{ source: "src", unavailable: ["health", "complexity"] }]);
  });
}
