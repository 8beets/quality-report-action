import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

function parse(tag) {
  const match = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(tag);
  return match?.slice(1).map(BigInt);
}

// Only move a major tag forward. A retry may finish a partially published release.
export function plan(tag, sha, releases, current) {
  const version = parse(tag);
  if (!version) throw Error("Expected a stable version such as v1.1.0");
  const [major, minor, patch] = version;
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    const candidate = parse(release.tag_name);
    if (!candidate || candidate[0] !== major) continue;
    if (
      candidate[1] > minor ||
      (candidate[1] === minor && candidate[2] > patch)
    )
      throw Error("A newer release exists in this major version");
  }
  const existing = releases.find((r) => r.tag_name === tag);
  if (
    existing &&
    (existing.draft || existing.prerelease || existing.sha !== sha)
  )
    throw Error("Existing release does not match the requested stable release");
  return { majorTag: "v" + major, create: !existing, update: current !== sha };
}

function release() {
  const {
    VERSION: tag,
    GITHUB_SHA: sha,
    GITHUB_REPOSITORY: repo,
  } = process.env;
  const gh = (...args) => execFileSync("gh", args, { encoding: "utf8" }).trim();
  const api = (path, ...args) =>
    gh("api", "repos/" + repo + "/" + path, ...args);
  const commit = (ref) => api("commits/" + ref, "--jq", ".sha");
  if (commit("main") !== sha)
    throw Error("Run the workflow on the latest main commit");
  const releases = api(
    "releases?per_page=100",
    "--paginate",
    "--jq",
    ".[] | {tag_name,draft,prerelease} | @json",
  )
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const { majorTag } = plan(tag, sha, [], undefined);
  const refs = (prefix) => JSON.parse(api("git/matching-refs/tags/" + prefix));
  const tags = refs(majorTag);
  const has = (name) => tags.some((t) => t.ref === "refs/tags/" + name);
  const existing = releases.find((r) => r.tag_name === tag);
  if (existing) existing.sha = commit(tag);
  if (!existing && has(tag))
    throw Error("Version tag already exists without a release");
  const current = has(majorTag) ? commit(majorTag) : undefined;
  const { create, update } = plan(tag, sha, releases, current);
  if (
    current &&
    update &&
    api("compare/" + current + "..." + sha, "--jq", ".status") !== "ahead"
  )
    throw Error("Refusing to move the major tag backwards or across histories");
  if (create)
    gh(
      "release",
      "create",
      tag,
      "--repo",
      repo,
      "--target",
      sha,
      "--generate-notes",
    );
  if (commit(tag) !== sha)
    throw Error("Published tag does not match the tested commit");
  if (update) {
    if (current)
      api(
        "git/refs/tags/" + majorTag,
        "-X",
        "PATCH",
        "-f",
        "sha=" + sha,
        "-F",
        "force=false",
      );
    else
      api(
        "git/refs",
        "-X",
        "POST",
        "-f",
        "ref=refs/tags/" + majorTag,
        "-f",
        "sha=" + sha,
      );
  }
  if (commit(majorTag) !== sha) throw Error("Major tag verification failed");
  console.log(tag + " and " + majorTag + " point to " + sha);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  release();
