#!/usr/bin/env node
// run-suite.mjs: runs one of the two permanent test suites, `critical` or `additional`.
//
// A suite is a folder: tools/tests/<suite> (node) and plugins/agent-models/tests/<suite> (the engine's own runner).
// `claude plugin test` runs every test file under a plugin folder and has no filter, so the plugin is copied to a temp folder
// without the other suite. A test file that neither runner would pick up stops the run.
//
// The PowerShell tests are the files named win-*: they need Windows, and the part `windows` runs only them.
//
// usage: node tools/run-suite.mjs <critical|additional> [node|plugin|windows]   (node and plugin when none is named)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUITES = ['critical', 'additional'];
const PLUGIN = path.join('plugins', 'agent-models');
const HOMES = [path.join('tools', 'tests'), path.join(PLUGIN, 'tests')];
/** Whether a runner picks this test file up: its folder, its extension, and win-* only where the Windows job looks. */
const isRun = (f) => SUITES.some((s) => (path.dirname(f) === path.join(HOMES[0], s) && f.endsWith('.test.mjs') && !(s === 'additional' && path.basename(f).startsWith('win-')))
  || (path.dirname(f) === path.join(HOMES[1], s) && /\.test\.tsx?$/.test(f)));

const [suite, part, ...rest] = process.argv.slice(2);
if (!SUITES.includes(suite) || ![undefined, 'node', 'plugin', 'windows'].includes(part) || rest.length > 0) {
  console.error('usage: node tools/run-suite.mjs <critical|additional> [node|plugin|windows]');
  process.exit(2);
}

const stray = ['tools', 'plugins']
  .flatMap((top) => fs.readdirSync(path.join(ROOT, top), { recursive: true }).map((f) => path.join(top, f)))
  .filter((f) => /\.test\.[cm]?[jt]sx?$/.test(f) && !isRun(f));
if (stray.length > 0) {
  console.error(`run-suite: no job would run these test files. Put each in critical/ or additional/, as .test.mjs for the tools or .test.tsx for the mod; win-* only in critical/:\n  ${stray.join('\n  ')}`);
  process.exit(1);
}

/** Runs a command in the repository, its output on this terminal; true when it passed. */
const passed = (command, args, env = process.env) => spawnSync(command, args, { cwd: ROOT, env, stdio: 'inherit' }).status === 0;

function nodeTests() {
  const windows = part === 'windows';
  const dir = path.join(HOMES[0], suite);
  const files = fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.test.mjs') && f.startsWith('win-') === windows).map((f) => path.join(dir, f));
  if (files.length === 0) throw new Error(`${dir} holds no test file`); // `node --test` with no file would search on its own
  return passed(process.execPath, ['--test', ...files]);
}

function pluginTests() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'run-suite-'));
  try {
    const copy = path.join(temp, 'agent-models');
    const other = path.join(ROOT, HOMES[1], SUITES.find((s) => s !== suite));
    fs.cpSync(path.join(ROOT, PLUGIN), copy, { recursive: true, filter: (from) => from !== other });
    const claude = spawnSync(process.execPath, [path.join('tools', 'claude-bin.mjs')], { cwd: ROOT, encoding: 'utf8' });
    if (claude.status !== 0) {
      console.error(claude.stderr);
      return false;
    }
    // An empty home and no other variable: a test can reach neither a login nor the person's own settings.
    return passed(claude.stdout.trim(), ['plugin', 'test', copy], { HOME: temp, PATH: process.env.PATH, AGENT_MODELS_MOD: 'off' });
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

const results = [part !== 'plugin' && nodeTests, part !== 'node' && part !== 'windows' && pluginTests].filter(Boolean).map((run) => run());
process.exitCode = results.every(Boolean) ? 0 : 1;
