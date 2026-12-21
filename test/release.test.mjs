import test from "node:test";
import assert from "node:assert/strict";
import { plan } from "../scripts/release.mjs";

const releases = [
  { tag_name: "v1.10.0", sha: "old" },
  { tag_name: "v2.0.0", sha: "other" },
];
test("release a new version while ignoring unrelated major tags", () => {
  assert.deepEqual(plan("v1.11.0", "new", releases, "old"), {
    majorTag: "v1",
    create: true,
    update: true,
  });
  assert.equal(plan("v3.0.0", "new", releases).majorTag, "v3");
});
test("resume an interrupted release without recreating it", () => {
  assert.deepEqual(plan("v1.10.0", "old", releases, "previous"), {
    majorTag: "v1",
    create: false,
    update: true,
  });
  assert.equal(plan("v1.10.0", "old", releases, "old").update, false);
});
test("reject rollbacks, prereleases, invalid versions and reused tags", () => {
  for (const tag of [
    "v1.9.9",
    "v1.10.0",
    "v2.1.0-beta",
    "v01.0.0",
    "main",
    "v1.0.0/extra",
  ])
    assert.throws(() => plan(tag, "new", releases));
  for (const state of ["draft", "prerelease"])
    assert.throws(() =>
      plan("v1.0.0", "new", [
        { tag_name: "v1.0.0", sha: "new", [state]: true },
      ]),
    );
});
