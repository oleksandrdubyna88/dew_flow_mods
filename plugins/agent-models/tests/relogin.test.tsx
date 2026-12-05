// RL1-RL5, AR1 (1.16.0, research/PLAN_agent_models_1_16_0.md, designs A-D): relogin on a key by hand, back on the normal login, the
// guard note, the starter that fell back, and the account row of a key login. A fake `$` (relogin-fixtures.tsx; the test kit's engine
// `$` has no store, fs, session or process nouns); the list's own draws go through the real band (as keys-guard.test.tsx).
import { expect, test } from 'claude-code/testing'

import { claimRestartPath } from '../hooks/auto-restart'
import { GUARD_HIDDEN, GUARD_HIDDEN_STARTER, keepLoginKey, keysTick, noteKeysTurn, sawEngineRequest, startKeysTurn, takeLoginPlace, endKeysSession } from '../hooks/keys'
import { keyAccountText, shownReading } from '../hooks/keys-list'
import { tokenHash } from '../hooks/keys-rules'
import { isFileLabel, liveCounts } from '../hooks/keys-store'
import { NORMAL_TARGET } from '../hooks/keys-rules'
import { ANOTHER_RESTART, AS_TOKEN, NO_STARTER_RELOGIN, agentsEnd, alreadyOn, pressRelogin, reloginReason } from '../hooks/relogin'
import { AFTER_TURN_RELOGIN, currentRestart, pressRestart, reloginFailedText, setRestartBusy, setRestartInteractive } from '../hooks/restart'
import type { KeyRowView } from '../types'
import { keysWorld, spin } from './keys-fixtures'
import { fresh, keyLoginWorld, markerOf, MARKER, OLD_RUN, RUN, SID, sessionEntry, STARTER_START, worldOf, reading } from './relogin-fixtures'

const row = (label: string, extra: Partial<KeyRowView> = {}): KeyRowView => ({ label, account: '', text: '', count: 0, isDim: false, isCurrent: false, isProbing: false, ...extra })
const entryOf = (pid: number, key: string, pidStart: string) => ({ pid, pidStart, key, at: 10_000_000 })
const personal = { kind: 'personal', dir: '/home/u/.config/claude-tokens' } as const

test('RL1 a relogin on a key: the marker names the key with no goOn; before the exit the entry is on that key with the starter\'s pid and survives the session end', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  await pressRelogin($, 'k1')
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ sessionId: SID, login: 'k1', keysFile: '/home/u/.config/claude-tokens/keys.json' })
  expect(markerOf(w).goOn).toBeUndefined()
  expect(JSON.stringify(markerOf(w))).not.toContain('tok-')
  expect(w.atExit[0]).toMatchObject({ key: 'k1', pid: 777, pidStart: STARTER_START }) // the starter lives across the restart: /proc keeps the place
  expect(w.store.get(`relogin/want/${RUN}`)).toBe('k1')
  await endKeysSession($, SID, 'other') // the session end after the exit
  expect(sessionEntry(w)).toMatchObject({ key: 'k1', pid: 777 })
  expect(await liveCounts($, personal, 'another-session')).toEqual({ k1: 1 }) // still counted for the others
})

test('RL1b a refused exit, or a throw after the take, empties the marker, gives the earlier entry back and removes the request', async () => {
  const refused = worldOf({ refuseExit: true })
  refused.store.set(`keys/session/${SID}`, entryOf(4242, 'k4', '4242s'))
  const $ = await fresh(refused)
  await pressRelogin($, 'k1')
  expect(refused.commands).toEqual([])
  expect(markerOf(refused)).toEqual({}) // the starter takes an emptied marker for none
  expect(sessionEntry(refused)).toEqual(entryOf(4242, 'k4', '4242s'))
  expect(refused.store.has(`relogin/want/${RUN}`)).toBe(false)
  expect(refused.toasts.some(t => t.startsWith('restart: the exit was refused'))).toBe(true)

  const thrown = worldOf({ failWrite: p => p === MARKER })
  const $t = await fresh(thrown)
  await pressRelogin($t, 'k1')
  expect(thrown.commands).toEqual([])
  expect(sessionEntry(thrown)).toBeUndefined() // the session had none: the take is removed
  expect(thrown.store.has(`relogin/want/${RUN}`)).toBe(false)
  expect(thrown.toasts.some(t => t.startsWith('relogin: '))).toBe(true)
})

