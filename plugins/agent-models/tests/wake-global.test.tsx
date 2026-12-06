import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { GLOBAL_CONFLICT, GLOBAL_FULL, GLOBAL_KEY, WAKE_GLOBAL_LIMIT } from '../hooks/wake-global'
import { ALL_PAUSED_NOTE, PROMPT_FULL, promptsKey, promptsOf, WAKE_PROMPT_LIMIT } from '../hooks/wake-prompts'
import { addPrompt, advance, dueNow, H, hasButton, hasText, mountBand, MIN, openList, pressKey, spin, TEXT, wakeWorld } from './wake-fixtures'
import type { Ui, WakeWorld } from './wake-fixtures'

// 1.20.0 (research/PLAN_agent_models_1_20_0.md, GW1-GW11): a wake prompt can be made global: it then lives in `wake/global`, shared by every
// session of this OS user. `on in all sessions` is a revision counter (`onRev`) on the global prompt, so no other session's key is
// rewritten; a session's own pause state of a global prompt is `global: { [id]: { isPaused, rev } }` in its list. A second session is a
// new session id on the same store (`startSession`). Every id and key below is read from the production functions or the store.

type StoredGlobal = { items: { id: number; text: string; onRev: number }[]; nextId: number }
type StoredList = { items: { id: number; text: string; isPaused: boolean }[]; nextId: number; isDefaultPaused: boolean; global?: Record<string, { isPaused: boolean; rev: number }> }

const S1 = 'sess-w' // the session id the fixture's world starts with
const S2 = 'sess-two'
const S3 = 'sess-three'
const press = pressKey
const globals = (w: WakeWorld): StoredGlobal | undefined => w.store.get(GLOBAL_KEY) as StoredGlobal | undefined
const listOf = (w: WakeWorld, sid: string): StoredList | undefined => w.store.get(promptsKey(sid)) as StoredList | undefined
const localId = (w: WakeWorld, sid: string, text: string): number => {
  const id = listOf(w, sid)?.items.find(x => x.text === text)?.id
  expect(id, `the local prompt ${text} of ${sid}`).toBeDefined()
  return id ?? 0
}
const globalId = (w: WakeWorld, text: string): number => {
  const id = globals(w)?.items.find(x => x.text === text)?.id
  expect(id, `the global prompt ${text}`).toBeDefined()
  return id ?? 0
}
const globalTexts = (w: WakeWorld): string[] => globals(w)?.items.map(x => x.text) ?? []
const stateOf = (w: WakeWorld, sid: string, gid: number) => listOf(w, sid)?.global?.[String(gid)]
const label = async (ui: Ui, key: string): Promise<unknown> => (await ui.find({ type: 'Button', key }))?.props.label
const buttonKeys = async (ui: Ui): Promise<string[]> => (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '')

/** The session id moves to `sid` (a session end and a start on the same store); the old band is the test's to unmount. */
const startSession = async ($: Engine, w: WakeWorld, sid: string): Promise<void> => {
  await $.session.end({ reason: 'clear', sessionId: w.sid, resume: { id: sid } })
  w.sid = sid
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await spin()
}
/** A session with its list open. */
const enter = async ($: Engine, w: WakeWorld, sid: string): Promise<Ui> => {
  await startSession($, w, sid)
  const ui = await mountBand($)
  await openList(ui)
  return ui
}
/** The texts the next wake of the session in `w.sid` sends (one submit, or none). */
const nextWake = async (w: WakeWorld): Promise<string | undefined> => {
  const before = w.sent.length
  await advance(w, 2_000) // armed by default (a session start disarms the wake)
  await advance(w, H)
  expect(w.sent.length - before, 'a wake is one submit or none').toBeLessThanOrEqual(1)
  return w.sent.length > before ? w.sent.at(-1)?.text : undefined
}
/** The first session: `alpha` (active) and `beta` (paused) are the person's prompts, both then made global. */
const twoGlobals = async ($: Engine, w: WakeWorld): Promise<Ui> => {
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'alpha')
  await addPrompt(ui, 'beta')
  await press(ui, `wake-pause-${localId(w, S1, 'beta')}`)
  await press(ui, `wake-global-${localId(w, S1, 'alpha')}`)
  await press(ui, `wake-global-${localId(w, S1, 'beta')}`)
  return ui
}

