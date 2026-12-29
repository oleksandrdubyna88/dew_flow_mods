// plugins/agent-models/bin/claude-run-setup.sh against rc files in a temp folder, read back by a real bash. Never the person's
// own rc file or PATH.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { ownedDir } from '../../lib/owned.mjs'

const SETUP = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../plugins/agent-models/bin/claude-run-setup.sh')

const world = (t, starterName = 'claude-run.sh') => {
  const root = ownedDir(t, 'claude-run-setup')
  const options = { cwd: root, env: { PATH: '/usr/bin:/bin', HOME: '/nonexistent' }, encoding: 'utf8' }
  const starter = path.join(root, starterName)
  fs.mkdirSync(path.dirname(starter), { recursive: true })
  fs.writeFileSync(starter, 'echo "starter $*"\n')
  const rc = path.join(root, 'bashrc')
  const setup = (script = starter) => spawnSync('bash', [SETUP, rc, script], options)
  /** What a fresh shell that reads the rc file prints for `claude a b`. */
  const claude = () => spawnSync('bash', ['-c', 'shopt -s expand_aliases; source ./bashrc\nclaude a b'], options).stdout.trim()
  return { root, rc, backup: `${rc}.agent-models-backup`, setup, claude }
}

test('set up keeps the old lines and a backup, `claude` then runs the starter by its exact path, and a second set up changes nothing', t => {
  const w = world(t, `a b/it's "x" $HOME $(touch PWNED)/claude-run.sh`)
  const old = 'export X=1\nalias ll="ls -l"' // no line end
  fs.writeFileSync(w.rc, old)
  const r = w.setup()
  assert.equal(r.stdout.trim(), 'added', r.stderr)
  assert.equal(fs.readFileSync(w.backup, 'utf8'), old)
  const text = fs.readFileSync(w.rc, 'utf8')
  assert.ok(text.startsWith(`${old}\n# >>> agent-models claude-run`), text)
  assert.equal(w.claude(), 'starter a b')
  assert.ok(!fs.existsSync(path.join(w.root, 'PWNED')), 'no part of the path ran as a command')
  assert.equal(w.setup().stdout.trim(), 'already')
  assert.equal(fs.readFileSync(w.rc, 'utf8'), text)
})

test('a new starter path replaces the old block only: the lines around it, the first backup and a linked rc file stay', t => {
  const w = world(t)
  const real = path.join(w.root, 'dotfiles-bashrc')
  fs.writeFileSync(real, 'export A=1\n')
  fs.symlinkSync(real, w.rc)
  const old = path.join(w.root, 'old-claude-run.sh')
  fs.writeFileSync(old, 'echo old\n')
  assert.equal(w.setup(old).stdout.trim(), 'added')
  fs.appendFileSync(real, 'export B=2\n')
  const r = w.setup()
  assert.equal(r.stdout.trim(), 'updated', r.stderr)
  assert.ok(fs.lstatSync(w.rc).isSymbolicLink(), 'still a link')
  const text = fs.readFileSync(real, 'utf8')
  assert.ok(text.startsWith('export A=1\nexport B=2\n# >>> agent-models'), text)
  assert.equal(text.split('# >>> agent-models').length, 2, 'one block')
  assert.equal(fs.readFileSync(w.backup, 'utf8'), 'export A=1\n', 'the file before any set up')
  assert.equal(w.claude(), 'starter a b')
})

test('a block whose end line is missing or changed is refused, and the rc file is not touched', t => {
  for (const end of ['', '# <<< agent-models claude-run <<< \n']) {
    const w = world(t)
    const text = `export A=1\n# >>> agent-models claude-run (the restart button) >>>\nalias claude='bash /old'\n${end}export AFTER=1\nalias x=y\n`
    fs.writeFileSync(w.rc, text)
    assert.equal(w.setup().status, 1)
    assert.equal(fs.readFileSync(w.rc, 'utf8'), text)
  }
})