test('RL1c while a relogin is armed keepLoginKey does not put the old key back; restore brings the earlier entry back, only while it is the one written', async () => {
  const w = keyLoginWorld()
  const $ = await fresh(w)
  for (let i = 0; i < 60; i += 1) await Promise.resolve()
  expect(sessionEntry(w)).toMatchObject({ key: 'k4', pid: 4242 }) // the login key's place
  const place = await takeLoginPlace($, 'k1')
  if ('reason' in place) throw new Error(place.reason)
  await keepLoginKey($)
  expect(sessionEntry(w)).toMatchObject({ key: 'k1' }) // armed: the login key is not taken again
  await place.restore()
  expect(sessionEntry(w)).toMatchObject({ key: 'k4', pid: 4242 })
  await keepLoginKey($) // disarmed: it holds its key again as before
  expect(sessionEntry(w)).toMatchObject({ key: 'k4' })
  const again = await takeLoginPlace($, 'k1')
  if ('reason' in again) throw new Error(again.reason)
  w.store.set(`keys/session/${SID}`, { ...entryOf(4242, 'k1', '4242s'), at: 10_000_001 }) // another request wrote its own entry meanwhile
  await again.restore()
  expect(sessionEntry(w)).toMatchObject({ key: 'k1', at: 10_000_001 }) // not the entry this take wrote: it stays
})

test('RL1d the take reads the key again: an out key and a full key give their reason and write nothing', async () => {
  const out = worldOf()
  const $ = await fresh(out)
  out.store.set('keys/reading/k1', { at: out.now, out: { reason: 'rate_limit', until: out.now + 3_600_000, tokenHash: tokenHash('tok-one') } })
  const refused = await takeLoginPlace($, 'k1')
  expect('reason' in refused && refused.reason).toMatch(/^out until /)
  expect(sessionEntry(out)).toBeUndefined()
  const full = worldOf()
  for (const n of [1, 2, 3]) {
    full.files.set(`/proc/${900 + n}/stat`, `${900 + n} (x) S 1 ${'1 '.repeat(17)}s${n} 1 1`)
    full.store.set(`keys/session/other-${n}`, entryOf(900 + n, 'k1', `s${n}`))
  }
  reading(full, 'k4', 10) // k4 has room, so the cap is 3 and k1 holds 3
  const $f = await fresh(full)
  const none = await takeLoginPlace($f, 'k1')
  expect('reason' in none && none.reason).toBe('3 sessions use it')
  expect(sessionEntry(full)).toBeUndefined()
})

test('RL2 the checks: no starter, -p, a running turn, running agents, another restart busy, claude-as: no exit and the reason', async () => {
  const none = worldOf()
  none.env.delete('AGENT_MODELS_RUN')
  const $n = await fresh(none)
  await pressRelogin($n, 'k1')
  expect(none.commands).toEqual([])
  expect(none.toasts).toContain(NO_STARTER_RELOGIN)

  const batch = worldOf()
  const $p = await fresh(batch)
  setRestartInteractive(false) // a -p run
  await pressRelogin($p, 'k1')
  expect(batch.commands).toEqual([])
  expect(batch.toasts).toEqual([])
  setRestartInteractive(true)
  setRestartBusy(true)
  await pressRelogin($p, 'k1')
  expect(batch.toasts).toContain(AFTER_TURN_RELOGIN)
  setRestartBusy(false)

  const busy = worldOf({ agents: [{ status: 'running' }] })
  const $a = await fresh(busy)
  await pressRelogin($a, 'k1')
  expect(busy.commands).toEqual([])
  expect(busy.toasts).toEqual([agentsEnd(1, 'k1')])
  await pressRelogin($a, 'k4') // another key: it asks again
  expect(busy.commands).toEqual([])
  expect(busy.toasts).toEqual([agentsEnd(1, 'k1'), agentsEnd(1, 'k4')])
  await pressRelogin($a, 'k4') // the same key within 10 s: it ends the agents
  expect(busy.commands).toEqual(['exit'])
  expect(markerOf(busy)).toMatchObject({ login: 'k4' })

  const late = worldOf({ agents: [{ status: 'running' }] })
  const $l = await fresh(late)
  await pressRelogin($l, 'k1')
  late.now += 11_000
  await pressRelogin($l, 'k1') // the confirmation lapsed
  expect(late.commands).toEqual([])

  const other = worldOf()
  const $o = await fresh(other)
  const release = claimRestartPath() // a limit move or the 5% move holds the restart paths
  await pressRelogin($o, 'k1')
  release?.()
  expect(other.commands).toEqual([])
  expect(other.toasts).toEqual([ANOTHER_RESTART])

  const named = worldOf()
  named.env.set('CLAUDE_CODE_OAUTH_TOKEN', 'own-token') // claude-as: no key login marker with it
  const $c = await fresh(named)
  expect((await currentRestart($c)).run).toMatchObject({ asToken: true })
  await pressRelogin($c, 'k1')
  expect(named.commands).toEqual([])
  expect(named.toasts).toEqual([`relogin: ${AS_TOKEN}`])
})