test('GW1 a local prompt\'s global press moves it to wake/global and out of the session list; this session\'s next wake sends what it sent', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'alpha')
  await addPrompt(ui, 'beta')
  const [a, b] = [localId(w, S1, 'alpha'), localId(w, S1, 'beta')]
  await press(ui, `wake-pause-${b}`)
  expect(await label(ui, `wake-global-${a}`), 'a local row has a global button').toBe('global')
  await press(ui, `wake-global-${a}`)
  const ga = globalId(w, 'alpha')
  expect(globals(w)).toEqual({ items: [{ id: ga, text: 'alpha', onRev: 0 }], nextId: ga + 1 })
  expect(listOf(w, S1)?.items.map(x => x.text), 'removed from the session list').toEqual(['beta'])
  expect(stateOf(w, S1, ga), 'this session keeps the state (active) from now on').toEqual({ isPaused: false, rev: 0 })
  await press(ui, `wake-global-${b}`)
  const gb = globalId(w, 'beta')
  expect(stateOf(w, S1, gb)).toEqual({ isPaused: true, rev: 0 })
  expect(listOf(w, S1)?.items).toEqual([])
  expect(await hasButton(ui, `wake-global-${a}`), 'the local row is gone').toBe(false)
  expect(await label(ui, `wake-gmenu-${ga}`)).toBe('global ▾')
  expect(await label(ui, `wake-gpause-${ga}`)).toBe('⏸')
  expect(await label(ui, `wake-gpause-${gb}`)).toBe('▶')
  await dueNow(w)
  expect(w.sent.map(s => s.text), 'active stays active, paused stays paused').toEqual([`${TEXT}\n\nalpha`])
  await ui.unmount()
})

test('GW2 a second session shows the global prompt paused and does not send it; a play there sends it from that session only', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const first = await twoGlobals($, w)
  const [ga, gb] = [globalId(w, 'alpha'), globalId(w, 'beta')]
  await first.unmount()
  const ui = await enter($, w, S2)
  expect(await hasText(ui, 'global · alpha')).toBe(true)
  expect(await label(ui, `wake-gpause-${ga}`), 'available, not active').toBe('▶')
  expect(await label(ui, `wake-gpause-${gb}`)).toBe('▶')
  await dueNow(w)
  expect(w.sent.map(s => s.text), 'the second session sends the default alone').toEqual([TEXT])
  await press(ui, `wake-gpause-${ga}`)
  expect(await label(ui, `wake-gpause-${ga}`)).toBe('⏸')
  expect(stateOf(w, S2, ga)).toEqual({ isPaused: false, rev: 0 })
  expect(globals(w)?.items.find(x => x.id === ga)?.onRev, 'a play is this session\'s only').toBe(0)
  expect(await nextWake(w)).toBe(`${TEXT}\n\nalpha`)
  await ui.unmount()
  const third = await enter($, w, S3)
  await advance(w, 2_000)
  expect(await nextWake(w), 'a third session never played it').toBe(TEXT)
  await third.unmount()
})

test('GW3 on in all sessions makes it active in every session (older pauses no longer count, their keys are not written); a later pause is that session\'s only', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const first = await twoGlobals($, w) // alpha active here, beta paused here
  const [ga, gb] = [globalId(w, 'alpha'), globalId(w, 'beta')]
  await first.unmount()
  const two = await enter($, w, S2)
  await advance(w, MIN)
  await press(two, `wake-gpause-${gb}`) // played in the second session
  await press(two, `wake-gpause-${gb}`) // and paused again: an old pause entry of the second session
  expect(stateOf(w, S2, gb)?.isPaused).toBe(true)
  await two.unmount()
  const kept = JSON.stringify(w.store.get(promptsKey(S2)))
  const one = await enter($, w, S1)
  await advance(w, MIN)
  await press(one, `wake-gmenu-${gb}`)
  expect(await hasButton(one, `wake-gon-${gb}`)).toBe(true)
  await press(one, `wake-gon-${gb}`)
  expect(globals(w)?.items.find(x => x.id === gb)?.onRev, 'the revision went up by one').toBe(1)
  expect(await hasButton(one, `wake-gon-${gb}`), 'the drop-down closed').toBe(false)
  expect(await nextWake(w)).toBe(`${TEXT}\n\nalpha\n\nbeta`)
  await one.unmount()
  await startSession($, w, S2)
  await advance(w, 2_000)
  expect(await nextWake(w), 'the second session\'s older pause no longer counts').toBe(`${TEXT}\n\nbeta`)
  expect(JSON.stringify(w.store.get(promptsKey(S2))), 'its key was not written').toBe(kept)
  await startSession($, w, S3)
  await advance(w, 2_000)
  expect(await nextWake(w), 'a session started after sends it too').toBe(`${TEXT}\n\nbeta`)
  expect(ga).toBeGreaterThan(0)
  // a later pause in one session pauses it there only
  const three = await mountBand($)
  await openList(three)
  await advance(w, MIN)
  await press(three, `wake-gpause-${gb}`)
  expect(stateOf(w, S3, gb)?.isPaused).toBe(true)
  expect(await nextWake(w)).toBe(TEXT)
  await three.unmount()
  await startSession($, w, S2)
  await advance(w, 2_000)
  expect(await nextWake(w), 'the second session still sends it').toBe(`${TEXT}\n\nbeta`)
})

