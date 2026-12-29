// `relogin all idle sessions onto keys`: a press writes one request (the shared folder's file, or this OS user's store); an idle
// session on a guarded normal login acts on it once, on a key with room.
import { expect, test } from 'claude-code/testing'

import { RELOGIN_ALL_NO_ROOM, autoTick, noteTurnEnd, reloginAllText, setAutoInteractive } from '../../hooks/auto-restart'
import { noteKeysTurn, startKeysTurn } from '../../hooks/keys'
import { pressReloginAll } from '../../hooks/relogin'
import { ACCOUNT, KEYS_FILE, MARKER, SHARED_DIR, STARTER_START, fresh, keyLoginWorld, markerOf, reading, sessionEntry, statOf, useShared, worldOf } from '../relogin-fixtures'
import type { World } from '../relogin-fixtures'

const REQUEST_KEY = 'keys/relogin-all'
const GUARDED = `keys/guarded/${ACCOUNT}`
const TICKS = 5 // the 2 s tick: a look at the request every 10 s
const LOW_TICKS = 300 // the move of a key login under 5% left: a look every 10 minutes

type Mod = Awaited<ReturnType<typeof fresh>>
const looks = async ($: Mod, n = 1, each = TICKS): Promise<void> => {
  for (let i = 0; i < n * each; i += 1) await autoTick($, undefined)
}
/** A fresh process of a guarded normal login (a mark from an earlier process, no turn yet): k1 has room, k4 does not. */
const guarded = (extra: Partial<World> = {}): World => {
  const w = worldOf(extra)
  w.env.set('USER', 'ann')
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
const request = (w: World, at = w.now - 5_000, extra: Record<string, unknown> = {}): void => void w.store.set(REQUEST_KEY, { id: '0123456789abcdef', at, user: 'ann', ...extra })

const folders: { name: string; use: (w: World) => void; place: (w: World) => unknown }[] = [
  { name: 'this OS user\'s store', use: () => undefined, place: sessionEntry },
  { name: 'the shared folder', use: useShared, place: w => JSON.parse(w.files.get(`${SHARED_DIR}/state/session.ann.sess-l.json`) ?? 'null') as unknown },
]
for (const c of folders) {
  test(`relogin all, pressed, restarts an idle session on a key with room exactly once: ${c.name}`, async () => {
    const w = guarded()
    c.use(w)
    const $ = await start(w)
    await pressReloginAll($)
    await looks($)
    expect(w.commands).toEqual(['exit'])
    expect(markerOf(w).login).toBe('k1')
    expect(markerOf(w).goOn, 'no prompt is sent after it').toBeUndefined()
    expect(c.place(w), 'the place is handed to the starter').toMatchObject({ key: 'k1', pid: 777, pidStart: STARTER_START })
    expect(w.toasts).toContain(reloginAllText('k1', 'ann'))
    await looks($, 3)
    expect(w.commands, 'once').toEqual(['exit'])
  })
}

test('relogin all waits for a busy session and moves it later within the 10 minutes', async () => {
  const w = guarded({ ps: '  950 30 /bin/bash -c source /home/u/.claude/shell-snapshots/snapshot-bash-1.sh && sleep 999\n' })
  const $ = await start(w)
  request(w)
  await looks($, 3)
  expect(w.commands).toEqual([])
  w.now += 120_000
  w.ps = ''
  await looks($)
  expect(w.commands).toEqual(['exit'])
})

test('relogin all ends nothing when work begins between the marker and the exit: the place is given back, and the next quiet look moves the session', async () => {
  const w = guarded()
  const $ = await start(w)
  request(w)
  w.promptTexts = ['', 'a draft typed meanwhile'] // quiet at the first look, a draft at the last one
  await looks($)
  expect(w.commands).toEqual([])
  expect(markerOf(w)).toEqual({})
  expect(sessionEntry(w)).toBeUndefined()
  await looks($)
  expect(w.commands).toEqual(['exit'])
})

const keyLogin = (): World => {
  const w = keyLoginWorld()
  w.store.set(GUARDED, 1)
  reading(w, 'k1', 10)
  return w
}
const unguarded = (): World => {
  const w = guarded()
  w.store.delete(GUARDED)
  return w
}
const ignored: { name: string; world?: () => World; ask?: (w: World) => void; isBatch?: boolean }[] = [
  { name: 'the request is older than 10 minutes', ask: w => { w.now += 12 * 60_000; request(w, w.now - 11 * 60_000) } }, // written after this process started
  { name: 'the request is from the future', ask: w => request(w, w.now + 60_000) },
  { name: 'the request is from before this process started', ask: w => request(w, w.now - 61_000) },
  { name: 'the request has one field more', ask: w => request(w, w.now - 5_000, { path: '/etc/passwd' }) },
  { name: 'the request has a user that is no plain name', ask: w => request(w, w.now - 5_000, { user: 'ann\u001b[2J' }) },
  { name: 'the session is logged in on a key', world: keyLogin },
  { name: 'the normal login is not guarded', world: unguarded },
  { name: 'the login is a token of its own (claude-as)', world: () => { const w = guarded(); w.env.set('CLAUDE_CODE_OAUTH_TOKEN', 'own-token'); return w } },
  { name: 'Claude was not started by the starter', world: () => { const w = guarded(); w.env.delete('AGENT_MODELS_RUN'); return w } },
  { name: 'a -p run', isBatch: true },
]
for (const c of ignored) {
  test(`relogin all leaves a session alone: ${c.name}`, async () => {
    const w = c.world?.() ?? guarded()
    const $ = await start(w)
    if (c.isBatch === true) setAutoInteractive(false)
    ;(c.ask ?? request)(w)
    await looks($, 2)
    expect(w.commands).toEqual([])
    expect(w.files.has(MARKER)).toBe(false)
  })
}

const spent = (): World => {
  const w = guarded()
  reading(w, 'k1', 98)
  return w
}
/** Every key has quota left and 3 live sessions of other processes. */
const full = (): World => {
  const w = guarded()
  const labels = ['k1', 'k2', 'k3', 'k4']
  w.files.set(KEYS_FILE, JSON.stringify(labels.map(label => ({ label, account: `${label}@x`, token: `tok-${label}` }))))
  labels.forEach((label, i) => {
    reading(w, label, 10)
    for (let n = 0; n < 3; n += 1) {
      const pid = 6000 + i * 10 + n
      w.files.set(`/proc/${pid}/stat`, statOf(pid, 1, `s${pid}`))
      w.store.set(`keys/session/other-${pid}`, { pid, pidStart: `s${pid}`, key: label, at: w.now })
    }
  })
  return w
}
for (const c of [{ name: 'every key is under 5% left', world: spent }, { name: 'every key has 3 sessions', world: full }]) {
  test(`relogin all restarts nothing when no key has room, and says so once: ${c.name}`, async () => {
    const w = c.world()
    const $ = await start(w)
    request(w)
    await looks($, 3)
    expect(w.commands).toEqual([])
    expect(w.toasts.filter(t => t === RELOGIN_ALL_NO_ROOM)).toHaveLength(1)
  })
}

test('a key login under 5% left stays when every other key is low too: no restart from one spent key to the next', async () => {
  const w = keyLoginWorld()
  w.store.set('keys/mode/sess-l', { pick: null, auto: true })
  reading(w, 'k4', 97)
  reading(w, 'k1', 98)
  const $ = await start(w)
  startKeysTurn('t1')
  await noteKeysTurn($, { turnId: 't1', reason: 'answer', usage: {} }) // an answer with no request seen: the guard hides them
  noteTurnEnd(w.now - 200_000)
  await looks($, 1, LOW_TICKS)
  expect(w.commands).toEqual([])
  reading(w, 'k1', 10) // the same look moves the session once a key has room
  await looks($, 1, LOW_TICKS)
  expect(w.commands).toEqual(['exit'])
})