test('RL2b the dim buttons give their reason: an out key, a bad label (1.17.0: not a full key), the current login key, a label the starter cannot read; a key login\'s own token is no claude-as', () => {
  const run = { run: 'r', loginKey: 'k4' }
  expect(reloginReason(null, 'k1', row('k1'))).toBe(NO_STARTER_RELOGIN)
  expect(reloginReason({ run: 'r', asToken: true }, 'k1', row('k1'))).toBe(AS_TOKEN)
  expect(reloginReason(run, 'k1', row('k1', { isDim: true, state: 'out', reason: 'out until Dec 4 10:00' }))).toBe('out until Dec 4 10:00')
  expect(reloginReason(run, 'k1', row('k1', { isDim: true, state: 'full', reason: '3 sessions use it' }))).toBeUndefined() // 1.17.0: a full key takes relogin over the cap (MO1)
  expect(reloginReason(run, 'k1', row('k1', { isDim: true, state: 'bad', reason: 'label not usable in a file name' }))).toBe('label not usable in a file name')
  expect(reloginReason(run, 'k4', row('k4', { isCurrent: false }))).toBe(alreadyOn('k4')) // by the login, never by isCurrent
  expect(reloginReason({ run: 'r' }, 'k4', row('k4', { isCurrent: true }))).toBeUndefined() // an in-place pick is not the login
  expect(isFileLabel('my key')).toBe(false)
  expect(reloginReason({ run: 'r' }, 'my key', row('my key'))).toMatch(/starter cannot read/)
  expect(reloginReason({ run: 'r' }, 'k1', row('k1'))).toBeUndefined()
  expect(reloginReason({ run: 'r' }, NORMAL_TARGET)).toBe('this session is already on the normal login')
  expect(reloginReason(run, NORMAL_TARGET)).toBeUndefined()
})

test('RL2c restart now in a key-login session still keeps the key (no relogin changes the restart button)', async () => {
  const w = keyLoginWorld()
  const $ = await fresh(w)
  await pressRestart($)
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ login: 'k4' })
  expect(markerOf(w).goOn).toBeUndefined()
})

test('RL3 in a key-login session the normal login relogin writes a marker with no login, and the session end removes the entry', async () => {
  const w = keyLoginWorld()
  const $ = await fresh(w)
  for (let i = 0; i < 60; i += 1) await Promise.resolve()
  expect(sessionEntry(w)).toMatchObject({ key: 'k4' })
  await pressRelogin($, NORMAL_TARGET)
  expect(w.commands).toEqual(['exit'])
  const marker = markerOf(w)
  expect(marker.login).toBeUndefined()
  expect(marker.keysFile).toBeUndefined()
  expect(marker.goOn).toBeUndefined()
  expect(w.store.get(`relogin/want/${RUN}`)).toBe(NORMAL_TARGET)
  await endKeysSession($, SID, 'other')
  expect(sessionEntry(w)).toBeUndefined() // nothing was handed over: the place on k4 goes with the session
})

test('RL3b a refused exit back to the normal login keeps the key entry (nothing was taken)', async () => {
  const w = keyLoginWorld({ refuseExit: true })
  const $ = await fresh(w)
  for (let i = 0; i < 60; i += 1) await Promise.resolve()
  await pressRelogin($, NORMAL_TARGET)
  expect(w.commands).toEqual([])
  expect(sessionEntry(w)).toMatchObject({ key: 'k4', pid: 4242 })
  expect(markerOf(w)).toEqual({})
})

// --- the list, drawn through the real band ---

const BAND = {
  plugin: 'agent-models',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 160, scroll: { offset: 0, bodyRows: 39 }, view: {} },
} as const
const RESTART_REF = { plugin: 'agent-models', key: 'restartRun' } as const
const KEYS_REF = { plugin: 'agent-models', key: 'keys' } as const