test('GW4 make local moves it back into this session\'s list (state kept) and removes it from wake/global; the other session no longer shows or sends it', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const first = await twoGlobals($, w) // alpha active, beta paused in this session
  const [ga, gb] = [globalId(w, 'alpha'), globalId(w, 'beta')]
  await press(first, `wake-gmenu-${ga}`)
  expect(await label(first, `wake-gmenu-${ga}`)).toBe('global ▴')
  await press(first, `wake-glocal-${ga}`)
  await press(first, `wake-gmenu-${gb}`)
  await press(first, `wake-glocal-${gb}`)
  expect(globalTexts(w), 'removed from wake/global').toEqual([])
  expect(listOf(w, S1)?.items.map(x => ({ text: x.text, isPaused: x.isPaused })), 'back in the list, state kept').toEqual([{ text: 'alpha', isPaused: false }, { text: 'beta', isPaused: true }])
  expect(await hasButton(first, `wake-glocal-${ga}`)).toBe(false)
  expect(await hasButton(first, `wake-global-${localId(w, S1, 'alpha')}`), 'a local row again').toBe(true)
  expect(await nextWake(w)).toBe(`${TEXT}\n\nalpha`)
  await first.unmount()
  const two = await enter($, w, S2)
  expect(await hasText(two, 'global · alpha')).toBe(false)
  expect(await buttonKeys(two)).not.toContain(`wake-gmenu-${ga}`)
  await advance(w, 2_000)
  expect(await nextWake(w)).toBe(TEXT)
  await two.unmount()
})

test('GW5 a global prompt\'s edit changes its text in both sessions, delete removes it from both, up and down move it among the global rows', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const first = await twoGlobals($, w)
  const [ga, gb] = [globalId(w, 'alpha'), globalId(w, 'beta')]
  await press(first, `wake-gup-${gb}`)
  expect(globalTexts(w)).toEqual(['beta', 'alpha'])
  await press(first, `wake-gup-${gb}`) // the first row: no wrap
  expect(globalTexts(w)).toEqual(['beta', 'alpha'])
  await press(first, `wake-gdown-${gb}`)
  expect(globalTexts(w)).toEqual(['alpha', 'beta'])
  await press(first, `wake-gedit-${ga}`)
  expect((await first.find({ type: 'Input', key: 'wake-gediting' }))?.props.value).toBe('alpha')
  await first.input({ key: 'wake-gediting', text: 'alpha, edited' })
  await spin()
  await first.redraw()
  expect(globalTexts(w)).toEqual(['alpha, edited', 'beta'])
  expect(await hasText(first, 'global · alpha, edited')).toBe(true)
  await first.unmount()
  const two = await enter($, w, S2)
  expect(await hasText(two, 'global · alpha, edited'), 'the new text in the second session').toBe(true)
  await press(two, `wake-gpause-${ga}`)
  expect(await nextWake(w)).toBe(`${TEXT}\n\nalpha, edited`)
  await press(two, `wake-gdelete-${ga}`)
  expect(globalTexts(w)).toEqual(['beta'])
  expect(await hasText(two, /alpha/)).toBe(false)
  expect(await nextWake(w)).toBe(TEXT)
  await two.unmount()
  const one = await enter($, w, S1)
  expect(await hasText(one, /alpha/), 'gone from the first session too').toBe(false)
  expect(await hasText(one, 'global · beta')).toBe(true)
  await one.unmount()
})

