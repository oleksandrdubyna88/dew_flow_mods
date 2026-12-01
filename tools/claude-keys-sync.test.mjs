// K13 (agent-models 1.11.0, research/PLAN_agent_models_1_11_0.md): plugins/agent-models/bin/claude-keys-sync.sh with a fake `creds`
// and a temp folder for ~/.config/claude-tokens. The script writes the keys file as tmp + rename with mode 0600, prints the labels
// only, and leaves the old file when the read fails.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, '..', 'plugins', 'agent-models', 'bin', 'claude-keys-sync.sh')

const world = (answer, { hasKey = true } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'keys-sync-'))
  const dir = path.join(root, 'tokens')
  const bin = path.join(root, 'bin')
  fs.mkdirSync(dir, { recursive: true })
  fs.mkdirSync(bin)
  if (hasKey) fs.writeFileSync(path.join(dir, 'key'), 'code-access-key', { mode: 0o600 })
  // The fake creds: checks the key on stdin, then prints the vault entry (or fails).
  fs.writeFileSync(path.join(bin, 'creds'), `#!/bin/sh\nread k\n[ "$k" = code-access-key ] || { echo "bad key" >&2; exit 1; }\n${answer}\n`, { mode: 0o755 })
  const run = (extra = {}) => spawnSync('bash', [SCRIPT], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, CLAUDE_TOKENS_DIR: dir, ...extra }, encoding: 'utf8' })
  return { root, dir, run }
}

const ENTRY = JSON.stringify({ tokens: [{ label: 'a', account: 'a@example.com', token: ' tok-a ' }, { label: 'b', token: 'tok-b' }] })

test('K13 sync writes the keys file 0600 with trimmed tokens and prints only the labels', () => {
  const w = world(`cat <<'JSON'\n${ENTRY}\nJSON`)
  const r = w.run()
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout.trim(), `synced 2 keys into ${w.dir}: a, b`)
  assert.ok(!r.stdout.includes('tok-'), 'no token in the output')
  const file = path.join(w.dir, 'keys.json')
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [
    { label: 'a', account: 'a@example.com', token: 'tok-a' },
    { label: 'b', account: '', token: 'tok-b' },
  ])
  assert.deepEqual(fs.readdirSync(w.dir).sort(), ['key', 'keys.json'], 'no temp file is left')
})

test('K13 a refused read leaves the old file as it was, and says why', () => {
  const w = world('echo "vault locked" >&2; exit 1')
  fs.writeFileSync(path.join(w.dir, 'keys.json'), '[{"label":"old","token":"t"}]\n', { mode: 0o600 })
  const r = w.run()
  assert.equal(r.status, 2)
  assert.match(r.stderr, /creds could not read the entry/)
  assert.equal(fs.readFileSync(path.join(w.dir, 'keys.json'), 'utf8'), '[{"label":"old","token":"t"}]\n')
})

test('K13 no vault key, or an entry with no key, writes nothing', () => {
  const noKey = world('echo "[]"', { hasKey: false })
  const r1 = noKey.run()
  assert.equal(r1.status, 2)
  assert.match(r1.stderr, /no vault key/)
  const empty = world(`echo '{"tokens": []}'`)
  const r2 = empty.run()
  assert.equal(r2.status, 2)
  assert.match(r2.stderr, /holds no key/)
  assert.ok(!fs.existsSync(path.join(empty.dir, 'keys.json')))
})

test('K25 1.14.0: into the shared folder (CLAUDE_KEYS_OUT) the keys file is 0660 for the group; the vault key stays personal; a folder the user cannot write is refused', () => {
  const w = world(`cat <<'JSON'\n${ENTRY}\nJSON`)
  const shared = path.join(w.root, 'shared')
  fs.mkdirSync(shared, { mode: 0o2770 })
  const r = w.run({ CLAUDE_KEYS_OUT: shared })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.statSync(path.join(shared, 'keys.json')).mode & 0o777, 0o660)
  assert.deepEqual(fs.readdirSync(shared), ['keys.json'], 'no temp file is left')
  assert.ok(!fs.existsSync(path.join(w.dir, 'keys.json')), 'the personal file is not written')
  assert.ok(!fs.existsSync(path.join(shared, 'key')), 'the vault key never goes to the shared folder')
  const ro = path.join(w.root, 'readonly')
  fs.mkdirSync(ro, { mode: 0o555 })
  const r2 = w.run({ CLAUDE_KEYS_OUT: ro })
  if (process.getuid?.() !== 0) {
    assert.equal(r2.status, 2)
    assert.match(r2.stderr, /cannot write .*the shared keys folder/)
  }
})
