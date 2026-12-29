// What the tests of the release gate share: a bare remote as it is on a promotion day, a checkout of it as the workflow makes one, and
// GitHub as a scripted function.
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { ownedDir } from "../lib/owned.mjs";
import { RELEASE_REF } from "../promote-release.mjs";

const TOOL = new URL("../promote-release.mjs", import.meta.url).href;

export const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] }).trim();

// ── the tree of a commit: one catalog, one plugin ──
export const MANIFEST_PATH = "plugins/agent-models/.claude-plugin/plugin.json";
export const manifest = (name, version) => `${JSON.stringify({ name, version }, null, 2)}\n`;
export const entry = (name) => ({ name, source: `./plugins/${name}`, description: `the ${name} mod` });
export const catalog = (plugins = [entry("agent-models")], extra = {}) =>
  `${JSON.stringify({ name: "dew-flow-mods", owner: { name: "owner" }, metadata: { description: "mods" }, plugins, ...extra }, null, 2)}\n`;
export const BASE_TREE = {
  "README.md": "a stub\n",
  ".claude-plugin/marketplace.json": catalog(),
  [MANIFEST_PATH]: manifest("agent-models", "1.6.0"),
  "plugins/agent-models/hooks/limits.tsx": "export const a = 1;\n",
  "plugins/agent-models/tests/limits.test.tsx": "test\n",
};
/** The files that raise (or lower) the plugin's version and change a hook. */
export const changedTo = (version) => ({ [MANIFEST_PATH]: manifest("agent-models", version), "plugins/agent-models/hooks/limits.tsx": `export const a = "${version}";\n` });

function commit(work, message, files) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(work, rel)), { recursive: true });
    fs.writeFileSync(path.join(work, rel), text);
  }
  git(work, "add", "-A");
  git(work, "-c", "user.name=Release test", "-c", "user.email=release@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "-m", message);
  return git(work, "rev-parse", "HEAD");
}

/** A `ci` run as GitHub lists it: green, of a push to main. */
export const ciRun = (sha, over = {}) => ({
  id: 4242, name: "ci", path: ".github/workflows/ci.yml", head_sha: sha, head_branch: "main", event: "push", status: "completed", conclusion: "success", ...over,
});
/** The one question the gate asks GitHub about a sha. */
export const runsQuery = (sha) => ["api", `repos/example/mods/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100&page=1`];

// The entry a case starts instead of the tool: the tool's own `main` in a real process with real git, and `gh` as a function. In
// production nothing in the environment can replace `gh`.
const ENTRY = `
import * as fs from "node:fs";
import { main } from ${JSON.stringify(TOOL)};
const gh = async (...args) => {
  fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(args) + "\\n");
  const answer = JSON.parse(fs.readFileSync(process.env.FAKE_GH_ANSWER, "utf8"));
  if (answer.error !== undefined) throw new Error(answer.error);
  return JSON.stringify({ total_count: answer.runs.length, workflow_runs: answer.runs });
};
process.exitCode = await main(process.argv.slice(2), process.env, console.log, console.error, gh);
`;

/** main two commits deep (`first`, `second`), and `topic`, one commit past main that never merged. There is no release yet. */
export function scene(t) {
  const root = ownedDir(t, "promote-release");
  const remote = path.join(root, "mods.git");
  execFileSync("git", ["init", "-q", "--bare", "--initial-branch=main", remote], { timeout: 20000 });
  const work = path.join(root, "work");
  execFileSync("git", ["clone", "-q", remote, work], { timeout: 20000, stdio: "ignore" });
  const first = commit(work, "first", BASE_TREE);
  const second = commit(work, "second", { "README.md": "a stub, written since\n" });
  git(work, "checkout", "-q", "-b", "topic");
  const topic = commit(work, "never merged", { "topic.txt": "topic\n" });
  git(work, "checkout", "-q", "main");
  git(work, "push", "-q", "origin", "main", "topic");
  const runner = path.join(root, "runner");
  execFileSync("git", ["clone", "-q", remote, runner], { timeout: 20000 });

  const entryFile = path.join(root, "entry.mjs");
  const answer = path.join(root, "gh-answer.json");
  const log = path.join(root, "gh-calls.log");
  fs.writeFileSync(entryFile, ENTRY);
  fs.writeFileSync(log, "");
  const env = { ...process.env, GITHUB_REPOSITORY: "example/mods", FAKE_GH_ANSWER: answer, FAKE_GH_LOG: log };
  return {
    remote, first, second, topic,
    /** What GitHub answers from now on: `{ runs }` or `{ error }`. */
    github: (spec) => fs.writeFileSync(answer, JSON.stringify(spec)),
    asked: () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    release: (sha) => git(work, "push", "-q", "origin", `${sha}:${RELEASE_REF}`),
    /** One more commit on main; its sha. */
    advance(files) {
      const sha = commit(work, "written later", files);
      git(work, "push", "-q", "origin", "main");
      return sha;
    },
    /** Every ref of the remote with its sha. */
    refs: () => Object.fromEntries(git(work, "ls-remote", "--refs", remote).split("\n").map((line) => line.split("\t").reverse())),
    promote(...args) {
      const r = spawnSync(process.execPath, [entryFile, ...args], { cwd: runner, encoding: "utf8", timeout: 60000, env });
      return { code: r.status, out: `${r.stdout}${r.stderr}` };
    },
  };
}
