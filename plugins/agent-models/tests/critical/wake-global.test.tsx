// A wake prompt can be made global: it then lives in `wake/global`, shared by every session of this OS user. Each session keeps its own
// pause of a global prompt; `on in all sessions` raises a revision on the prompt, so an older pause stops counting and no other session's
// key is written. A second session is a new session id on the same store.
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { GLOBAL_KEY, WAKE_GLOBAL_LIMIT } from '../../hooks/wake-global'
import { promptsKey, WAKE_PROMPT_LIMIT } from '../../hooks/wake-prompts'
import { GLOBAL_SKIPPED_NOTE } from '../../hooks/wake'
import { addPrompt, advance, H, mountBand, openList, pressKey, spin, TEXT, wakeWorld } from '../wake-fixtures'
import type { WakeWorld } from '../wake-fixtures'

type StoredGlobal = { items: { id: number; text: string; onRev: number }[]; nextId: number }
type StoredList = { items: { id: number; text: string; isPaused: boolean }[]; nextId: number; isDefaultPaused: boolean }

const S1 = 'sess-w' // the session id the fixture's world starts with
const S2 = 'sess-two'
const globals = (w: WakeWorld): StoredGlobal | undefined => w.store.get(GLOBAL_KEY) as StoredGlobal | undefined
const listOf = (w: WakeWorld): StoredList | undefined => w.store.get(promptsKey(S1)) as StoredList | undefined
const globalTexts = (w: WakeWorld): string[] => globals(w)?.items.map(x => x.text) ?? []
const localRows = (w: WakeWorld): [string, boolean][] => listOf(w)?.items.map(x => [x.text, x.isPaused]) ?? []

/** The session id moves to `sid`: a session end and a start on the same store. */
const startSession = async ($: Engine, w: WakeWorld, sid: string): Promise<void> => {
  await $.session.end({ reason: 'clear', sessionId: w.sid, resume: { id: sid } })
  w.sid = sid
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await spin()
}
/** What the next wake of the session sends (one submit, or none). */
const nextWake = async (w: WakeWorld): Promise<string | undefined> => {
  const before = w.sent.length
  await advance(w, 2_000) // armed by default (a session start disarms the wake)
  await advance(w, H)
  expect(w.sent.length - before, 'a wake is one submit or none').toBeLessThanOrEqual(1)
  return w.sent.length > before ? w.sent.at(-1)?.text : undefined
}

const available: StoredGlobal = { items: [{ id: 1, text: 'shared', onRev: 0 }], nextId: 2 } // global, played in no session

test('a global prompt is sent only by the session that played it', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  w.store.set(GLOBAL_KEY, available)
  const ui = await mountBand($)
  await openList(ui)
  expect(await nextWake(w), 'before any play').toBe(TEXT)
  await pressKey(ui, 'wake-gpause-1')
  expect(await nextWake(w)).toBe(`${TEXT}\n\nshared`)
  await ui.unmount()
  await startSession($, w, S2)
  expect(await nextWake(w), 'the second session never played it').toBe(TEXT)
})

test('`on in all sessions` makes every session send the prompt, over its older pause; a later pause counts for its own session only', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  w.store.set(GLOBAL_KEY, available)
  const paused = { items: [], nextId: 1, isDefaultPaused: false, global: { '1': { isPaused: true, rev: 0 } } }
  w.store.set(promptsKey(S2), paused)
  const ui = await mountBand($)
  await openList(ui)
  await pressKey(ui, 'wake-gmenu-1')
  await pressKey(ui, 'wake-gon-1')
  await ui.unmount()
  await startSession($, w, S2)
  expect(await nextWake(w)).toBe(`${TEXT}\n\nshared`)
  expect(w.store.get(promptsKey(S2)), 'the key of another session is never written').toEqual(paused)
  const two = await mountBand($)
  await openList(two)
  await pressKey(two, 'wake-gpause-1')
  expect(await nextWake(w)).toBe(TEXT)
  await two.unmount()
  await startSession($, w, S1)
  expect(await nextWake(w)).toBe(`${TEXT}\n\nshared`)
})

test('a prompt made global and local again is never lost, keeps its pause, and leaves the other sessions', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'alpha')
  await addPrompt(ui, 'beta')
  await pressKey(ui, 'wake-pause-2')
  await pressKey(ui, 'wake-global-1')
  await pressKey(ui, 'wake-global-2')
  expect(globalTexts(w)).toEqual(['alpha', 'beta'])
  expect(localRows(w)).toEqual([])
  expect(await nextWake(w), 'global: active stays active, paused stays paused').toBe(`${TEXT}\n\nalpha`)
  for (const key of ['wake-gmenu-1', 'wake-glocal-1', 'wake-gmenu-2', 'wake-glocal-2']) await pressKey(ui, key)
  expect(globalTexts(w)).toEqual([])
  expect(localRows(w)).toEqual([['alpha', false], ['beta', true]])
  expect(await nextWake(w), 'local again').toBe(`${TEXT}\n\nalpha`)
  await ui.unmount()
  await startSession($, w, S2)
  expect(await nextWake(w)).toBe(TEXT)
})

