// RV1-RV12 (1.16.0, the code reviews of the relogin commit): a session with no turn hands nothing over, the fallback of the starter
// drops a handed-over entry, a turn that starts after the take stops every path, relogin all never fills a key past 3, the restore
// writes a fresh lease, a key login's moved entry is removed first, the restart button and the version restart share the claim of the
// restart paths, the notice needs a starter, a key login never touches the account's guarded mark, an error of relogin all is told
// once per request, and a request file over 1 KiB is skipped. A fake `$` over the relogin fixtures (as relogin.test.tsx).
import { expect, test } from 'claude-code/testing'

import { RELOGIN_ALL_NO_ROOM, autoSoonText, autoTick, claimRestartPath, limitStop, noteStop, noteTurnEnd, reloginAllFailedText } from '../hooks/auto-restart'
import { endKeysSession, moveTarget, noteKeysTurn, sawEngineRequest, startKeysTurn } from '../hooks/keys'
import { AFTER_TURN_RELOGIN, AUTO_KEY, anotherRestart, pressRestart, reloginFailedText, setRestartBusy } from '../hooks/restart'
import { AS_TOKEN, pressRelogin } from '../hooks/relogin'
import { ACCOUNT, KEYS_FILE, MARKER, RUN, SHARED_DIR, SID, fresh, keyLoginWorld, markerOf, reading, sessionEntry, statOf, useShared, worldOf } from './relogin-fixtures'
import type { World } from './relogin-fixtures'

type Mod = Awaited<ReturnType<typeof fresh>>
const ID = '0123456789abcdef'
const GUARDED = `keys/guarded/${ACCOUNT}`
const WANT = `relogin/want/${RUN}`
const TICKS = 5 // relogin all: a look every 10 s (2 s ticks)
const LOW_TICKS = 300 // the 5% move and the notice: a look every 10 minutes
const FOUR = [{ label: 'k1', account: 'a@x', token: 'tok-one' }, { label: 'k2', account: 'c@x', token: 'tok-two' }, { label: 'k3', account: 'd@x', token: 'tok-three' }, { label: 'k4', account: 'b@x', token: 'tok-four' }]

/** A turn starts at the first moment the marker is written (after the take, before the exit). */
const turnAtMarker = (): ((path: string) => boolean) => {
  let isStarted = false
  return path => {
    if (path === MARKER && !isStarted) {
      isStarted = true
      setRestartBusy(true)
    }
    return false
  }
}
const spin = async (): Promise<void> => {
  for (let i = 0; i < 60; i += 1) await Promise.resolve()
}
const looks = async ($: Mod, n = 1, each = TICKS): Promise<void> => {
  for (let i = 0; i < n * each; i += 1) await autoTick($, undefined)
}
/** A fresh process of a guarded normal login (a mark from an earlier process): k1 has room, k4 does not. */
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
const request = (w: World, extra: Record<string, unknown> = {}): void => void w.store.set('keys/relogin-all', { id: ID, at: w.now - 5_000, user: 'ann', ...extra })
/** The guard hides the requests of this session: an answered turn with no engine request seen. */
const hide = async ($: Mod): Promise<void> => {
  startKeysTurn('t1')
  await noteKeysTurn($, { turnId: 't1', reason: 'answer', usage: {} })
}
/** Live sessions of other processes on a key: their entries and their /proc entries. */
const others = (w: World, label: string, n: number, from: number): void => {
  for (let i = 0; i < n; i += 1) {
    const pid = from + i
    w.files.set(`/proc/${pid}/stat`, statOf(pid, 1, `s${pid}`))
    w.store.set(`keys/session/other-${pid}`, { pid, pidStart: `s${pid}`, key: label, at: w.now })
  }
}
/** A normal login of a session that uses keys (auto): Claude's own limit moves it onto one. */
const onKeys = (w: World): World => {
  w.store.set('keys/mode/sess-l', { pick: null, auto: true })
  reading(w, 'k1', 10)
  reading(w, 'k4', 97)
  return w
}
const keyLoginLow = (extra: Partial<World> = {}): World => {
  const w = keyLoginWorld(extra)
  w.store.set('keys/mode/sess-l', { pick: null, auto: true })
  reading(w, 'k4', 97)
  reading(w, 'k1', 10)
  return w
}

test('RV1 relogin all of a session with no turn yet hands nothing over: no entry is left after the exit and the session end', async () => {
  const w = guarded({ turns: 0 })
  const $ = await start(w)
  request(w)
  await looks($)
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ login: 'k1', turns: 0 })
  expect(w.atExit[0]).toMatchObject({ key: 'k1', pid: 4242 }) // still this process's own entry at the exit
  await endKeysSession($, SID, 'other')
  expect(sessionEntry(w)).toBeUndefined()
})

