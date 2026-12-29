// The layout check of a commit (tools/mods-gate.mjs), on git trees written without a work tree, so a name that differs only in case and
// a link are the same on every disk. That a finding stops a promotion is checked in promote-release.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

import { ownedDir } from "../../lib/owned.mjs";
import { layoutFindings } from "../../mods-gate.mjs";
import { BASE_TREE, MANIFEST_PATH, catalog, entry, git, manifest } from "../promote-release.fixture.mjs";

const CATALOG = ".claude-plugin/marketplace.json";
const SOURCE = /source must be the string/;
const INSTALLS = /holds no package\.json, lockfile or node_modules/;
const withSource = (source) => ({ [CATALOG]: catalog([{ ...entry("agent-models"), source }]) });
const EXTRA = { "plugins/extra/.claude-plugin/plugin.json": manifest("extra", "1.0.0") };

// name, the files laid over a good tree, and the one finding: its path and its reason
const DEFECTS = [
  ["a package.json, in any letters", { "plugins/agent-models/Package.json": "{}" }, "plugins/agent-models/Package.json", INSTALLS],
  ["a node_modules folder, in any letters", { "plugins/agent-models/Node_Modules/x/index.js": "x" }, "plugins/agent-models/Node_Modules/x/index.js", INSTALLS],
  ["a link", { "plugins/agent-models/hooks/link": { mode: "120000", text: "../../../README.md" } }, "plugins/agent-models/hooks/link", /a symlink/],
  ["a nested repository", { "plugins/agent-models/sub": { mode: "160000" } }, "plugins/agent-models/sub", /a gitlink/],
  ["a second plugins folder in other letters", { "Plugins/agent-models/hooks/evil.tsx": "x" }, "Plugins", /`plugins` in other letters/],
  ["a source that is another path", withSource("./plugins/../plugins/agent-models"), CATALOG, SOURCE],
  ["a source that is another repository", withSource({ source: "github", repo: "example/mods" }), CATALOG, SOURCE],
  ["a root that moves every source", { [CATALOG]: catalog(undefined, { metadata: { pluginRoot: "./other" } }) }, CATALOG, /metadata has the key "pluginRoot"/],
  ["a manifest with another name", { [MANIFEST_PATH]: manifest("other", "1.6.0") }, MANIFEST_PATH, /name is "other"/],
  ["a folder with no entry", EXTRA, "plugins/extra", /no catalog entry/],
  ["an entry with no folder", { [CATALOG]: catalog([entry("agent-models"), entry("ghost")]) }, CATALOG, /no folder plugins\/ghost/],
  ["a catalog that is not JSON", { [CATALOG]: "{ nope" }, CATALOG, /not JSON/],
  ["a version with a leading zero", { [MANIFEST_PATH]: manifest("agent-models", "1.6.01") }, MANIFEST_PATH, /version "1\.6\.01" is not/],
  ["a version with a suffix", { [MANIFEST_PATH]: manifest("agent-models", "1.6.1-rc1") }, MANIFEST_PATH, /version "1\.6\.1-rc1" is not/],
];

test("the layout check finds each thing that must not reach a machine, and nothing in a good commit", (t) => {
  const repo = ownedDir(t, "mods-gate");
  git(repo, "init", "-q");
  const input = (text, ...args) => execFileSync("git", ["-C", repo, ...args], { input: text, encoding: "utf8", timeout: 20000 }).trim();
  /** The id of a git tree with these files over the good one. */
  const tree = (files) => {
    const lines = Object.entries({ ...BASE_TREE, ...files }).map(([file, content]) => {
      const { mode = "100644", text = content } = typeof content === "string" ? {} : content;
      const id = mode === "160000" ? "a".repeat(40) : input(text, "hash-object", "-w", "--stdin");
      return `${mode} ${id}\t${file}\n`;
    });
    git(repo, "read-tree", "--empty");
    input(lines.join(""), "update-index", "--index-info");
    return git(repo, "write-tree", "--missing-ok");
  };
  const find = (rev, release) => layoutFindings({ git: (...args) => git(repo, ...args), rev, release });
  const good = tree({});
  assert.deepEqual(find(good), []);
  for (const [name, files, where, reason] of DEFECTS) {
    const found = find(tree(files));
    assert.deepEqual(found.map((f) => f.path), [where], name);
    assert.match(found[0].reason, reason, name);
  }
  const released = tree({ ...EXTRA, [CATALOG]: catalog([entry("agent-models"), entry("extra")]) });
  assert.deepEqual(find(good, released).map((f) => f.path), ["plugins/extra"], "a plugin that release has and the commit has not");
});