test('GW6 a wake sends the default, the active local prompts, then the active global ones, in one submit; every prompt paused sends nothing', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'g-one')
  await addPrompt(ui, 'local-one')
  await addPrompt(ui, 'g-two')
  await addPrompt(ui, 'local-two')
  await press(ui, `wake-global-${localId(w, S1, 'g-one')}`)
  await press(ui, `wake-global-${localId(w, S1, 'g-two')}`)
  expect(await dueNow(w).then(() => w.sent.map(s => s.text))).toEqual([`${TEXT}\n\nlocal-one\n\nlocal-two\n\ng-one\n\ng-two`])
  expect(w.sent, 'one submit').toHaveLength(1)
  const keys = await buttonKeys(ui)
  const at = (k: string): number => keys.indexOf(k)
  expect(at(`wake-pause-${localId(w, S1, 'local-two')}`), 'local rows above global rows').toBeLessThan(at(`wake-gpause-${globalId(w, 'g-one')}`))
  expect(at(`wake-gpause-${globalId(w, 'g-two')}`), 'global rows above the add button').toBeLessThan(at('wake-add'))
  await press(ui, 'wake-pause-default')
  await press(ui, `wake-pause-${localId(w, S1, 'local-one')}`)
  await press(ui, `wake-pause-${localId(w, S1, 'local-two')}`)
  expect(await hasText(ui, ALL_PAUSED_NOTE), 'a global prompt still active').toBe(false)
  expect(await nextWake(w)).toBe('g-one\n\ng-two')
  await press(ui, `wake-gpause-${globalId(w, 'g-one')}`)
  await press(ui, `wake-gpause-${globalId(w, 'g-two')}`)
  expect(await hasText(ui, ALL_PAUSED_NOTE)).toBe(true)
  expect(await nextWake(w), 'every prompt paused: nothing is sent').toBeUndefined()
  expect(w.sent).toHaveLength(2)
  await ui.unmount()
})

test('GW7 a broken wake/global reads as empty; an old session value has no global map; an unknown global id is ignored; a refused read sends the own texts', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const good = { items: [{ id: 1, text: 'shared', onRev: 5 }], nextId: 2 }
  const oldList = { items: [{ id: 1, text: 'mine', isPaused: false }], nextId: 2, isDefaultPaused: false } // the 1.19 shape: no `global`
  const bad: [string, unknown][] = [
    ['a string', 'text'],
    ['items that is no array', { items: 'x', nextId: 1 }],
    ['an empty text', { items: [{ id: 1, text: '', onRev: 0 }], nextId: 2 }],
    ['a duplicate id', { items: [{ id: 1, text: 'a', onRev: 0 }, { id: 1, text: 'b', onRev: 0 }], nextId: 2 }],
    ['a negative onRev', { items: [{ id: 1, text: 'a', onRev: -1 }], nextId: 2 }],
    ['no onRev', { items: [{ id: 1, text: 'a' }], nextId: 2 }],
    ['nextId 0', { items: [], nextId: 0 }],
    ['over the limit', { items: Array.from({ length: WAKE_GLOBAL_LIMIT + 1 }, (_, i) => ({ id: i + 1, text: `p${i}`, onRev: 0 })), nextId: 99 }],
  ]
  w.store.set(promptsKey(S1), oldList)
  expect(promptsOf(oldList).global ?? {}, 'an old value reads as an empty map').toEqual({})
  expect(promptsOf({ ...oldList, global: { '3': { isPaused: true, rev: 7 }, x: { isPaused: true, rev: 7 }, '4': { isPaused: 'no', rev: 7 } } }).global, 'only a well-formed entry is kept').toEqual({ '3': { isPaused: true, rev: 7 } })
  for (const [name, value] of bad) {
    w.store.set(GLOBAL_KEY, value)
    await startSession($, w, S1)
    const ui = await mountBand($)
    await openList(ui)
    expect(await buttonKeys(ui).then(k => k.filter(x => x.startsWith('wake-gmenu-'))), name).toEqual([])
    await ui.unmount()
    await advance(w, 2_000)
    expect(await nextWake(w), `${name}: the default alone`).toBe(`${TEXT}\n\nmine`)
  }
  // a good value: active (onRev > 0) in a session whose old value has no map
  w.store.set(GLOBAL_KEY, good)
  await startSession($, w, S1)
  await advance(w, 2_000)
  expect(await nextWake(w)).toBe(`${TEXT}\n\nmine\n\nshared`)
  // an entry for an id that is no global prompt is ignored
  w.store.set(promptsKey(S1), { ...oldList, global: { '99': { isPaused: false, rev: 10 ** 15 } } })
  await startSession($, w, S1)
  await advance(w, 2_000)
  expect(await nextWake(w)).toBe(`${TEXT}\n\nmine\n\nshared`)
  // a refused read of wake/global: the session's own active texts
  w.onGet = key => (key === GLOBAL_KEY ? { deny: 'the store is unreadable' } : undefined)
  expect(await nextWake(w)).toBe(`${TEXT}\n\nmine`)
  w.onGet = undefined
  // the next change stores a good value
  const ui = await mountBand($)
  await openList(ui)
  w.store.set(GLOBAL_KEY, bad[0]?.[1])
  await press(ui, `wake-global-${localId(w, S1, 'mine')}`)
  expect(globals(w)).toEqual({ items: [{ id: 1, text: 'mine', onRev: 0 }], nextId: 2 })
  await ui.unmount()
})