test('RV1a the 5% move of a key login with no turn yet hands nothing over', async () => {
  const w = keyLoginLow({ turns: 0 })
  const $ = await fresh(w)
  await spin()
  await hide($)
  noteTurnEnd(w.now - 200_000)
  await looks($, 1, LOW_TICKS)
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ login: 'k1', turns: 0 })
  await endKeysSession($, SID, 'other')
  expect(sessionEntry(w)).toBeUndefined()
})

test('RV1c the limit move of a session with no turn yet hands nothing over', async () => {
  const w = onKeys(worldOf({ turns: 0 }))
  const $ = await fresh(w)
  await limitStop($)
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ turns: 0, goOn: true })
  await endKeysSession($, SID, 'other')
  expect(sessionEntry(w)).toBeUndefined()
})

test('RV1b a relogin by hand of a session with no turn hands nothing over: the session end removes the entry', async () => {
  const w = worldOf({ turns: 0 })
  const $ = await fresh(w)
  await pressRelogin($, 'k1')
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ login: 'k1', turns: 0 })
  await endKeysSession($, SID, 'other')
  expect(sessionEntry(w)).toBeUndefined()
})

test('RV2 a limit move on the normal login whose starter fell back: the new process of that session drops the handed-over entry with no request of relogin', async () => {
  const w = onKeys(worldOf())
  const $ = await fresh(w)
  await limitStop($)
  expect(w.commands).toEqual(['exit'])
  expect(sessionEntry(w)).toMatchObject({ pid: 777 }) // the place handed to the starter
  expect(w.store.has(WANT)).toBe(false)
  await endKeysSession($, SID, 'other')
  expect(sessionEntry(w)).toMatchObject({ pid: 777 }) // it outlives the exit
  w.env.set('AGENT_MODELS_RUN', RUN) // the starter fell back: the session is resumed on the normal login
  w.env.set('AGENT_MODELS_RUN_PID', '777')
  w.env.set('AGENT_MODELS_RESUMED', SID)
  await fresh(w)
  await spin()
  expect(sessionEntry(w)).toBeUndefined()
})

test('RV3 a turn that starts after the take of a relogin by hand stops the exit and gives the place back', async () => {
  const w = worldOf({ failWrite: turnAtMarker() })
  const $ = await fresh(w)
  await pressRelogin($, 'k1')
  expect(w.commands).toEqual([])
  expect(w.toasts).toContain(AFTER_TURN_RELOGIN)
  expect(markerOf(w)).toEqual({})
  expect(sessionEntry(w)).toBeUndefined()
  expect(w.store.has(WANT)).toBe(false)
})

test('RV3a relogin all hands the place over before its last look at the prompt box', async () => {
  const w = guarded()
  const $ = await start(w)
  request(w)
  const seen: (number | undefined)[] = []
  w.onPrompt = () => void seen.push(sessionEntry(w)?.pid)
  await looks($)
  expect(w.commands).toEqual(['exit'])
  expect(seen).toHaveLength(2)
  expect(seen[1]).toBe(777) // the place was handed over before the last look
})

test('RV3b a turn that starts after the take of relogin all stops the exit and gives the place back', async () => {
  const w = guarded({ failWrite: turnAtMarker() })
  const $ = await start(w)
  request(w)
  await looks($)
  expect(w.commands).toEqual([])
  expect(sessionEntry(w)).toBeUndefined()
})

test('RV3c a turn that starts after the take of a limit move stops the exit, gives the place back, and the move is tried again', async () => {
  const w = onKeys(worldOf({ failWrite: turnAtMarker() }))
  const $ = await fresh(w)
  await limitStop($)
  expect(w.commands).toEqual([])
  expect(sessionEntry(w)).toBeUndefined()
  expect(markerOf(w)).toEqual({})
  setRestartBusy(false)
  await limitStop($, true) // a waiting limit move is tried again
  expect(w.commands).toEqual(['exit'])
})

test('RV4 relogin all fills a key to 3 and no further: four keys with 3 sessions each say no key with room', async () => {
  const all = guarded()
  all.files.set(KEYS_FILE, JSON.stringify(FOUR))
  for (const [i, label] of ['k1', 'k2', 'k3', 'k4'].entries()) {
    reading(all, label, 10)
    others(all, label, 3, 6000 + i * 10)
  }
  const $ = await start(all)
  request(all)
  await looks($)
  expect(all.commands).toEqual([])
  expect(all.toasts).toContain(RELOGIN_ALL_NO_ROOM)
})

