export interface Pull {
  number: number;
  head: { sha: string; repo: { full_name: string } | null };
  html_url: string;
}
export async function publish(
  pr: Pull,
  title: string,
  body: string,
  artifact: boolean,
  comment: boolean,
  token: string,
) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (
    !repo ||
    pr.head.repo?.full_name !== repo ||
    process.env.GITHUB_ACTOR === "dependabot[bot]"
  )
    return;
  if (!token) throw Error("Publishing requires a GitHub token");
  const root =
    (process.env.GITHUB_API_URL ?? "https://api.github.com") + "/repos/" + repo;
  async function request(path: string, method = "GET", payload?: object) {
    const response = await fetch(root + path, {
      method,
      redirect: "error",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (!response.ok)
      throw Error("GitHub API returned HTTP " + response.status);
    return response.json();
  }
  let url;
  if (artifact) {
    const result = await request(
      "/pulls/" + pr.number + "/artifacts/" + encodeURIComponent(title),
      "PUT",
      { type: "generic", body, commit_oid: pr.head.sha },
    );
    if (!Number.isSafeInteger(result.number))
      throw Error("Missing artifact number");
    url = pr.html_url + "/artifacts/" + result.number;
  }
  if (comment) {
    const marker =
      "<!-- quality-report:" + Buffer.from(title).toString("hex") + " -->";
    const payload = { body: marker + "\n## " + title + "\n\n" + body };
    const path = "/issues/" + pr.number + "/comments";
    for (let page = 1; page <= 100; page++) {
      const comments = await request(path + "?per_page=100&page=" + page);
      const found = comments.find(
        (c: { user: { login: string }; body: string }) =>
          c.user.login === "github-actions[bot]" && c.body.startsWith(marker),
      );
      if (found) {
        await request("/issues/comments/" + found.id, "PATCH", payload);
        break;
      }
      if (comments.length < 100) {
        await request(path, "POST", payload);
        break;
      }
      if (page === 100) throw Error("Too many comments to locate report");
    }
  }
  return url;
}