test('GW8 global ▾ opens the drop-down under its row and a second press closes it; the global limit refuses a 21st with the note', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await twoGlobals($, w)
  const [ga, gb] = [globalId(w, 'alpha'), globalId(w, 'beta')]
  expect(await hasButton(ui, `wake-gon-${ga}`)).toBe(false)
  await press(ui, `wake-gmenu-${ga}`)
  expect(await label(ui, `wake-gon-${ga}`)).toBe('on in all sessions')
  expect(await label(ui, `wake-glocal-${ga}`)).toBe('make local')
  const keys = await buttonKeys(ui)
  expect(keys.indexOf(`wake-gon-${ga}`), 'under its own row').toBeGreaterThan(keys.indexOf(`wake-gmenu-${ga}`))
  expect(keys.indexOf(`wake-glocal-${ga}`)).toBeLessThan(keys.indexOf(`wake-gpause-${gb}`))
  await press(ui, `wake-gmenu-${ga}`)
  expect(await hasButton(ui, `wake-gon-${ga}`), 'a second press closes').toBe(false)
  await press(ui, `wake-gmenu-${ga}`)
  await press(ui, `wake-gmenu-${gb}`)
  expect(await hasButton(ui, `wake-gon-${ga}`), 'another row\'s menu closes it').toBe(false)
  expect(await hasButton(ui, `wake-gon-${gb}`)).toBe(true)
  await press(ui, `wake-gpause-${ga}`)
  expect(await hasButton(ui, `wake-gon-${gb}`), 'any other button closes it').toBe(false)
  // the limit
  w.store.set(GLOBAL_KEY, { items: Array.from({ length: WAKE_GLOBAL_LIMIT }, (_, i) => ({ id: i + 1, text: `g${i}`, onRev: 0 })), nextId: WAKE_GLOBAL_LIMIT + 1 })
  await addPrompt(ui, 'one more')
  const before = JSON.stringify(w.store.get(GLOBAL_KEY))
  await ui.unmount()
  await startSession($, w, S1)
  const again = await mountBand($)
  await openList(again)
  await press(again, `wake-global-${localId(w, S1, 'one more')}`)
  expect(await hasText(again, GLOBAL_FULL)).toBe(true)
  expect(JSON.stringify(w.store.get(GLOBAL_KEY))).toBe(before)
  expect(listOf(w, S1)?.items.map(x => x.text), 'it stays local').toEqual(['one more'])
  await again.unmount()
})

type DrawnNode = { type?: string; key?: string; props?: Record<string, unknown>; children?: unknown[] }
const isDrawn = (x: unknown): x is DrawnNode => typeof x === 'object' && x !== null
const keyOf = (n: DrawnNode): unknown => n.key ?? n.props?.key
const siblingsOf = (tree: unknown, key: string): unknown[] | undefined => {
  if (!isDrawn(tree)) return undefined
  const kids = tree.children ?? []
  if (kids.some(k => isDrawn(k) && keyOf(k) === key)) return kids
  for (const k of kids) {
    const found = siblingsOf(k, key)
    if (found !== undefined) return found
  }
  return undefined
}
const afterPause = async (ui: Ui, key: string): Promise<unknown> => {
  const kids = siblingsOf(await ui.drawn(), key) ?? []
  const next = kids[kids.findIndex(k => isDrawn(k) && keyOf(k) === key) + 1]
  return isDrawn(next) ? { type: next.type, text: next.children?.[0] } : next
}

test('GW9 two spaces between a row\'s pause button and its text, on local and global rows; the global mark is drawn on a global row only', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'alpha')
  await addPrompt(ui, 'beta')
  await press(ui, `wake-global-${localId(w, S1, 'alpha')}`)
  const ga = globalId(w, 'alpha')
  const lb = localId(w, S1, 'beta')
  expect(await afterPause(ui, 'wake-pause-default')).toEqual({ type: 'Text', text: '  ' })
  expect(await afterPause(ui, `wake-pause-${lb}`)).toEqual({ type: 'Text', text: '  ' })
  expect(await afterPause(ui, `wake-gpause-${ga}`)).toEqual({ type: 'Text', text: '  ' })
  expect(await hasText(ui, 'global · alpha'), 'the mark on the global row').toBe(true)
  expect(await hasText(ui, 'beta')).toBe(true)
  expect(await hasText(ui, 'global · beta'), 'no mark on a local row').toBe(false)
  await ui.unmount()
})

