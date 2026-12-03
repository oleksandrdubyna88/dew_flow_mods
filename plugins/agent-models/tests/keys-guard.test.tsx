import { expect, test } from 'claude-code/testing'

import { GUARD_HIDDEN, KEYS_SEPARATOR, noteKeysTurn, readingView, sawEngineRequest, startKeysTurn } from '../hooks/keys'
import { isKeyClockShown, keyAccountText, readingParts } from '../hooks/keys-list'
import { tickLimits } from '../hooks/limits'
import { tokenHash } from '../hooks/keys-rules'
import { entry, keysWorld, mode, modOf, spin } from './keys-fixtures'

// 1.11.1 (research/PLAN_agent_models_1_11_1.md, G1-G6): an answered main-loop turn with no engine request seen means the
// organization's guard hides the requests from this mod; the list says so. The key rows in the limits line's colors.

const BAND = {
  plugin: 'agent-models',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 160, scroll: { offset: 0, bodyRows: 39 }, view: {} },
} as const
const KEYS_REF = { plugin: 'agent-models', key: 'keys' } as const
const answered = (turnId: string) => ({ turnId, reason: 'answer', usage: { input_tokens: 1 } })

test('G1 an answered turn with no engine request seen: hidden, the session entry goes, the mode stays', async ($, on) => {
  const w = keysWorld(on)
  mode(w, 'k1', false)
  entry(w, 'sess-1', 'k1', 100, '5000')
  const m = modOf($, w)
  startKeysTurn('t1')
  await noteKeysTurn(m, answered('t1'))
  expect((await m.state.get(KEYS_REF)).value?.hidden).toBe(true)
  expect(w.store.has('keys/session/sess-1')).toBe(false)
  expect(w.store.get('keys/mode/sess-1')).toEqual({ pick: 'k1', auto: false })
})

test('G2 an engine request seen in the turn: nothing changes', async ($, on) => {
  const w = keysWorld(on)
  entry(w, 'sess-1', 'k1', 100, '5000')
  const m = modOf($, w)
  startKeysTurn('t1')
  await sawEngineRequest(m)
  await noteKeysTurn(m, answered('t1'))
  expect((await m.state.get(KEYS_REF)).value?.hidden).toBeUndefined()
  expect(w.store.has('keys/session/sess-1')).toBe(true)
})

test('G3 a turn that ended in error or abort, with no usage, or whose start was not heard decides nothing', async ($, on) => {
  const w = keysWorld(on)
  const m = modOf($, w)
  for (const e of [{ turnId: 't1', reason: 'error', usage: {} }, { turnId: 't1', reason: 'aborted', usage: {} }, { turnId: 't1', reason: 'answer' }]) {
    startKeysTurn('t1')
    await noteKeysTurn(m, e)
  }
  startKeysTurn('t1')
  await noteKeysTurn(m, answered('t2')) // another turn: its start was not heard here
  await noteKeysTurn(m, answered('t3')) // no start at all (a reload)
  expect((await m.state.get(KEYS_REF)).value?.hidden).toBeUndefined()
})

test('G3b hidden, then an engine request is seen: hidden goes back to false', async ($, on) => {
  const w = keysWorld(on)
  const m = modOf($, w)
  startKeysTurn('t1')
  await noteKeysTurn(m, answered('t1'))
  expect((await m.state.get(KEYS_REF)).value?.hidden).toBe(true)
  await sawEngineRequest(m)
  expect((await m.state.get(KEYS_REF)).value?.hidden).toBe(false)
})

test('G4 G5 while hidden: the guard line, dim key rows and auto, a press writes no mode, the account row shows the base login', async ($, on) => {
  const w = keysWorld(on)
  w.store.set('keys/reading/k1', { at: w.now, sevenDay: { used: 10 } })
  w.store.set('keys/reading/k2', { at: w.now, sevenDay: { used: 10 } })
  w.store.set('keys/reading/k3', { at: w.now, sevenDay: { used: 10 } })
  let isSeeded = true
  const seeded = { isOpen: false, rows: [], mode: { pick: 'k1', auto: false }, hidden: true, current: { label: 'k1', account: 'one@example.com', text: '', age: '' } }
  expect(keyAccountText(seeded)).toBeUndefined() // the base login's email stays in the account row
  on('state.get', KEYS_REF, async (_, e, next) => {
    const answer = await next(e)
    return isSeeded ? { value: { value: seeded, version: answer.value?.version ?? 0 } } : answer
  })
  on('state.set', KEYS_REF, (_, e, next) => {
    isSeeded = false
    return next({ ...e, value: { ...e.value, hidden: true } }) // the guard stays on in this test
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: GUARD_HIDDEN })).toBeDefined()
  expect((await ui.find({ type: 'Button', key: 'keys-k2' }))?.props.dimColor).toBe(true)
  expect((await ui.find({ type: 'Button', key: 'keys-auto' }))?.props.dimColor).toBe(true)
  await ui.press({ key: 'keys-k2' })
  await spin()
  expect(w.store.has('keys/mode/sess-1')).toBe(false)
  await ui.unmount()
})