const mine: StoredList = { items: [{ id: 1, text: 'mine', isPaused: false }], nextId: 2, isDefaultPaused: false }
const shared: StoredGlobal = { items: [{ id: 1, text: 'shared', onRev: 5 }], nextId: 2 }
for (const c of [
  { name: 'a good value', value: shared, sent: `${TEXT}\n\nmine\n\nshared` },
  { name: 'one prompt whose revision is a text, beside a good one', value: { items: [...shared.items, { id: 2, text: 'broken', onRev: '5' }], nextId: 3 }, sent: `${TEXT}\n\nmine` },
  { name: 'more prompts than the limit', value: { items: Array.from({ length: WAKE_GLOBAL_LIMIT + 1 }, (_, i) => ({ id: i + 1, text: `p${i}`, onRev: 1 })), nextId: 99 }, sent: `${TEXT}\n\nmine` },
]) {
  test(`a wake never sends half of a broken global list: ${c.name}`, async ($, on) => {
    const w = await wakeWorld($, on, { isDefaultOn: true })
    w.store.set(promptsKey(S1), mine)
    w.store.set(GLOBAL_KEY, c.value)
    expect(await nextWake(w)).toBe(c.sent)
  })
}

test('while the global list cannot be read, a wake sends the own prompts and says so, and no change overwrites the global list', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  w.store.set(promptsKey(S1), mine)
  w.store.set(GLOBAL_KEY, shared)
  const ui = await mountBand($)
  await openList(ui)
  w.onGet = key => (key === GLOBAL_KEY ? { deny: 'the store is unreadable' } : undefined)
  expect(await nextWake(w)).toBe(`${TEXT}\n\nmine`)
  expect(w.toasts.filter(t => t === GLOBAL_SKIPPED_NOTE)).toHaveLength(1)
  await pressKey(ui, 'wake-global-1')
  expect(globals(w)).toEqual(shared)
  expect(localRows(w)).toEqual([['mine', false]])
  await ui.unmount()
})

// A move writes the new place first, then leaves the old one: a write that fails between them leaves the prompt in both places.
const failures: { name: string; stored: { list: StoredList; global?: StoredGlobal }; press: string[]; fails: string; global: string[]; local: [string, boolean][]; sent: string }[] = [
  { name: 'to global, the global list is not written', stored: { list: mine }, press: ['wake-global-1'], fails: GLOBAL_KEY, global: [], local: [['mine', false]], sent: `${TEXT}\n\nmine` },
  { name: 'to global, the session list is not written', stored: { list: mine }, press: ['wake-global-1'], fails: promptsKey(S1), global: ['mine'], local: [['mine', false]], sent: `${TEXT}\n\nmine` },
  { name: 'to local, the global list is not written: the text is sent once', stored: { list: { ...mine, items: [] }, global: shared }, press: ['wake-gmenu-1', 'wake-glocal-1'], fails: GLOBAL_KEY, global: ['shared'], local: [['shared', false]], sent: `${TEXT}\n\nshared` },
  { name: 'a paused one to local, the global list is not written: it stays paused', stored: { list: { ...mine, items: [] }, global: shared }, press: ['wake-gpause-1', 'wake-gmenu-1', 'wake-glocal-1'], fails: GLOBAL_KEY, global: ['shared'], local: [['shared', true]], sent: TEXT },
]
for (const c of failures) {
  test(`a move of a prompt that fails half way never loses it: ${c.name}`, async ($, on) => {
    const w = await wakeWorld($, on, { isDefaultOn: true })
    w.store.set(promptsKey(S1), c.stored.list)
    if (c.stored.global !== undefined) w.store.set(GLOBAL_KEY, c.stored.global)
    const ui = await mountBand($)
    await openList(ui)
    w.onSet = key => (key === c.fails ? { deny: 'the write failed' } : undefined)
    for (const key of c.press) await pressKey(ui, key)
    w.onSet = undefined
    expect(globalTexts(w)).toEqual(c.global)
    expect(localRows(w)).toEqual(c.local)
    expect(await nextWake(w)).toBe(c.sent)
    await ui.unmount()
  })
}

const fullList: StoredList = { items: Array.from({ length: WAKE_PROMPT_LIMIT }, (_, i) => ({ id: i + 1, text: `p${i}`, isPaused: false })), nextId: WAKE_PROMPT_LIMIT + 1, isDefaultPaused: false }
const fullGlobal: StoredGlobal = { items: Array.from({ length: WAKE_GLOBAL_LIMIT }, (_, i) => ({ id: i + 1, text: `g${i}`, onRev: 0 })), nextId: WAKE_GLOBAL_LIMIT + 1 }
for (const c of [
  { name: 'to a full global list', list: mine, global: fullGlobal, press: ['wake-global-1'] },
  { name: 'to a full session list', list: fullList, global: shared, press: ['wake-gmenu-1', 'wake-glocal-1'] },
]) {
  test(`a move that has no room writes nothing: ${c.name}`, async ($, on) => {
    const w = await wakeWorld($, on, { isDefaultOn: true })
    w.store.set(promptsKey(S1), c.list)
    w.store.set(GLOBAL_KEY, c.global)
    const ui = await mountBand($)
    await openList(ui)
    const written: string[] = []
    w.onSet = key => void written.push(key)
    for (const key of c.press) await pressKey(ui, key)
    expect(written.filter(k => k === GLOBAL_KEY || k === promptsKey(S1))).toEqual([])
    expect(globals(w)).toEqual(c.global)
    expect(listOf(w)).toEqual(c.list)
    await ui.unmount()
  })
}
