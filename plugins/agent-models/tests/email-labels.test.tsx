// EL1-EL3 (1.16.1, research/PLAN_agent_models_1_16_1.md): a key named by an email can be a relogin target, the starter's key login with
// that name is taken, and the one label rule still keeps names that cannot stand in a file name out.
import { expect, test } from 'claude-code/testing'

import { isFileLabel } from '../hooks/keys-store'
import { pressRelogin, reloginReason } from '../hooks/relogin'
import { currentRestart } from '../hooks/restart'
import type { KeyRowView } from '../types'
import { fresh, KEYS_FILE, markerOf, worldOf } from './relogin-fixtures'

const EMAIL = 'one.two@example.com'
const KEYS = [{ label: EMAIL, account: EMAIL, token: 'tok-mail' }, { label: 'k4', account: 'b@x', token: 'tok-four' }]
const row = (label: string): KeyRowView => ({ label, account: '', text: '', count: 0, isDim: false, isCurrent: false, isProbing: false })

test('EL1 the label rule takes an email and still refuses names that cannot be a file name or an argument', () => {
  for (const ok of [EMAIL, 'x+y@z.com', 'oleksandr.dubyna4@orgmeter.com', 'k1', '200usd']) expect(isFileLabel(ok)).toBe(true)
  for (const bad of ['my key', '../x', 'a/b', 'a\\b', '-x', '@x', '.x', 'a"b', 'a\nb', '', 'a'.repeat(65)]) expect(isFileLabel(bad)).toBe(false)
  expect(reloginReason({ run: 'r' }, EMAIL, row(EMAIL))).toBeUndefined()
})

test('EL2 a relogin on a key named by an email writes the marker with that login', async () => {
  const w = worldOf()
  w.files.set(KEYS_FILE, JSON.stringify(KEYS))
  const $ = await fresh(w)
  await pressRelogin($, EMAIL)
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ login: EMAIL })
})

test('EL3 the starter\'s key login named by an email is taken as this session\'s key login', async () => {
  const w = worldOf()
  w.files.set(KEYS_FILE, JSON.stringify(KEYS))
  w.env.set('AGENT_MODELS_RESUMED', 'sess-l')
  w.env.set('AGENT_MODELS_LOGIN_KEY', EMAIL)
  const $ = await fresh(w)
  expect((await currentRestart($)).run).toMatchObject({ loginKey: EMAIL })
})
