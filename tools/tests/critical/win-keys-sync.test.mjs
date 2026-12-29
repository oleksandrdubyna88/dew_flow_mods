// plugins/agent-models/bin/claude-keys-sync.ps1 with a fake `creds` and temp folders: never the person's vault or keys. In Windows
// PowerShell 5.1 only: /keys-sync always starts the script with it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { PLUGIN, SYSPATH, WINPS, lc, ps, temp } from '../../win.fixture.mjs'

const SYNC_PS1 = path.join(PLUGIN, 'bin', 'claude-keys-sync.ps1')
// It checks the vault key on stdin, then prints the vault entry, or fails.
const CREDS_CMD = [
  '@echo off',
  'set /p k=',
  'if not "%k%"=="code-access-key" goto bad',
  'if defined FAKE_FAIL goto bad',
  'type "%FAKE_VAULT%"',
  'exit /b 0',
  ':bad',
  'echo vault locked 1>&2',
  'exit /b 1',
  '',
].join('\r\n')

const world = () => {
  const root = temp('keys-sync-')
  const dir = path.join(root, 'tokens')
  const bin = path.join(root, 'bin')
  const vault = path.join(root, 'vault.json')
  fs.mkdirSync(dir)
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(dir, 'key'), 'code-access-key')
  fs.writeFileSync(path.join(bin, 'creds.cmd'), CREDS_CMD)
  const sync = (entry, env = {}) => {
    fs.writeFileSync(vault, entry)
    return ps(WINPS, SYNC_PS1, [], { env: { PATH: `${bin};${SYSPATH}`, USERPROFILE: root, CLAUDE_TOKENS_DIR: dir, FAKE_VAULT: vault, ...env } })
  }
  return { dir, file: path.join(dir, 'keys.json'), sync }
}

test('a sync writes the trimmed tokens over the old file as a JSON list, also for one key, and prints only the labels', (t) => {
  const w = world()
  // The mod's own snippets leave the console in UTF-8: Windows PowerShell 5.1 then puts a byte order mark before what it pipes to `creds`.
  const before = /\d+/.exec(spawnSync('chcp.com', { encoding: 'utf8' }).stdout)?.[0]
  t.after(() => before && spawnSync('chcp.com', [before])) // the console is shared with the other test files
  assert.equal(spawnSync('chcp.com', ['65001']).status, 0)
  for (const { entry, keys, said } of [
    {
      entry: { tokens: [{ label: 'a', account: 'a@example.com', token: ' tok-a ' }, { label: 'b', token: 'tok-b' }] },
      keys: [{ label: 'a', account: 'a@example.com', token: 'tok-a' }, { label: 'b', account: '', token: 'tok-b' }],
      said: `synced 2 keys into ${w.dir}: a, b`,
    },
    {
      entry: { deep: { more: [{ label: ' only ', token: 'tok-1', account: 'x@y' }] } },
      keys: [{ label: 'only', account: 'x@y', token: 'tok-1' }],
      said: `synced 1 keys into ${w.dir}: only`,
    },
  ]) {
    const r = w.sync(JSON.stringify(entry))
    assert.equal(r.status, 0, r.stderr)
    assert.equal(lc(r.stdout.trim()), lc(said))
    assert.ok(!r.stderr.includes('tok-'), 'no token in the messages')
    assert.deepEqual(JSON.parse(fs.readFileSync(w.file, 'utf8')), keys) // JSON.parse refuses a byte order mark
    assert.deepEqual(fs.readdirSync(w.dir).sort(), ['key', 'keys.json'], 'no temp file is left')
  }
})

test('a sync that gets no key leaves the working keys file as it was', () => {
  const old = '[{"label":"old","token":"t"}]\n'
  for (const [name, entry, env] of [
    ['the vault is locked', '{"tokens": [{"label": "a", "token": "t"}]}', { FAKE_FAIL: '1' }],
    ['the entry holds no key', '{"tokens": []}', {}],
    ['the entry is not JSON', 'this is not json', {}],
  ]) {
    const w = world()
    fs.writeFileSync(w.file, old)
    assert.equal(w.sync(entry, env).status, 2, name)
    assert.equal(fs.readFileSync(w.file, 'utf8'), old, name)
  }
})
