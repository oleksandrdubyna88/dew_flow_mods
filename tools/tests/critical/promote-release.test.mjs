// The release gate (tools/promote-release.mjs) against real git repositories in a temp folder. What the gate lets through runs on every
// machine with the owner's permissions, so each refusal is checked on the remote: no ref moved.
import { test } from "node:test";
import assert from "node:assert/strict";

import { EXIT, RELEASE_REF, ciRunsFor, judgeRuns } from "../../promote-release.mjs";
import { changedTo, ciRun, runsQuery, scene } from "../promote-release.fixture.mjs";

/** Promotes `named` and checks that it was refused for this reason and that the remote is as it was. */
function refuses(s, named, code, headline) {
  const before = s.refs();
  const r = s.promote(named);
  assert.equal(r.code, code, r.out);
  assert.ok(r.out.includes(` — ${headline}\n`), `${headline}: ${r.out}`);
  assert.deepEqual(s.refs(), before, `${headline}: no ref moved`);
}

test("a branch name or a short sha is refused: it could name another commit when the owner approves", (t) => {
  const s = scene(t);
  s.github({ runs: [ciRun(s.second)] });
  for (const named of ["main", s.second.slice(0, 39)]) refuses(s, named, EXIT.REFUSED, "NOT A SHA");
});

test("a commit that never merged into main is refused, also with a green ci run of its own", (t) => {
  const s = scene(t);
  s.github({ runs: [ciRun(s.topic)] });
  refuses(s, s.topic, EXIT.REFUSED, "NOT ON MAIN");
});

test("release never goes back to an older commit of main", (t) => {
  const s = scene(t);
  s.release(s.second);
  s.github({ runs: [ciRun(s.first)] });
  refuses(s, s.first, EXIT.REFUSED, "NOT A FORWARD MOVE");
});

test("a commit with no proof of a green ci run is refused", (t) => {
  const s = scene(t);
  s.release(s.first);
  for (const [answer, code, headline] of [
    [{ runs: [ciRun(s.second, { conclusion: "failure" })] }, EXIT.REFUSED, "CI NOT GREEN"],
    [{ runs: [] }, EXIT.REFUSED, "NO CI RUN"],
    [{ error: "gh: Bad credentials (HTTP 401)" }, EXIT.UNDECIDED, "GITHUB NOT ASKED"],
  ]) {
    s.github(answer);
    refuses(s, s.second, code, headline);
  }
});

test("a commit with a finding of the layout check is refused", (t) => {
  const s = scene(t);
  s.release(s.second);
  const sha = s.advance({ ...changedTo("1.6.1"), "plugins/agent-models/package.json": "{}\n" });
  s.github({ runs: [ciRun(sha)] });
  refuses(s, sha, EXIT.REFUSED, "LAYOUT");
});

test("a plugin that changed is refused when its version did not go up", (t) => {
  for (const [released, files] of [
    ["1.6.1", { "plugins/agent-models/tests/limits.test.tsx": "changed\n" }], // the same version; a test file ships too
    ["1.10.0", changedTo("1.9.0")], // lower, but higher when compared as text
  ]) {
    const s = scene(t);
    s.release(s.advance(changedTo(released)));
    const sha = s.advance(files);
    s.github({ runs: [ciRun(sha)] });
    refuses(s, sha, EXIT.REFUSED, "VERSION NOT RAISED");
  }
});

test("a promotion moves release and creates the tag of the raised version, and nothing else; a dry run moves nothing", (t) => {
  const s = scene(t);
  s.release(s.advance(changedTo("1.9.0")));
  const sha = s.advance(changedTo("1.10.0"));
  s.github({ runs: [ciRun(sha)] });
  const before = s.refs();

  const dry = s.promote(sha, "--dry-run");
  assert.equal(dry.code, EXIT.PROMOTED, dry.out);
  assert.deepEqual(s.refs(), before);

  const real = s.promote(sha);
  assert.equal(real.code, EXIT.PROMOTED, real.out);
  assert.deepEqual(s.refs(), { ...before, [RELEASE_REF]: sha, "refs/tags/agent-models--v1.10.0": sha });
  assert.deepEqual(s.asked(), [runsQuery(sha), runsQuery(sha)], "both runs asked GitHub about this sha");
});

test("only a run of ci for this sha, from a push to main, counts as proof", () => {
  const sha = "a".repeat(40);
  const runs = [
    ciRun(sha, { id: 1 }),
    ciRun(sha, { id: 2, event: "pull_request" }),
    ciRun(sha, { id: 3, event: "workflow_dispatch" }),
    ciRun(sha, { id: 4, head_branch: "topic" }),
    ciRun(sha, { id: 5, name: "other", path: ".github/workflows/other.yml" }),
    ciRun("b".repeat(40), { id: 6 }),
  ];
  const kept = ciRunsFor(JSON.stringify({ total_count: runs.length, workflow_runs: runs }), sha).runs;
  assert.deepEqual(kept.map((r) => r.id), [1]);
});

test("every ci run of the commit must be finished and green, and there must be one", () => {
  const sha = "a".repeat(40);
  const green = ciRun(sha);
  for (const [name, runs, headline] of [
    ["none", [], "NO CI RUN"],
    ["one still runs", [green, ciRun(sha, { status: "in_progress", conclusion: null })], "CI NOT FINISHED"],
    ["one failed beside a green one", [green, ciRun(sha, { conclusion: "failure" })], "CI NOT GREEN"],
    ["cancelled", [ciRun(sha, { conclusion: "cancelled" })], "CI NOT GREEN"],
  ]) {
    const verdict = judgeRuns(runs, sha, "example/mods");
    assert.deepEqual([verdict.ok, verdict.headline], [false, headline], name);
  }
  assert.equal(judgeRuns([green, green], sha, "example/mods").ok, true);
});
