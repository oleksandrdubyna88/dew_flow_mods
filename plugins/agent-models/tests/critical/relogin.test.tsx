// Relogin by hand: the session restarts on a key, or back on the normal login. A fake `$` (relogin-fixtures.tsx).
import { expect, test } from 'claude-code/testing'

import { claimRestartPath } from '../../hooks/auto-restart'
import { endKeysSession } from '../../hooks/keys'
import { NORMAL_TARGET } from '../../hooks/keys-rules'
import { ANOTHER_RESTART, AS_TOKEN, NO_STARTER_RELOGIN, agentsEnd, pressRelogin } from '../../hooks/relogin'
import { AFTER_TURN_RELOGIN, anotherRestart, pressRestart, reloginFailedText, setRestartBusy, setRestartInteractive } from '../../hooks/restart'
import { fresh, KEYS_FILE, keyLoginWorld, markerOf, MARKER, OLD_RUN, RUN, SID, sessionEntry, STARTER_START, worldOf } from '../relogin-fixtures'
import type { World } from '../relogin-fixtures'

const ENTRY = `keys/session/${SID}`
const spin = async (): Promise<void> => {
  for (let i = 0; i < 60; i += 1) await Promise.resolve()
}

// The starter lives across the restart, so a place handed to it (pid 777) stays taken; a place of this process (pid 4242) ends with the session.
const moves: { name: string; world: () => World; target: string; login?: string; pidAtExit: number; keyAfterEnd?: string }[] = [
  { name: 'from the normal login to a key', world: () => worldOf(), target: 'k1', login: 'k1', pidAtExit: 777, keyAfterEnd: 'k1' },
  { name: 'to a key in a session with no turn yet (a new session follows: nothing is handed over)', world: () => worldOf({ turns: 0 }), target: 'k1', login: 'k1', pidAtExit: 4242 },
  { name: 'from a key back to the normal login', world: () => keyLoginWorld(), target: NORMAL_TARGET, pidAtExit: 4242 },
]
for (const c of moves) {
  test(`relogin ends the session with a marker for the asked login: ${c.name}`, async () => {
    const w = c.world()
    const $ = await fresh(w)
    await spin()
    await pressRelogin($, c.target)
    expect(w.commands).toEqual(['exit'])
    const marker = markerOf(w)
    expect(marker.sessionId).toBe(SID)
    expect({ login: marker.login, keysFile: marker.keysFile, goOn: marker.goOn }).toEqual(c.login === undefined ? {} : { login: c.login, keysFile: KEYS_FILE })
    expect(JSON.stringify(marker), 'no token in the marker').not.toContain('tok-')
    expect(w.store.get(`relogin/want/${RUN}`)).toBe(c.target)
    expect(w.atExit[0]).toMatchObject({ pid: c.pidAtExit, pidStart: c.pidAtExit === 777 ? STARTER_START : '4242s' })
    await endKeysSession($, SID, 'other')
    expect(sessionEntry(w)?.key, 'the place after the session end').toBe(c.keyAfterEnd)
  })
}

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
const undone: { name: string; world: () => World; told: string }[] = [
  { name: 'the exit is refused', world: () => worldOf({ refuseExit: true }), told: 'the exit was refused' },
  { name: 'the marker cannot be written', world: () => worldOf({ failWrite: p => p === MARKER }), told: 'the write was refused' },
  { name: 'a turn starts after the place was taken', world: () => worldOf({ failWrite: turnAtMarker() }), told: AFTER_TURN_RELOGIN },
]
for (const c of undone) {
  test(`a relogin that cannot end the session is undone: ${c.name}`, async () => {
    const w = c.world()
    w.store.set(ENTRY, { pid: 4242, pidStart: '4242s', key: 'k4', at: w.now - 1_000_000 })
    const $ = await fresh(w)
    await pressRelogin($, 'k1')
    expect(w.commands).toEqual([])
    expect(markerOf(w), 'the starter takes an emptied marker for none').toEqual({})
    expect(sessionEntry(w), 'the earlier place is back, with a fresh lease').toEqual({ pid: 4242, pidStart: '4242s', key: 'k4', at: w.now })
    expect(w.store.has(`relogin/want/${RUN}`)).toBe(false)
    expect(w.toasts.join('\n')).toContain(c.told)
  })
}