test('RL3c the normal login row shows relogin only in a session whose login is a key; every key row shows one, dim without the starter with its reason in the note', async ($, on) => {
  const w = keysWorld(on)
  let isSeeded = false
  let run: Record<string, unknown> | null = null
  on('state.get', RESTART_REF, async (_, e, next) => {
    const answer = await next(e)
    return isSeeded ? { value: { value: run, version: answer.value?.version ?? 0 } } : answer
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  expect(await ui.find({ type: 'Button', key: 'relogin-normal' })).toBeUndefined() // a normal-login session: not shown
  for (const k of ['k1', 'k2', 'k3']) expect((await ui.find({ type: 'Button', key: `relogin-key-${k}` }))?.props.dimColor).toBe(true) // no starter
  await ui.press({ key: 'relogin-key-k2' })
  await spin()
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: `relogin: ${NO_STARTER_RELOGIN}` })).toBeDefined()
  isSeeded = true
  run = { run: 'abc', runPid: '777', loginKey: 'k1' } // a key login with the starter
  await ui.redraw()
  expect(await ui.find({ type: 'Button', key: 'relogin-normal' })).toBeDefined()
  expect((await ui.find({ type: 'Button', key: 'relogin-normal' }))?.props.dimColor).toBe(false)
  expect((await ui.find({ type: 'Button', key: 'relogin-key-k1' }))?.props.dimColor).toBe(true) // its own login key
  expect((await ui.find({ type: 'Button', key: 'relogin-key-k2' }))?.props.dimColor).toBe(false)
  await ui.unmount()
})

test('RL3d the normal row\'s relogin button, pressed through the real list in a key-login session, writes a marker with no login and ends the session', async ($, on) => {
  const w = keysWorld(on)
  const written = new Map<string, string>()
  const commands: string[] = []
  on('fs.write', (_, e) => {
    written.set(e.path, e.text)
    return { value: undefined }
  })
  on('command.run', (_, e) => {
    commands.push(e.command)
    return { text: '' }
  })
  on('session.root', () => ({ value: '/work/repo' }))
  on('session.turns', () => ({ value: 3 }))
  on('state.get', RESTART_REF, async (_, e, next) => {
    const answer = await next(e)
    return { value: { value: { run: 'abcdef0123456789', runPid: '777', loginKey: 'k1' }, version: answer.value?.version ?? 0 } }
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  await ui.press({ key: 'relogin-normal' })
  await spin()
  expect(w.toasts).toEqual(['relogin: the session ends and comes back on the normal login']) // no refusal of a key named "normal"
  expect(commands).toEqual(['exit'])
  const markers = [...written.entries()].filter(([p]) => p.endsWith('/restart/abcdef0123456789.json'))
  expect(markers).toHaveLength(1)
  const marker = JSON.parse(markers[0]?.[1] ?? '{}') as Record<string, unknown>
  expect(marker).toMatchObject({ sessionId: 'sess-1', turns: 3 })
  expect(marker.login).toBeUndefined() // never the label "normal": the starter would look for a key of that name
  await ui.unmount()
})

test('RL2d a label the starter cannot read dims relogin only: the in-place pick of that key still works', async ($, on) => {
  const w = keysWorld(on, { keysText: JSON.stringify([{ label: 'my key', account: 'one@example.com', token: 'tok-one' }, { label: 'k2', account: 'two@example.com', token: 'tok-two' }]) })
  w.store.set('keys/reading/my key', { at: w.now, fiveHour: { used: 10 } })
  w.store.set('keys/reading/k2', { at: w.now, fiveHour: { used: 10 } })
  on('state.get', RESTART_REF, async (_, e, next) => {
    const answer = await next(e)
    return { value: { value: { run: 'abc', runPid: '777' }, version: answer.value?.version ?? 0 } }
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  expect((await ui.find({ type: 'Button', key: 'relogin-key-my key' }))?.props.dimColor).toBe(true)
  expect((await ui.find({ type: 'Button', key: 'keys-my key' }))?.props.dimColor).toBeFalsy() // the in-place pick is not dim
  expect((await ui.find({ type: 'Button', key: 'relogin-key-k2' }))?.props.dimColor).toBe(false)
  await ui.press({ key: 'keys-my key' })
  await spin()
  expect(w.store.get('keys/mode/sess-1')).toMatchObject({ pick: 'my key' })
  await ui.unmount()
})

test('RL4 the guard note points to relogin: with the starter "press relogin on a key", without it "start Claude with claude-run"', async ($, on) => {
  keysWorld(on)
  let run: Record<string, unknown> | null = null
  on('state.get', RESTART_REF, async (_, e, next) => {
    const answer = await next(e)
    return { value: { value: run, version: answer.value?.version ?? 0 } }
  })
  on('state.get', KEYS_REF, async (_, e, next) => {
    const answer = await next(e)
    return { value: { value: { isOpen: false, rows: [], mode: { pick: null, auto: false }, ...(answer.value?.value as object | undefined), hidden: true }, version: answer.value?.version ?? 0 } }
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: GUARD_HIDDEN })).toBeDefined()
  expect(GUARD_HIDDEN).toMatch(/start Claude with claude-run, then relogin on a key restarts it on that key$/)
  run = { run: 'abc', runPid: '777' }
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: GUARD_HIDDEN_STARTER })).toBeDefined()
  expect(GUARD_HIDDEN_STARTER).toMatch(/press relogin on a key to restart this session on it$/)
  expect((await ui.find({ type: 'Button', key: 'relogin-key-k1' }))?.props.dimColor).toBe(false) // relogin works while the guard hides the requests
  await ui.unmount()
})