test('RV4b the low-limit notice counts room by the 3-session cap too: four keys with 3 sessions each fetch and tell nothing', async () => {
  const notice = worldOf({ limitsLeft: { fiveHour: 2, week: 60 } })
  notice.files.set(KEYS_FILE, JSON.stringify(FOUR))
  for (const [i, label] of ['k1', 'k2', 'k3', 'k4'].entries()) {
    reading(notice, label, 10)
    others(notice, label, 3, 6000 + i * 10)
  }
  const $n = await fresh(notice)
  await hide($n)
  await looks($n, 1, LOW_TICKS)
  expect(notice.limitsFetches).toBe(0) // no key has room: nothing is fetched or told
  expect(notice.toasts.filter(t => t.startsWith('login normal'))).toEqual([])
})

test('RV5 a refused exit gives the earlier entry back with a fresh lease, not the old time', async () => {
  const w = worldOf({ refuseExit: true })
  w.store.set(`keys/session/${SID}`, { pid: 4242, pidStart: '4242s', key: 'k4', at: w.now - 1_000_000 })
  const $ = await fresh(w)
  await pressRelogin($, 'k1')
  expect(w.commands).toEqual([])
  expect(sessionEntry(w)).toMatchObject({ key: 'k4', pid: 4242, at: w.now })
})

test('RV6 a key login whose move is refused at the exit does not stay counted on the key it moved to when its own key is full', async () => {
  const w = keyLoginWorld({ refuseExit: true })
  reading(w, 'k1', 10)
  reading(w, 'k4', 97)
  others(w, 'k4', 3, 6000) // the login key is full: the session cannot take its own place again
  const $ = await fresh(w)
  await spin()
  await limitStop($)
  expect(w.commands).toEqual([])
  expect(sessionEntry(w)?.key).not.toBe('k1')
})

test('RV7 the restart button refuses while another restart path holds the claim, and works when it is free', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  const release = claimRestartPath()
  expect(release).toBeDefined()
  await pressRestart($)
  expect(w.commands).toEqual([])
  expect(w.toasts).toEqual([anotherRestart('restart')])
  release?.()
  await pressRestart($)
  expect(w.commands).toEqual(['exit'])
})

test('RV7b the version restart does not arm while another restart path holds the claim, and arms when it is free', async () => {
  const auto = worldOf()
  auto.store.set(AUTO_KEY, true)
  const $v = await fresh(auto)
  await noteStop($v, { background_tasks: [], session_crons: [] })
  noteTurnEnd(auto.now - 200_000)
  const check = { needs: 'restart ↑ 9.9.9', what: 'Claude Code 9.9.9' }
  const held = claimRestartPath()
  await autoTick($v, check)
  expect(auto.toasts).not.toContain(autoSoonText(check.what)) // not armed while a press runs
  held?.()
  await autoTick($v, check)
  expect(auto.toasts).toContain(autoSoonText(check.what))
})

test('RV8 the low-limit notice of a normal login needs the starter: with none it fetches nothing and tells nothing', async () => {
  const w = worldOf({ limitsLeft: { fiveHour: 2, week: 60 } })
  w.env.delete('AGENT_MODELS_RUN') // started with no claude-run: relogin cannot work
  w.env.delete('AGENT_MODELS_RUN_PID')
  reading(w, 'k1', 10)
  const $ = await fresh(w)
  await hide($)
  await looks($, 1, LOW_TICKS)
  expect(w.limitsFetches).toBe(0)
  expect(w.toasts.filter(t => t.startsWith('login normal'))).toEqual([])
})

test('RV9 a key login whose requests are hidden does not set the guarded mark of the account', async () => {
  const set = keyLoginWorld()
  const $s = await fresh(set)
  await spin()
  await hide($s)
  expect(set.store.has(GUARDED)).toBe(false) // the hidden requests were the key login's, not the normal login's
})

test('RV9b a key login that sees an engine request leaves the guarded mark of the account; the normal login sets and clears it', async () => {
  const clear = keyLoginWorld()
  clear.store.set(GUARDED, clear.now - 1000)
  const $c = await fresh(clear)
  await spin()
  startKeysTurn('t1')
  await sawEngineRequest($c)
  expect(clear.store.get(GUARDED)).toBe(clear.now - 1000)

  const normal = worldOf() // the same calls on the normal login still set and clear it
  const $n = await fresh(normal)
  await hide($n)
  expect(typeof normal.store.get(GUARDED)).toBe('number')
  startKeysTurn('t2')
  await sawEngineRequest($n)
  expect(normal.store.has(GUARDED)).toBe(false)
})

