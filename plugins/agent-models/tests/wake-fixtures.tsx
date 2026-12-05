import type { Engine, Mounted } from 'claude-code/testing'
import type { On, PromptSubmitResult, SessionMessage } from 'claude-code'

import type { Wake } from '../types'
import { WAKE_TEXT } from '../hooks/wake'
import { gate, macrotask } from './asked-fixtures'
import { openFromEnd, pressMessages } from './messages-fixtures'
import { BAND, ok, ownClock, spin } from './limits-fixtures'
import type { OwnClock } from './limits-fixtures'

// The helpers of the wake tests (wake.test.tsx): a session whose clock the test steers by hand, every state write of the wake,
// every toast and every prompt the wake sent, and a prompt hook the test can hold or make refuse. Not a test file.

export { BAND, gate, spin }
export type Ui = Mounted<'terminal' | 'desktop', 'AbovePrompt'>

export const WAKE_KEY = { plugin: 'agent-models', key: 'wake' } as const
export const MIN = 60_000
export const H = 60 * MIN
export const START = Date.UTC(2026, 10, 24, 10, 0, 10) // 10 s into a clock minute
export const TEXT = WAKE_TEXT // 1.12.0: the owner's new wake text
export const ON_TOAST = 'wake: on — every 1 h of quiet, the first at +1h; press again to stop'

export type Sent = { text: string; origin: unknown }
export type StoreHook = (key: string, value?: unknown) => undefined | Promise<void> | { deny: string }
export type WakeWorld = {
  sid: string // 1.18.0: the session id the engine answers; a test moves the session by changing it
  onGet: StoreHook | undefined // 1.18.0: a store read of this key waits (a Promise) or is refused (`{ deny }`)
  onSet: StoreHook | undefined // the same for a store write; the write lands after the Promise settles
  store: Map<string, unknown> // 1.18.0: the shared store (the off mark, the prompt list, the sent texts)
  clk: OwnClock
  writes: Wake[] // every state write of the wake, in order
  keys: string[] // the key of every state write of the mod
  toasts: string[]
  sent: Sent[] // every prompt that reached the bottom of the prompt chain
  events: string[] // `write:null` and `end`, in the order they happened
  holds: Record<number, Promise<void>> // the n-th prompt (from 0) waits for this before it settles
  behave: (n: number) => PromptSubmitResult | undefined // undefined: accept (a hook that throws is skipped: the call then rejects, nothing beneath answers)
  afterRead: (() => Promise<void>) | undefined // each read of the wake waits for this after it read (the answer is fixed), until the test unsets it
  isWriteRefused: boolean // the engine refuses a write of the wake
}

/** The newest stored wake: undefined before the first write. */
export const lastWake = (w: WakeWorld): Wake | undefined => w.writes.at(-1)
export const wakeToasts = (w: WakeWorld): string[] => w.toasts.filter(t => t.startsWith('wake'))