test('RL5 a starter that fell back to the normal login: the new process says the relogin failed and drops the handed-over entry; a login that matches says nothing', async () => {
  const fell = worldOf()
  fell.env.set('AGENT_MODELS_RESUMED', SID)
  fell.env.set('AGENT_MODELS_PREV_RUN', OLD_RUN)
  fell.store.set(`relogin/want/${OLD_RUN}`, 'k4')
  fell.store.set(`keys/session/${SID}`, entryOf(777, 'k4', STARTER_START)) // the place handed to the starter
  await fresh(fell)
  expect(fell.toasts).toContain(reloginFailedText('k4', undefined))
  expect(reloginFailedText('k4', undefined)).toBe('relogin on k4 failed: the starter read no token for it (jq, the keys file) — on the normal login')
  expect(fell.store.has(`relogin/want/${OLD_RUN}`)).toBe(false) // removed either way
  expect(sessionEntry(fell)).toBeUndefined()

  const ok = keyLoginWorld()
  ok.env.set('AGENT_MODELS_PREV_RUN', OLD_RUN)
  ok.store.set(`relogin/want/${OLD_RUN}`, 'k4')
  await fresh(ok)
  expect(ok.toasts.some(t => t.includes('failed'))).toBe(false)
  expect(ok.store.has(`relogin/want/${OLD_RUN}`)).toBe(false)

  const back = worldOf()
  back.env.set('AGENT_MODELS_RESUMED', SID)
  back.env.set('AGENT_MODELS_PREV_RUN', OLD_RUN)
  back.store.set(`relogin/want/${OLD_RUN}`, NORMAL_TARGET)
  await fresh(back)
  expect(back.toasts.some(t => t.includes('failed'))).toBe(false) // back on the normal login, as asked
  expect(back.store.has(`relogin/want/${OLD_RUN}`)).toBe(false)
})

test('AR1 the account row of a hidden key login says "key login · <label> · <account>" and draws that key\'s reading', async () => {
  const w = keyLoginWorld()
  reading(w, 'k4', 40) // 60% left of the 5-hour window
  const $ = await fresh(w)
  startKeysTurn('t1')
  await noteKeysTurn($, { turnId: 't1', reason: 'answer', usage: {} }) // an answer with no request seen: the guard hides them
  for (let i = 0; i < 30; i += 1) await keysTick($) // the minute tick fills the login's row data
  const view = (await $.state.get(KEYS_REF)).value
  if (view === undefined) throw new Error('the keys view is not written')
  expect(view.hidden).toBe(true)
  expect(keyAccountText(view)).toBe('key login · k4 · b@x')
  expect(shownReading(view)).toEqual({ fiveHour: { left: 60 } })
  // 1.16.2: not hidden and no key in use in place: still the key login (its token cannot read the usage endpoint)
  expect(keyAccountText({ ...view, hidden: false })).toBe('key login · k4 · b@x')
  // a request is seen: the guard does not hide them any more; the row stays the key login's
  await sawEngineRequest($)
  const after = (await $.state.get(KEYS_REF)).value
  if (after === undefined) throw new Error('the keys view is not written')
  expect(keyAccountText(after)).toBe('key login · k4 · b@x')
})
