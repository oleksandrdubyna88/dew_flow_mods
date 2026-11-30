// U2 (agent-models 1.13.1, todo/PLAN_agent_models_1_13_1.md): plugins/agent-models/bin/claude-run-setup.sh against rc files in a
// temp folder, read back by a real bash. Never the person's own rc file or PATH.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SETUP = path.join(HERE, '..', 'plugins', 'agent-models', 'bin', 'claude-run-setup.sh')
const ENV = { PATH: '/usr/bin:/bin', HOME: '/nonexistent' }

const world = (starterName = 'claude-run.sh') => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-run-setup-'))
  const dir = path.join(root, starterName.includes('/') ? path.dirname(starterName) : '')
  fs.mkdirSync(dir, { recursive: true })
  const starter = path.join(root, starterName)
  fs.writeFileSync(starter, '#!/usr/bin/env bash\necho "starter $*"\n', { mode: 0o755 })
  const rc = path.join(root, 'bashrc')
  const setup = (rcPath = rc, script = starter) => spawnSync('bash', [SETUP, rcPath, script], { env: ENV, encoding: 'utf8' })
  // A fresh shell that reads the rc file and runs `claude a b`: the alias must reach the starter with the arguments.
  const claude = (rcPath = rc) => spawnSync('bash', ['-c', `shopt -s expand_aliases; source ${JSON.stringify(rcPath)}\nclaude a b`], { env: ENV, encoding: 'utf8' })
  return { root, rc, starter, setup, claude }
}

test('U2 added after a backup; the old lines stay; a fresh shell runs the starter through the alias', () => {
  const w = world()
  fs.writeFileSync(w.rc, 'export X=1\nalias ll="ls -l"') // no newline at the end
  const r = w.setup()
  assert.equal(r.stdout.trim(), 'added', r.stderr)
  assert.equal(fs.readFileSync(`${w.rc}.agent-models-backup`, 'utf8'), 'export X=1\nalias ll="ls -l"')
  const text = fs.readFileSync(w.rc, 'utf8')
  assert.ok(text.startsWith('export X=1\nalias ll="ls -l"\n# >>> agent-models claude-run'), text)
  assert.equal(w.claude().stdout.trim(), 'starter a b')
})

test('U2 a second run says already and writes nothing; a missing rc file is created', () => {
  const w = world()
  assert.equal(w.setup().stdout.trim(), 'added')
  assert.ok(!fs.existsSync(`${w.rc}.agent-models-backup`), 'no backup of a file that was not there')
  const before = fs.readFileSync(w.rc, 'utf8')
  assert.equal(w.setup().stdout.trim(), 'already')
  assert.equal(fs.readFileSync(w.rc, 'utf8'), before)
})

test('U2 a path with spaces, quotes, $ and $( ) is one safe word: nothing runs, the alias reaches it', () => {
  const w = world(`a b/it's "x" $HOME $(touch PWNED)/claude-run.sh`)
  assert.equal(w.setup().stdout.trim(), 'added', 'setup')
  const r = w.claude()
  assert.equal(r.stdout.trim(), 'starter a b', r.stderr)
  assert.ok(!fs.existsSync(path.join(w.root, 'PWNED')) && !fs.existsSync('PWNED'), 'no command ran')
})

test('U2 an old block with another path is replaced (backup first); a symlinked rc file stays a symlink', () => {
  const w = world()
  const real = path.join(w.root, 'dotfiles-bashrc')
  fs.writeFileSync(real, 'export A=1\n')
  fs.symlinkSync(real, w.rc)
  const old = path.join(w.root, 'old-claude-run.sh')
  fs.writeFileSync(old, '#!/usr/bin/env bash\necho old\n', { mode: 0o755 })
  assert.equal(w.setup(w.rc, old).stdout.trim(), 'added')
  fs.appendFileSync(real, 'export B=2\n')
  const r = w.setup()
  assert.equal(r.stdout.trim(), 'updated', r.stderr)
  assert.ok(fs.lstatSync(w.rc).isSymbolicLink(), 'still a symlink')
  const text = fs.readFileSync(real, 'utf8')
  assert.equal(text.split('# >>> agent-models').length, 2, 'one block')
  assert.ok(text.includes('export B=2') && !text.includes('old-claude-run'), text)
  assert.equal(w.claude().stdout.trim(), 'starter a b')
})

test('U2 a missing starter or wrong arguments: no change', () => {
  const w = world()
  fs.writeFileSync(w.rc, 'export X=1\n')
  const r = w.setup(w.rc, path.join(w.root, 'none.sh'))
  assert.equal(r.status, 1)
  assert.equal(fs.readFileSync(w.rc, 'utf8'), 'export X=1\n')
  assert.equal(spawnSync('bash', [SETUP, w.rc], { env: ENV }).status, 2)
})