test('RV10 an error of relogin all is told once for the request, with its reason', async () => {
  const w = guarded({ failWrite: p => p === MARKER })
  const $ = await start(w)
  request(w)
  await looks($, 3)
  expect(w.commands).toEqual([])
  expect(w.toasts.filter(t => t === reloginAllFailedText('the write was refused'))).toHaveLength(1)
  request(w, { id: 'fedcba9876543210' }) // another request: told again
  await looks($)
  expect(w.toasts.filter(t => t === reloginAllFailedText('the write was refused'))).toHaveLength(2)
})

test('RV11 a request file over 1 KiB is skipped; the same request in a small file is acted on', async () => {
  const path = `${SHARED_DIR}/state/relogin-all.json`
  const big = guarded()
  useShared(big)
  const $b = await start(big)
  big.files.set(path, `${JSON.stringify({ id: ID, at: big.now - 5_000, user: 'ann' })}${' '.repeat(2000)}`)
  await looks($b)
  expect(big.commands).toEqual([])

  const small = guarded()
  useShared(small)
  const $s = await start(small)
  small.files.set(path, JSON.stringify({ id: ID, at: small.now - 5_000, user: 'ann' }))
  await looks($s)
  expect(small.commands).toEqual(['exit'])
})

test('RV12 the message of a login by its own token says how it got the token', () => {
  expect(AS_TOKEN).toBe("this session's login is its own token (claude-as, or CLAUDE_CODE_OAUTH_TOKEN set before Claude started)")
})

test('RV13 a label the starter cannot read is never taken by a move: the usable key with less left is chosen and no entry stays on the other', async () => {
  const w = worldOf()
  w.files.set(KEYS_FILE, JSON.stringify([{ label: 'my key', account: 'a@x', token: 'tok-a' }, { label: 'k2', account: 'b@x', token: 'tok-b' }]))
  reading(w, 'my key', 1) // the most left
  reading(w, 'k2', 50)
  const $ = await fresh(w)
  const moved = await moveTarget($, '')
  expect(moved).toMatchObject({ label: 'k2' })
  expect(sessionEntry(w)).toMatchObject({ key: 'k2' })
  expect([...w.store.values()].some(v => (v as { key?: string } | undefined)?.key === 'my key')).toBe(false)
})

test('RV14 a relogin of a session with no turn that the starter turned into the normal login: the next process (a new session) tells the failure, and the request is removed', async () => {
  const w = worldOf({ turns: 0 })
  const $ = await fresh(w)
  await pressRelogin($, 'k1')
  expect(w.commands).toEqual(['exit'])
  expect(w.store.get(WANT)).toBe('k1') // keyed by this run: the new session has another id
  w.env.set('AGENT_MODELS_RUN', 'fedcba9876543210') // the next launch: a new run, the old one as its previous, no resumed session, no login key
  w.env.set('AGENT_MODELS_RUN_PID', '777')
  w.env.set('AGENT_MODELS_PREV_RUN', RUN)
  await fresh(w)
  expect(w.toasts).toContain(reloginFailedText('k1', undefined))
  expect(w.store.has(WANT)).toBe(false)
})

test('RV15 a request file is read with a bound: 2 KiB is ignored although stat says it is small', async () => {
  const path = `${SHARED_DIR}/state/relogin-all.json`
  const w = guarded()
  useShared(w)
  const $ = await start(w)
  w.files.set(path, `${JSON.stringify({ id: ID, at: w.now - 5_000, user: 'ann' })}${' '.repeat(2000)}`)
  w.statSizes = { [path]: 80 } // a group member swapped the file after the stat
  await looks($)
  expect(w.commands).toEqual([])
})

const myKeys = (w: World): World => {
  w.files.set(KEYS_FILE, JSON.stringify([{ label: 'my key', account: 'a@x', token: 'tok-a' }, { label: 'k2', account: 'b@x', token: 'tok-b' }]))
  reading(w, 'my key', 1) // the most left
  reading(w, 'k2', 50)
  return w
}

test('RV16 the limit move of a normal login never takes a label the starter cannot read: it restarts on the usable key and leaves no entry on the other', async () => {
  const w = myKeys(worldOf())
  w.store.set('keys/mode/sess-l', { pick: null, auto: true })
  const $ = await fresh(w)
  await limitStop($)
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ login: 'k2', goOn: true })
  expect([...w.store.values()].some(v => (v as { key?: string } | undefined)?.key === 'my key')).toBe(false)
})

test('RV16b a session that picked a label the starter cannot read takes no place for a limit move and restarts nothing', async () => {
  const w = myKeys(worldOf())
  w.store.set('keys/mode/sess-l', { pick: 'my key', auto: false })
  const $ = await fresh(w)
  await limitStop($)
  expect(w.commands).toEqual([])
  expect(sessionEntry(w)).toBeUndefined()
})