test('GW10 a move whose second write fails leaves the prompt in both keys and the wake sends its text once; a first write that fails changes nothing; make local with 20 local prompts is refused', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'alpha')
  const la = localId(w, S1, 'alpha')
  w.onSet = key => (key === GLOBAL_KEY ? { deny: 'the first write failed' } : undefined)
  await press(ui, `wake-global-${la}`)
  expect(globals(w), 'nothing was written').toBeUndefined()
  expect(listOf(w, S1)?.items.map(x => x.text), 'still local').toEqual(['alpha'])
  expect(await hasText(ui, /Not saved/)).toBe(true)
  // the second write fails: global first, then the session list
  w.onSet = key => (key === promptsKey(S1) ? { deny: 'the second write failed' } : undefined)
  await press(ui, `wake-global-${la}`)
  expect(globalTexts(w), 'in wake/global').toEqual(['alpha'])
  expect(listOf(w, S1)?.items.map(x => x.text), 'and still in the list: never in none').toEqual(['alpha'])
  expect(await hasText(ui, /Not saved/)).toBe(true)
  w.onSet = undefined
  const ga = globalId(w, 'alpha')
  await press(ui, `wake-gmenu-${ga}`)
  await press(ui, `wake-gon-${ga}`) // active in every session: both copies are active
  expect(await dueNow(w).then(() => w.sent.map(s => s.text)), 'the text once').toEqual([`${TEXT}\n\nalpha`])
  // make local, the second write (wake/global) fails: the prompt is in both places again
  await press(ui, `wake-gmenu-${ga}`)
  w.onSet = key => (key === GLOBAL_KEY ? { deny: 'the second write failed' } : undefined)
  await press(ui, `wake-glocal-${ga}`)
  w.onSet = undefined
  expect(globalTexts(w)).toEqual(['alpha'])
  expect(listOf(w, S1)?.items.filter(x => x.text === 'alpha')).toHaveLength(2)
  expect(await nextWake(w)).toBe(`${TEXT}\n\nalpha`)
  await ui.unmount()
  // make local with a full local list is refused before any write
  w.store.set(promptsKey(S1), { items: Array.from({ length: WAKE_PROMPT_LIMIT }, (_, i) => ({ id: i + 1, text: `p${i}`, isPaused: false })), nextId: WAKE_PROMPT_LIMIT + 1, isDefaultPaused: false })
  w.store.set(GLOBAL_KEY, { items: [{ id: 7, text: 'shared', onRev: 1 }], nextId: 8 })
  await startSession($, w, S1)
  const full = await mountBand($)
  await openList(full)
  const stored = JSON.stringify([w.store.get(promptsKey(S1)), w.store.get(GLOBAL_KEY)])
  await press(full, 'wake-gmenu-7')
  await press(full, 'wake-glocal-7')
  expect(await hasText(full, PROMPT_FULL)).toBe(true)
  expect(JSON.stringify([w.store.get(promptsKey(S1)), w.store.get(GLOBAL_KEY)]), 'no write happened').toBe(stored)
  expect(await hasButton(full, 'wake-gmenu-7'), 'the global prompt stays').toBe(true)
  await full.unmount()
})

test('GW11 a write of wake/global that another session\'s write overtook is redone once on the new value; still lost, it says so and moves nothing', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'alpha')
  const la = localId(w, S1, 'alpha')
  const other = { items: [{ id: 1, text: 'from another session', onRev: 0 }], nextId: 2 }
  // the read-back (the second read of the key) finds another session's value that lacks our prompt
  let reads = 0
  w.onGet = key => {
    if (key !== GLOBAL_KEY) return undefined
    reads += 1
    return reads === 2 ? (async () => { w.store.set(GLOBAL_KEY, other) })() : undefined
  }
  await press(ui, `wake-global-${la}`)
  w.onGet = undefined
  expect(globalTexts(w), 'both prompts are in the key').toEqual(['from another session', 'alpha'])
  const ga = globalId(w, 'alpha')
  expect(ga, 'the id of the redo, on the new value').toBe(2)
  expect(globals(w)?.nextId).toBe(3)
  expect(listOf(w, S1)?.items, 'removed from the list after the confirmed write').toEqual([])
  expect(stateOf(w, S1, ga)).toEqual({ isPaused: false, rev: 0 })
  // lost again after the redo: nothing moves
  await press(ui, `wake-gmenu-${ga}`)
  await press(ui, `wake-glocal-${ga}`)
  const lb = listOf(w, S1)?.items[0]?.id ?? 0
  w.store.set(GLOBAL_KEY, { items: [], nextId: 40 })
  reads = 0
  w.onGet = key => {
    if (key !== GLOBAL_KEY) return undefined
    reads += 1
    return reads % 2 === 0 ? (async () => { w.store.set(GLOBAL_KEY, { items: [], nextId: 40 + reads }) })() : undefined
  }
  await press(ui, `wake-global-${lb}`)
  w.onGet = undefined
  expect(await hasText(ui, GLOBAL_CONFLICT)).toBe(true)
  expect(listOf(w, S1)?.items.map(x => x.text), 'still local').toEqual(['alpha'])
  await ui.unmount()
})