/** A started session under the mod with a hand-steered clock (`w.clk`); `seed` is a stored wake the session already holds (a reload kept it). */
// 1.12.0: the wake is on by default; the 1.7.0 tests start from a session the person turned off (`isDefaultOn` false), so
// their off state stays off. A test of the default passes `isDefaultOn: true` (no off mark in the store).
export const wakeWorld = async ($: Engine, on: On, o: { now?: number; seed?: Wake; isDefaultOn?: boolean } = {}): Promise<WakeWorld> => {
  const clk = ownClock(on, o.now ?? START)
  const store = new Map<string, unknown>(o.isDefaultOn === true ? [] : [['wake/off/sess-w', true]])
  on('session.id', () => ({ value: w.sid }))
  on('store.get', async (_, e) => {
    const r = w.onGet?.(e.key)
    if (r instanceof Promise) await r
    else if (r !== undefined) return r
    return { value: store.get(e.key) }
  })
  on('store.set', async (_, e) => {
    const r = w.onSet?.(e.key, e.value)
    if (r instanceof Promise) await r
    else if (r !== undefined) return r
    store.set(e.key, JSON.parse(JSON.stringify(e.value)) as unknown)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    store.delete(e.key)
    return { value: undefined }
  })
  const w: WakeWorld = { sid: 'sess-w', onGet: undefined, onSet: undefined, store, clk, writes: [], keys: [], toasts: [], sent: [], events: [], holds: {}, behave: () => undefined, afterRead: undefined, isWriteRefused: false }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [] }))
  on('session.identity', () => ({ value: { deny: 'not a managed mod' } }))
  on('process.run', () => ({ value: ok(JSON.stringify({ loggedIn: false })) }))
  on('session.end', (_, e) => {
    w.events.push('end')
    return { sessionId: e.sessionId }
  })
  on('state.set', (_, e, next) => {
    w.keys.push(e.key)
    if (e.plugin === 'agent-models' && e.key === 'wake') {
      const value: Wake = e.value === null ? null : JSON.parse(JSON.stringify(e.value))
      w.writes.push(value)
      if (value === null) w.events.push('write:null')
    }
    return next(e)
  })
  // hooks beneath the plugins are registered before the first call on `$` (the session start below)
  let isWritten = false
  on('state.set', WAKE_KEY, (_, e, next) => {
    if (w.isWriteRefused) return { deny: 'the store said no' }
    isWritten = true
    return next(e)
  })
  const seed = o.seed
  on('state.get', WAKE_KEY, async (_, e, next) => {
    const answer = seed !== undefined && !isWritten ? { value: { value: seed, version: 0 } } : await next(e)
    await w.afterRead?.()
    return answer
  })
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  let calls = 0
  on('prompt.submit', async (_, e) => {
    const n = calls
    calls += 1
    w.sent.push({ text: e.text, origin: e.origin })
    await w.holds[n]
    return w.behave(n) ?? { text: e.text }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await spin()
  return w
}

// The engine asks for the timer's next period a moment AFTER the last one ran (and after the redraw its writes cause); a clock moved before
// that has no period to resolve and the tick is lost. So the clock moves only once a period is pending (bounded: 1 s of real time).
export const untilPeriod = async (clk: OwnClock): Promise<void> => {
  for (let i = 0; i < 200 && !clk.isWaiting(); i += 1) await macrotask(5)
}

/** The clock moves `ms` on and one period of the 2 s timer runs (once it is pending); resolves when the tick's call has returned. */
export const tick = async (w: WakeWorld, ms: number): Promise<void> => {
  await untilPeriod(w.clk)
  await w.clk.tick(ms)
}

/** The same, then time for what the tick started. */
export const advance = async (w: WakeWorld, ms: number): Promise<void> => {
  await tick(w, ms)
  await spin()
}

export const mountBand = ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') => $.ui.mount({ ...BAND, props: { ...BAND.props, isCollapsed: false }, surface })
export const wakeButton = (ui: Ui) => ui.find({ type: 'Button', key: 'wake' })
// 1.18.0: the button opens the list; the on/off toggle is the list's first row. This is the old press: open, toggle, close.
export const pressWake = async (ui: Ui) => {
  await ui.press({ key: 'wake' })
  await spin()
  await ui.redraw()
  await ui.press({ key: 'wake-toggle' })
  await spin()
  await ui.redraw()
  await ui.press({ key: 'wake' })
  await spin()
  await ui.redraw()
}
/** The label the button draws now. */
export const labelOf = async (ui: Ui): Promise<string | undefined> => {
  const button = await wakeButton(ui)
  const label = button?.props.label
  return typeof label === 'string' ? label : undefined
}
export const wakeText = (ui: Ui) => ui.find({ type: 'Text', text: /^wake / })

// --- 1.18.0: the wake list (tests/wake-prompts.test.tsx, tests/wake-review.test.tsx) ---

export const pressKey = async (ui: Ui, key: string) => {
  await ui.press({ key })
  await spin()
  await ui.redraw()
}
export const openList = (ui: Ui) => pressKey(ui, 'wake')
const addField = async (ui: Ui) => (await ui.findAll({ type: 'Input' })).find(x => x.key?.startsWith('wake-add'))
export const addPrompt = async (ui: Ui, text: string) => {
  const field = await addField(ui)
  await ui.input({ key: field?.key ?? 'wake-add', text })
  await spin()
  await ui.redraw()
}
export const hasButton = async (ui: Ui, key: string): Promise<boolean> => (await ui.find({ type: 'Button', key })) !== undefined
export const hasText = async (ui: Ui, text: string | RegExp): Promise<boolean> => (await ui.find({ type: 'Text', text })) !== undefined
/** The wake due: it arms by default, then an hour of quiet passes. */
export const dueNow = async (w: WakeWorld) => {
  await advance(w, 2_000)
  await advance(w, H)
  await spin()
}
/** A session with no transcript file: the last-answer list reads these engine rows (a wake line and a question). */
export const asRows = (rows: { text: string; uuid: string }[]): SessionMessage[] => rows.map(r => ({ role: 'user', text: r.text, toolUses: [], uuid: r.uuid }))
export const shownQuestions = async (ui: Ui): Promise<string[]> => {
  await openFromEnd(ui) // 1.19.0: the list opens from the messages menu
  await spin()
  await ui.redraw()
  const keys = (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '').filter(k => k.startsWith('answer-q-'))
  await pressMessages(ui) // closed again (`messages ▴`)
  return keys
}
