// RA1 (1.16.0, research/PLAN_agent_models_1_16_0.md, design F): `relogin all idle sessions onto keys`. A press writes one request (the
// shared folder's file, or this OS user's store); an idle session on a guarded normal login acts on it once, on a key with room.
import { expect, test } from 'claude-code/testing'

import { RELOGIN_ALL_NO_ROOM, autoTick, noteTurnEnd, reloginAllText, setAutoInteractive } from '../hooks/auto-restart'
import { isReloginRequest } from '../hooks/keys-store'
import { RELOGIN_ALL_SENT, pressReloginAll } from '../hooks/relogin'
import { ACCOUNT, MARKER, SHARED_DIR, STARTER_START, fresh, keyLoginWorld, markerOf, reading, sessionEntry, useShared, worldOf } from './relogin-fixtures'
import type { World } from './relogin-fixtures'

const REQUEST_KEY = 'keys/relogin-all'
const GUARDED = `keys/guarded/${ACCOUNT}`
const ID = '0123456789abcdef'
const TICKS = 5 // the 2 s tick: a look every 10 s

type Mod = Awaited<ReturnType<typeof fresh>>
const looks = async ($: Mod, n = 1): Promise<void> => {
  for (let i = 0; i < n * TICKS; i += 1) await autoTick($, undefined)
}
/** A fresh process of a guarded normal login (a mark from an earlier process, no turn yet): k1 has room, k4 does not. */
const guarded = (extra: Partial<World> = {}): World => {
  const w = worldOf(extra)
  w.store.set(GUARDED, w.now - 3_600_000)
  reading(w, 'k1', 10)
  reading(w, 'k4', 97)
  return w
}
/** The process starts, a minute passes, the last turn ended over 2 minutes ago: the session is quiet. */
const start = async (w: World): Promise<Mod> => {
  const $ = await fresh(w)
  w.now += 60_000
  noteTurnEnd(w.now - 200_000)
  return $
}
const request = (w: World, at: number, extra: Record<string, unknown> = {}): void => void w.store.set(REQUEST_KEY, { id: ID, at, user: 'ann', ...extra })

test('RA1 a press writes the request: the personal store key, then the shared file (one each, overwritten by the next press)', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  w.now += 5
  await pressReloginAll($)
  const first = w.store.get(REQUEST_KEY)
  expect(isReloginRequest(first)).toBe(true)
  expect(first).toMatchObject({ at: w.now, user: 'user' })
  w.now += 5
  await pressReloginAll($)
  expect(w.store.get(REQUEST_KEY)).toMatchObject({ at: w.now })
  expect((w.store.get(REQUEST_KEY) as { id: string }).id).not.toBe((first as { id: string }).id)
  expect([...w.store.keys()].filter(k => k.startsWith('keys/relogin'))).toEqual([REQUEST_KEY]) // it never grows

  const s = worldOf()
  s.env.set('USER', 'ann')
  useShared(s)
  const $s = await fresh(s)
  await pressReloginAll($s)
  const file = JSON.parse(s.files.get(`${SHARED_DIR}/state/relogin-all.json`) ?? 'null') as unknown
  expect(isReloginRequest(file)).toBe(true)
  expect(file).toMatchObject({ user: 'ann', at: s.now })
  expect(s.store.has(REQUEST_KEY)).toBe(false)
  expect(RELOGIN_ALL_SENT).toBe('relogin all: sent — idle sessions on the normal login move to keys within 10 minutes')
})

test('RA1b a fresh quiet process of a guarded normal login (no turn yet, the account\'s mark) restarts on a key with room once, with the key\'s place handed to the starter', async () => {
  const w = guarded()
  const $ = await start(w)
  request(w, w.now - 5_000)
  await looks($)
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ login: 'k1', keysFile: '/home/u/.config/claude-tokens/keys.json' })
  expect(markerOf(w).goOn).toBeUndefined()
  expect(w.atExit[0]).toMatchObject({ key: 'k1', pid: 777, pidStart: STARTER_START })
  expect(w.toasts).toContain(reloginAllText('k1', 'ann'))
  await looks($, 3)
  expect(w.commands).toEqual(['exit']) // once
})