type Mod = Awaited<ReturnType<typeof fresh>>
const refusals: { name: string; world?: (w: World) => void; block?: () => (() => void) | undefined; press?: ($: Mod) => Promise<void>; told: string[] }[] = [
  { name: 'Claude was not started by the starter', world: w => void w.env.delete('AGENT_MODELS_RUN'), told: [NO_STARTER_RELOGIN] },
  { name: 'the login is a token of its own (claude-as)', world: w => void w.env.set('CLAUDE_CODE_OAUTH_TOKEN', 'own-token'), told: [`relogin: ${AS_TOKEN}`] },
  { name: 'a -p run', block: () => (setRestartInteractive(false), () => setRestartInteractive(true)), told: [] },
  { name: 'a turn runs', block: () => (setRestartBusy(true), () => setRestartBusy(false)), told: [AFTER_TURN_RELOGIN] },
  { name: 'another restart runs', block: claimRestartPath, told: [ANOTHER_RESTART] },
  { name: 'another restart runs, and the restart button is pressed', block: claimRestartPath, press: pressRestart, told: [anotherRestart('restart')] },
]
for (const c of refusals) {
  test(`a press ends nothing and says why: ${c.name}`, async () => {
    const w = worldOf()
    c.world?.(w)
    const $ = await fresh(w)
    const release = c.block?.()
    await (c.press ?? (m => pressRelogin(m, 'k1')))($)
    release?.()
    expect(w.commands).toEqual([])
    expect(w.files.has(MARKER)).toBe(false)
    expect(w.toasts).toEqual(c.told)
  })
}

test('running agents: relogin needs a second press on the same key within 10 s', async () => {
  const w = worldOf({ agents: [{ status: 'running' }] })
  const $ = await fresh(w)
  await pressRelogin($, 'k1')
  await pressRelogin($, 'k4') // another key: it asks again
  w.now += 11_000
  await pressRelogin($, 'k4') // too late: it asks again
  expect(w.commands).toEqual([])
  expect(w.toasts).toEqual([agentsEnd(1, 'k1'), agentsEnd(1, 'k4'), agentsEnd(1, 'k4')])
  await pressRelogin($, 'k4')
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ login: 'k4' })
})

test('the restart button in a session logged in on a key keeps the key', async () => {
  const w = keyLoginWorld()
  const $ = await fresh(w)
  await pressRestart($)
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ login: 'k4', keysFile: KEYS_FILE })
  expect(markerOf(w).goOn).toBeUndefined()
})

const handed = { pid: 777, pidStart: STARTER_START, key: 'k4', at: 10_000_000 } // the place the process before handed to the starter
const arrivals: { name: string; world: () => World; want?: string; isResumed: boolean; isFailTold: boolean; key?: string }[] = [
  { name: 'the starter fell back to the normal login', world: () => worldOf(), want: 'k4', isResumed: true, isFailTold: true },
  { name: 'the starter fell back and started a new session (no turn before)', world: () => worldOf(), want: 'k4', isResumed: false, isFailTold: true },
  { name: 'the starter fell back after a move by itself (no relogin was asked)', world: () => worldOf(), isResumed: true, isFailTold: false },
  { name: 'the session is on the key it asked for', world: () => keyLoginWorld(), want: 'k4', isResumed: true, isFailTold: false, key: 'k4' },
  { name: 'the session is back on the normal login, as asked', world: () => worldOf(), want: NORMAL_TARGET, isResumed: true, isFailTold: false },
]
for (const c of arrivals) {
  test(`the process after a relogin tells a wrong login and drops a place it does not use: ${c.name}`, async () => {
    const w = c.world()
    w.env.set('AGENT_MODELS_PREV_RUN', OLD_RUN)
    if (c.isResumed) {
      w.env.set('AGENT_MODELS_RESUMED', SID)
      w.store.set(ENTRY, handed)
    }
    if (c.want !== undefined) w.store.set(`relogin/want/${OLD_RUN}`, c.want)
    await fresh(w)
    await spin()
    expect(w.toasts.filter(t => t.includes('failed'))).toEqual(c.isFailTold ? [reloginFailedText('k4', undefined)] : [])
    expect(w.store.has(`relogin/want/${OLD_RUN}`)).toBe(false)
    expect(sessionEntry(w)?.key).toBe(c.key)
  })
}
