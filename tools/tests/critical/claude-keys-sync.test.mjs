// plugins/agent-models/bin/claude-keys-sync.sh with a fake `creds` and temp folders: never the person's vault or keys.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { ownedDir } from '../../lib/owned.mjs'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../plugins/agent-models/bin/claude-keys-sync.sh')

/** The fake creds checks the vault key on stdin, then runs `answer` (it prints the vault entry, or fails). */
const world = (t, answer) => {
  const root = ownedDir(t, 'keys-sync')
  const personal = path.join(root, 'tokens')
  const shared = path.join(root, 'shared')
  const bin = path.join(root, 'bin')
  for (const dir of [personal, shared, bin]) fs.mkdirSync(dir)
  fs.writeFileSync(path.join(personal, 'key'), 'code-access-key', { mode: 0o600 })
  fs.writeFileSync(path.join(bin, 'creds'), `#!/bin/sh\nread k\n[ "$k" = code-access-key ] || exit 1\n${answer}\n`, { mode: 0o755 })
  const run = (env = {}) => spawnSync('bash', [SCRIPT], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, CLAUDE_TOKENS_DIR: personal, ...env }, encoding: 'utf8' })
  return { personal, shared, run }
}

test('a sync writes the trimmed tokens with rights for the right people, and prints only the labels', t => {
  const entry = JSON.stringify({ tokens: [{ label: 'a', account: 'a@example.com', token: ' tok-a ' }, { label: 'b', token: 'tok-b' }] })
  const w = world(t, `cat <<'JSON'\n${entry}\nJSON`)
  for (const { name, env, dir, mode, files } of [
    { name: 'the personal folder: only this user', env: {}, dir: w.personal, mode: 0o600, files: ['key', 'keys.json'] },
    { name: 'the shared folder: also its group', env: { CLAUDE_KEYS_OUT: w.shared }, dir: w.shared, mode: 0o660, files: ['keys.json'] },
  ]) {
    const r = w.run(env)
    assert.equal(r.status, 0, `${name}: ${r.stderr}`)
    assert.equal(r.stdout.trim(), `synced 2 keys into ${dir}: a, b`, name)
    assert.ok(!r.stderr.includes('tok-'), `${name}: no token in the messages`)
    const file = path.join(dir, 'keys.json')
    assert.equal((fs.statSync(file).mode & 0o777).toString(8), mode.toString(8), name)
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [
      { label: 'a', account: 'a@example.com', token: 'tok-a' },
      { label: 'b', account: '', token: 'tok-b' },
    ], name)
    assert.deepEqual(fs.readdirSync(dir).sort(), files, `${name}: no temp file is left`)
  }
})

test('a sync that gets no key leaves the working keys file as it was', t => {
  const old = '[{"label":"old","token":"t"}]\n'
  for (const [name, answer] of [
    ['the vault is locked', 'echo "vault locked" >&2; exit 1'],
    ['the entry holds no key', `echo '{"tokens": []}'`],
    ['the entry is not JSON', 'echo "this is not json"'],
  ]) {
    const w = world(t, answer)
    const file = path.join(w.personal, 'keys.json')
    fs.writeFileSync(file, old, { mode: 0o600 })
    assert.equal(w.run().status, 2, name)
    assert.equal(fs.readFileSync(file, 'utf8'), old, name)
  }
})
