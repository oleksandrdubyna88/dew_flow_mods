// T1 (agent-models 1.14.0, research/PLAN_agent_models_1_14_0.md): the shared write of plugins/agent-models/hooks/keys-store.ts
// (`sh` with `umask 007`, a temp file, `chmod 660`, `mv`) run by two real OS users in one setgid 2770 folder: each reads and
// replaces the other's file, and no temp file is left. It runs in CI only (process.env.CI and passwordless sudo, to make the second
// user); on a person's machine it is skipped and never calls sudo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const STORE = fs.readFileSync(path.join(HERE, '..', 'plugins', 'agent-models', 'hooks', 'keys-store.ts'), 'utf8')
const LINE = /export const SHARED_WRITE = '([^']+)'/.exec(STORE)?.[1]

test('T1 the shared write line is in keys-store.ts', () => {
  assert.ok(LINE !== undefined && LINE.includes('umask 007') && LINE.includes('chmod 660') && LINE.includes('mv -f'))
})

const isCi = process.env.CI === 'true' && process.platform === 'linux' && spawnSync('sudo', ['-n', 'true']).status === 0

test('T1 two real users replace each other\'s state files in a 2770 folder (CI only)', { skip: isCi ? false : 'needs CI and passwordless sudo to make a second user' }, () => {
  const sh = (...args) => {
    const r = spawnSync('sudo', ['-n', ...args], { encoding: 'utf8' })
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`)
    return r
  }
  const group = 'amkeys'
  const other = 'amkeys2'
  const me = os.userInfo().username
  spawnSync('sudo', ['-n', 'groupadd', '-f', group])
  if (spawnSync('id', [other]).status !== 0) sh('useradd', '-M', '-N', '-g', group, other)
  sh('usermod', '-a', '-G', group, me)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-'))
  fs.chmodSync(root, 0o755)
  const state = path.join(root, 'state')
  sh('mkdir', '-m', '2770', state)
  sh('chgrp', group, state)
  const write = (user, file, text) => {
    const r = spawnSync('sudo', ['-n', '-u', user, '-g', group, 'sh', '-c', LINE, 'sh', path.join(state, file)], { input: text, encoding: 'utf8' })
    assert.equal(r.status, 0, `${user} writes ${file}: ${r.stderr}`)
  }
  const read = (user, file) => sh('-u', user, 'cat', path.join(state, file)).stdout
  write(me, 'reading.k1.json', '{"by":"me"}')
  assert.equal(read(other, 'reading.k1.json'), '{"by":"me"}')
  write(other, 'reading.k1.json', '{"by":"other"}')
  assert.equal(read(me, 'reading.k1.json'), '{"by":"other"}')
  write(me, 'reading.k1.json', '{"by":"me again"}')
  assert.equal(read(other, 'reading.k1.json'), '{"by":"me again"}')
  sh('-u', other, '-g', group, 'rm', '-f', '--', path.join(state, 'reading.k1.json')) // a dead entry of another user is removed
  const left = sh('ls', '-A', state).stdout.trim()
  assert.equal(left, '', 'no temp file is left')
})
