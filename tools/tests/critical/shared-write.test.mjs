// The shared write line of plugins/agent-models/hooks/keys-store.ts, run by two real OS users in one setgid folder (mode 2770). It
// makes a second user with sudo, so it runs only in CI; there a missing sudo is a failure. On a person's machine it never calls sudo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const STORE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../plugins/agent-models/hooks/keys-store.ts')

test('two users of the shared keys folder read, replace and remove each other\'s state files', { skip: process.env.CI === 'true' ? false : 'makes a second OS user: CI only' }, () => {
  const line = /export const SHARED_WRITE = '([^']+)'/.exec(fs.readFileSync(STORE, 'utf8'))?.[1]
  assert.ok(line, 'SHARED_WRITE was not found in keys-store.ts')
  const sudo = (args, input) => {
    const r = spawnSync('sudo', ['-n', ...args], { input, encoding: 'utf8' })
    assert.equal(r.status, 0, `sudo ${args.join(' ')}: ${r.error?.message ?? r.stderr}`)
    return r.stdout
  }
  const group = 'amkeys'
  const other = 'amkeys2'
  const me = os.userInfo().username
  sudo(['groupadd', '-f', group])
  if (spawnSync('id', [other]).status !== 0) sudo(['useradd', '-M', '-N', '-g', group, other])
  sudo(['usermod', '-a', '-G', group, me])
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-'))
  fs.chmodSync(root, 0o755)
  const state = path.join(root, 'state')
  sudo(['mkdir', '-m', '2770', state])
  sudo(['chgrp', group, state])
  const file = path.join(state, 'reading.k1.json')
  const write = (user, text) => sudo(['-u', user, '-g', group, 'sh', '-c', line, 'sh', file], text)
  const read = user => sudo(['-u', user, 'cat', file])
  for (const [writer, reader, text] of [[me, other, '{"by":"me"}'], [other, me, '{"by":"other"}'], [me, other, '{"by":"me again"}']]) {
    write(writer, text)
    assert.equal(read(reader), text)
  }
  sudo(['-u', other, '-g', group, 'rm', '-f', '--', file])
  assert.equal(sudo(['ls', '-A', state]), '', 'the other user removed the file, and no temp file is left')
})