test('RA1c a request written by the press of the shared folder is acted on by the same session (one end to end)', async () => {
  const w = guarded()
  w.env.set('USER', 'ann')
  useShared(w)
  const $ = await start(w)
  await pressReloginAll($)
  await looks($)
  expect(w.commands).toEqual(['exit'])
  expect(JSON.parse(w.files.get(`${SHARED_DIR}/state/session.ann.sess-l.json`) ?? '{}')).toMatchObject({ key: 'k1', pid: 777 })
})

test('RA1d a busy session moves later within the 10 minutes; one that turns busy between the marker and the exit does not exit and gives the place back', async () => {
  const busy = guarded({ ps: '  950 30 /bin/bash -c source /home/u/.claude/shell-snapshots/snapshot-bash-1.sh && sleep 999\n' })
  const $ = await start(busy)
  request(busy, busy.now - 5_000)
  await looks($, 3)
  expect(busy.commands).toEqual([])
  busy.now += 120_000 // still inside the 10 minutes
  busy.ps = ''
  await looks($)
  expect(busy.commands).toEqual(['exit'])

  const race = guarded()
  const $r = await start(race)
  request(race, race.now - 5_000)
  race.promptTexts = ['', 'a draft typed meanwhile'] // quiet at the first look, a draft at the last one
  await looks($r)
  expect(race.commands).toEqual([])
  expect(markerOf(race)).toEqual({}) // emptied
  expect(sessionEntry(race)).toBeUndefined() // the place on the key was given back
  await looks($r) // the next look: quiet again
  expect(race.commands).toEqual(['exit'])
})

test('RA1e a request that is old, from the future, from before this process started, malformed or not quite a request does nothing', async () => {
  const cases: [string, (w: World) => void][] = [
    ['older than 10 minutes', w => request(w, w.now - 11 * 60_000)],
    ['from the future', w => request(w, w.now + 60_000)],
    ['before the process started', w => request(w, w.now - 61_000)],
    ['a bad id', w => request(w, w.now - 5_000, { id: 'xyz' })],
    ['a user that is not a name', w => request(w, w.now - 5_000, { user: '../x' })],
    ['one field more', w => request(w, w.now - 5_000, { path: '/etc/passwd' })],
    ['a text', w => void w.store.set(REQUEST_KEY, 'relogin')],
  ]
  for (const [name, set] of cases) {
    const w = guarded()
    const $ = await start(w)
    set(w)
    await looks($, 2)
    expect(w.commands, name).toEqual([])
    expect(w.toasts, name).toEqual([])
  }
})

test('RA1f a key login, an unguarded login, claude-as, a -p run and a session with no starter do nothing', async () => {
  const keyLogin = keyLoginWorld()
  keyLogin.store.set(GUARDED, 1)
  reading(keyLogin, 'k1', 10)
  const unguarded = worldOf()
  reading(unguarded, 'k1', 10)
  const named = guarded()
  named.env.set('CLAUDE_CODE_OAUTH_TOKEN', 'own-token')
  const batch = guarded()
  const noStarter = guarded()
  noStarter.env.delete('AGENT_MODELS_RUN')
  for (const [name, w] of [['a key login', keyLogin], ['an unguarded login', unguarded], ['claude-as', named], ['a -p run', batch], ['no starter', noStarter]] as const) {
    const $ = await start(w)
    if (name === 'a -p run') setAutoInteractive(false)
    request(w, w.now - 5_000)
    await looks($, 2)
    expect(w.commands, name).toEqual([])
    expect(w.files.has(MARKER), name).toBe(false)
  }
})

test('RA1g with no key with room it says so once for the request and restarts nothing', async () => {
  const w = guarded()
  reading(w, 'k1', 98)
  const $ = await start(w)
  request(w, w.now - 5_000)
  await looks($, 3)
  expect(w.commands).toEqual([])
  expect(w.toasts.filter(t => t === RELOGIN_ALL_NO_ROOM)).toHaveLength(1)
  expect(RELOGIN_ALL_NO_ROOM).toBe('relogin all: no key with room')
})