// --- the code review round 1 of 1.20.0 (A-D of the coordinator's list) ---

test('GW10b make local keeps this session\'s state of the global prompt in its first write: a failed second write does not turn a paused prompt on', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'alpha')
  await press(ui, `wake-global-${localId(w, S1, 'alpha')}`)
  const ga = globalId(w, 'alpha')
  await press(ui, `wake-gmenu-${ga}`)
  await press(ui, `wake-gon-${ga}`) // on in all sessions (onRev 1)
  await press(ui, `wake-gpause-${ga}`) // paused in THIS session
  expect(stateOf(w, S1, ga)).toEqual({ isPaused: true, rev: 1 })
  await press(ui, `wake-gmenu-${ga}`)
  w.onSet = key => (key === GLOBAL_KEY ? { deny: 'the second write failed' } : undefined)
  await press(ui, `wake-glocal-${ga}`)
  w.onSet = undefined
  expect(globalTexts(w), 'the delete from wake/global failed: it is in both places').toEqual(['alpha'])
  expect(stateOf(w, S1, ga), 'the state of the global prompt was not dropped by the first write').toEqual({ isPaused: true, rev: 1 })
  expect(await label(ui, `wake-gpause-${ga}`), 'the global row still shows it paused').toBe('▶')
  expect(await nextWake(w), 'a prompt the person paused is not sent').toBe(TEXT)
  await ui.unmount()
})

test('GW12 no clock in the rule: a pause and then on in all sessions in the same ms is active; on in all sessions and then a pause with the clock moved back is paused', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await twoGlobals($, w) // alpha active, beta paused here
  const ga = globalId(w, 'alpha')
  await press(ui, `wake-gpause-${ga}`) // paused
  expect(stateOf(w, S1, ga)).toEqual({ isPaused: true, rev: 0 })
  await press(ui, `wake-gmenu-${ga}`)
  await press(ui, `wake-gon-${ga}`) // the same ms: the clock did not move
  expect(globals(w)?.items.find(x => x.id === ga)?.onRev).toBe(1)
  expect(await label(ui, `wake-gpause-${ga}`), 'the older pause no longer counts').toBe('⏸')
  expect(await nextWake(w)).toBe(`${TEXT}\n\nalpha`)
  w.clk.now -= 10_000 // the clock moved back
  await press(ui, `wake-gpause-${ga}`)
  w.clk.now += 10_000
  expect(stateOf(w, S1, ga)).toEqual({ isPaused: true, rev: 1 })
  expect(await label(ui, `wake-gpause-${ga}`), 'the newer pause counts').toBe('▶')
  expect(await nextWake(w)).toBe(TEXT)
  await ui.unmount()
})

test('GW13 a failed re-read of wake/global when the list opens keeps the old rows and says so in the dim note', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await twoGlobals($, w)
  const ga = globalId(w, 'alpha')
  await press(ui, 'wake') // closed
  w.onGet = key => (key === GLOBAL_KEY ? { deny: 'the store is unreadable' } : undefined)
  await press(ui, 'wake') // opened: the re-read is refused
  w.onGet = undefined
  expect(await hasText(ui, /Global prompts could not be read again: .*unreadable.*; the global rows may be old/)).toBe(true)
  expect(await hasButton(ui, `wake-gmenu-${ga}`), 'the old rows stay').toBe(true)
  await ui.unmount()
})