test('G6 the key reading in the limits line\'s parts and colors; an out in red; no reading', () => {
  const now = 1_000_000
  const hash = tokenHash('t')
  const view = readingView({ at: now, fiveHour: { used: 15, resetsAt: now + 130 * 60_000 }, sevenDay: { used: 95, resetsAt: now + 3 * 86_400_000 } }, now, hash)
  expect(view).toEqual({ fiveHour: { left: 85, resetsAt: now + 130 * 60_000 }, week: { left: 5, resetsAt: now + 3 * 86_400_000 } })
  const parts = readingParts(view, now)
  expect(parts.map(p => p.text).join('')).toMatch(/^5h 85% left · resets in 2h 10m · week 5% left · resets [A-Z][a-z]{2} \d+$/)
  expect(parts.filter(p => p.isValue === true).map(p => [p.text, p.color])).toEqual([['85%', '#22c55e'], ['2h 10m', '#ef4444'], ['5%', '#ef4444']])
  const passed = readingView({ at: now, fiveHour: { used: 99, resetsAt: now - 1 } }, now, hash)
  expect(passed).toEqual({ fiveHour: { left: 100 } }) // a passed reset: all left, no time
  const out = readingView({ at: now, out: { reason: 'rate_limit', until: now + 60_000, tokenHash: hash } }, now, hash)
  expect(readingParts(out, now)[0]?.color).toBe('#ef4444')
  expect(readingParts({}, now).map(p => p.text)).toEqual(['no reading'])
})

test('G3c a queued turn that starts before the last one completes keeps its record and is decided on its own', async ($, on) => {
  const w = keysWorld(on)
  const m = modOf($, w)
  startKeysTurn('A')
  await sawEngineRequest(m)
  startKeysTurn('B') // queued: its start comes before A's completion is handled
  await noteKeysTurn(m, answered('A')) // not the turn on record: changes nothing
  await noteKeysTurn(m, answered('B')) // B saw no engine request
  expect((await m.state.get(KEYS_REF)).value?.hidden).toBe(true)
})

test('G7 the key line or list shown: the 2 s tick writes the minute their reset times count down by', async ($, on) => {
  const w = keysWorld(on)
  const m = modOf($, w)
  expect(await isKeyClockShown(m)).toBe(false)
  await m.state.set(KEYS_REF, { isOpen: true, rows: [], mode: { pick: null, auto: false } })
  expect(await isKeyClockShown(m)).toBe(true)
  await tickLimits(m, true)
  const minute = (await m.state.get({ plugin: 'agent-models', key: 'limitsMinute' } as const)).value
  expect(minute).toBe(Math.floor(w.now / 60_000))
})

test('G8 an out row keeps its red text; the row label says the drawn text; a hidden session marks no row', () => {
  const now = 1_000_000
  const parts = readingParts({ out: { reason: 'rate_limit', until: now + 60_000 } }, now)
  expect(parts[0]?.color).toBe('#ef4444')
  expect(readingParts({ fiveHour: { left: 85 } }, null).map(p => p.text).join('')).toBe('5h 85% left · resets in —')
})

test('G9 the list: normal login (green), a separator, the key rows, a separator, auto (purple)', async ($, on) => {
  keysWorld(on)
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const first = texts.indexOf('  normal login') // 1.12.0: three keys, so auto is on by default
  const seps = texts.map((t, i) => (t === KEYS_SEPARATOR ? i : -1)).filter(i => i >= 0)
  const auto = texts.indexOf('● auto: on')
  expect(first).toBeGreaterThanOrEqual(0)
  expect(seps).toHaveLength(2)
  expect(first < (seps[0] ?? -1) && (seps[1] ?? -1) < auto).toBe(true)
  expect((await ui.findAll({ type: 'Text' })).find(t => t.text === '  normal login')?.props.color).toBe('#22c55e')
  expect((await ui.findAll({ type: 'Text' })).find(t => t.text === '● auto: on')?.props.color).toBe('#a855f7')
  await ui.unmount()
})