test('GW14 an open list sees another session\'s global changes after a tick, without reopening, and reads at most once per tick', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const first = await twoGlobals($, w)
  const ga = globalId(w, 'alpha')
  await first.unmount()
  const ui = await enter($, w, S2)
  expect(await label(ui, `wake-gpause-${ga}`)).toBe('▶')
  await advance(w, 2_000) // the wake arms itself (its own read of the key, told once)
  const stored = globals(w) as StoredGlobal
  // another session presses `on in all sessions` and adds a prompt (the store is written as that session would)
  w.store.set(GLOBAL_KEY, { items: [...stored.items.map(x => (x.id === ga ? { ...x, onRev: x.onRev + 1 } : x)), { id: stored.nextId, text: 'gamma', onRev: 0 }], nextId: stored.nextId + 1 })
  let reads = 0
  w.onGet = key => {
    if (key === GLOBAL_KEY) reads += 1
    return undefined
  }
  await advance(w, 2_000)
  await ui.redraw()
  w.onGet = undefined
  expect(reads, 'one read of the key per tick').toBe(1)
  expect(await label(ui, `wake-gpause-${ga}`), 'active now, without reopening').toBe('⏸')
  expect(await hasText(ui, 'global · gamma')).toBe(true)
  await ui.unmount()
})

// --- the code review round 2 of 1.20.0 ---

test('GW15 a retry after a half-done move reuses the global prompt with the same text: one copy, the local row gone, the state kept', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'alpha')
  const la = localId(w, S1, 'alpha')
  await press(ui, `wake-pause-${la}`) // paused: the state to keep
  w.onSet = key => (key === promptsKey(S1) ? { deny: 'the session write failed' } : undefined)
  await press(ui, `wake-global-${la}`)
  w.onSet = undefined
  expect(globalTexts(w), 'the global write landed').toEqual(['alpha'])
  expect(listOf(w, S1)?.items.map(x => x.text), 'the local row stays').toEqual(['alpha'])
  await press(ui, `wake-global-${la}`) // again
  const ga = globalId(w, 'alpha')
  expect(globalTexts(w), 'no second global copy').toEqual(['alpha'])
  expect(listOf(w, S1)?.items, 'no local copy any more').toEqual([])
  expect(stateOf(w, S1, ga), 'the state of the local prompt is kept').toEqual({ isPaused: true, rev: 0 })
  expect(await label(ui, `wake-gpause-${ga}`)).toBe('▶')
  expect(await nextWake(w)).toBe(TEXT)
  await ui.unmount()
})

test('GW16 a wake whose read of wake/global is refused sends the session\'s own texts and says so in a message', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'mine')
  await addPrompt(ui, 'shared')
  await press(ui, `wake-global-${localId(w, S1, 'shared')}`)
  await press(ui, `wake-gmenu-${globalId(w, 'shared')}`)
  await press(ui, `wake-gon-${globalId(w, 'shared')}`)
  const said = 'wake: the global prompts could not be read; this wake sent this session\'s own prompts only'
  expect(await nextWake(w), 'read: both are sent').toBe(`${TEXT}\n\nmine\n\nshared`)
  expect(w.toasts, 'no refusal, no message').not.toContain(said)
  w.onGet = key => (key === GLOBAL_KEY ? { deny: 'the store is unreadable' } : undefined)
  expect(await nextWake(w), 'refused: the own texts only').toBe(`${TEXT}\n\nmine`)
  w.onGet = undefined
  expect(w.toasts.filter(t => t === said)).toHaveLength(1)
  await ui.unmount()
})

test('GW17 an edit draft of a global prompt that another session deleted goes to the add field, with a note', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await twoGlobals($, w)
  const [ga, gb] = [globalId(w, 'alpha'), globalId(w, 'beta')]
  await press(ui, `wake-gedit-${ga}`)
  expect(await ui.find({ type: 'Input', key: 'wake-gediting' })).toBeDefined()
  const stored = globals(w) as StoredGlobal
  w.store.set(GLOBAL_KEY, { ...stored, items: stored.items.filter(x => x.id !== ga) }) // another session deleted it
  await advance(w, 2_000)
  await ui.redraw()
  expect(await ui.find({ type: 'Input', key: 'wake-gediting' }), 'the edit field is gone').toBeUndefined()
  const add = (await ui.findAll({ type: 'Input' })).find(x => x.key?.startsWith('wake-add'))
  expect(add?.props.value, 'the draft is in the add field').toBe('alpha')
  expect(await hasText(ui, 'This global prompt was deleted in another session; your text is in the add field.')).toBe(true)
  expect(await hasButton(ui, `wake-gmenu-${gb}`), 'the other global row stays').toBe(true)
  await ui.unmount()
})
