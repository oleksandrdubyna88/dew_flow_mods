import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { COMPOSER, submitOf } from './asked-fixtures'

import { WAKE_LOST_MS, WAKE_TEXT, wakeQuote } from '../hooks/wake'
import { NO_PROMPTS, promptsKey, promptsOf, sentKey, WAKE_PROMPT_CHARS, WAKE_PROMPT_LIMIT } from '../hooks/wake-prompts'
import {
  addPrompt, advance, asRows, dueNow, gate, H, hasText, mountBand, openList, pressKey, pressWake, shownQuestions, spin, wakeToasts, wakeWorld,
} from './wake-fixtures'

// The 1.18.0 review fixes (plan change "review fixes", 2026-12-05): R3 a stored list is validated at the boundary; R4 a send is dropped when
// the session moved or the wake went off while it read the list; R5 a timed-out store write cannot land after a newer change; R6 a refused
// wake is not recorded as sent (one in flight is known to the question list); R7 an unfinished edit survives a close; R8 the "wake: on"
// message tells what the stored list really sends; R9 the sent text stays in memory when the store cannot be read.

const SID = 'sess-w'
const LIST_KEY = promptsKey(SID)
const SENT_KEY = sentKey(SID)
const item = (id: number, text: string, isPaused = false) => ({ id, text, isPaused })
// The sent texts are kept in the memory of the process: a test that looks at them starts a fresh session first.
const freshSession = async ($: Engine, before?: () => void) => {
  await $.session.end({ reason: 'clear', sessionId: SID, resume: { id: SID } })
  before?.()
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await spin()
}
const good = { items: [item(1, 'a'), item(2, 'b', true)], nextId: 3, isDefaultPaused: true }

test('R3 a stored list that breaks a rule of the list reads as the default as a whole', () => {
  expect(promptsOf(good)).toEqual(good) // the rules do not refuse a good list
  const many = Array.from({ length: WAKE_PROMPT_LIMIT + 1 }, (_, i) => item(i + 1, `p${i}`))
  const bad: [string, unknown][] = [
    ['an empty text', { ...good, items: [item(1, 'a'), item(2, '')] }],
    ['a blank text', { ...good, items: [item(1, '   ')] }],
    ['a text over the limit', { ...good, items: [item(1, 'x'.repeat(WAKE_PROMPT_CHARS + 1))] }],
    ['more prompts than the limit', { items: many, nextId: 99, isDefaultPaused: false }],
    ['a duplicate id', { ...good, items: [item(1, 'a'), item(1, 'b')] }],
    ['id 0', { ...good, items: [item(0, 'a')] }],
    ['a negative id', { ...good, items: [item(-1, 'a')] }],
    ['an unsafe id', { ...good, items: [item(2 ** 53, 'a')] }],
    ['nextId 0', { ...good, nextId: 0 }],
    ['a negative nextId', { ...good, nextId: -3 }],
    ['a fractional nextId', { ...good, nextId: 1.5 }],
  ]
  for (const [name, value] of bad) expect(promptsOf(value), name).toEqual(NO_PROMPTS)
  expect(promptsOf({ ...good, items: [item(1, 'x'.repeat(WAKE_PROMPT_CHARS))] }).items, 'exactly the limit is good').toHaveLength(1)
})

test('R3b a stored list with a too long text sends the default alone', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  w.store.set(LIST_KEY, { items: [item(1, 'x'.repeat(WAKE_PROMPT_CHARS + 1))], nextId: 2, isDefaultPaused: true })
  await dueNow(w)
  expect(w.sent.map(s => s.text)).toEqual([WAKE_TEXT])
})

test('R4 a send whose list read outlasts the session is dropped; so is one whose wake was turned off meanwhile', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await advance(w, 2_000) // armed
  const held = gate()
  w.onGet = key => {
    if (key !== LIST_KEY) return undefined
    w.onGet = undefined // the first read only
    return held.wait
  }
  await advance(w, H) // due: the claim, then the send waits for the list
  expect(w.sent).toHaveLength(0)
  w.sid = 'another-session'
  held.release()
  await spin()
  expect(w.sent, 'the wake belonged to the ended session').toHaveLength(0)
  w.sid = SID
  // the wake turned off while the send reads the list
  const again = gate()
  w.onGet = key => {
    if (key !== LIST_KEY) return undefined
    w.onGet = undefined
    return again.wait
  }
  await advance(w, H)
  expect(w.sent).toHaveLength(0)
  await pressWake(ui) // off
  again.release()
  await spin()
  expect(w.sent, 'the wake is off: nothing is sent').toHaveLength(0)
  await ui.unmount()
})

test('R5 a store write that timed out cannot land after a newer change', async ($, on) => {
  const bound = gate()
  let isPassed = false
  on('clock.sleep', async () => {
    if (isPassed) await new Promise<void>(() => undefined) // the bounds asked later never end
    await bound.wait
    return { value: undefined }
  })
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'one')
  const slow = gate()
  w.onSet = key => (key === LIST_KEY ? slow.wait : undefined) // the next write is slow
  await pressKey(ui, 'wake-pause-1')
  w.onSet = undefined
  isPassed = true
  bound.release() // the time bound passes for the hung write
  await spin()
  await ui.redraw()
  expect(await hasText(ui, /did not answer/)).toBe(true)
  await addPrompt(ui, 'two') // pressed while the first write is still out
  slow.release() // the first write lands now
  await spin()
  await ui.redraw()
  expect(w.store.get(LIST_KEY)).toEqual({ items: [item(1, 'one', true), item(2, 'two')], nextId: 3, isDefaultPaused: false })
  await ui.unmount()
})

test('R6 a wake in flight is known to the question list but stored only once accepted; a refused one is never recorded', async ($, on) => {
  on('session.info', () => ({ value: { transcriptPath: '' } }))
  let rows = asRows([{ text: 'an ordinary question', uuid: 'q1' }])
  on('session.messages', () => ({ value: rows }))
  const w = await wakeWorld($, on, { isDefaultOn: true })
  await freshSession($)
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'check the build')
  await pressKey(ui, 'wake-pause-default')
  await openList(ui) // closed
  const held = gate()
  w.holds[0] = held.wait
  await dueNow(w)
  expect(w.sent.map(s => s.text)).toEqual(['check the build'])
  expect(w.store.has(SENT_KEY), 'not accepted yet: nothing stored').toBe(false)
  rows = asRows([{ text: 'an ordinary question', uuid: 'q1' }, { text: 'check the build', uuid: 'wk1' }])
  expect(await shownQuestions(ui), 'the line of the wake in flight is no question').toEqual(['answer-q-q1'])
  held.release()
  await spin()
  expect(w.store.get(SENT_KEY), 'accepted: stored').toEqual(['check the build'])
  // a refused one
  await openList(ui)
  await pressKey(ui, 'wake-edit-1')
  await ui.input({ key: 'wake-editing', text: 'check again' })
  await spin()
  await openList(ui)
  w.behave = n => (n === 1 ? { drop: 'the engine refused it' } : undefined)
  await advance(w, H)
  expect(w.sent.map(s => s.text)).toEqual(['check the build', 'check again'])
  expect(w.store.get(SENT_KEY), 'a refused wake is not recorded').toEqual(['check the build'])
  rows = asRows([{ text: 'an ordinary question', uuid: 'q1' }, { text: 'check again', uuid: 'q2' }])
  expect(await shownQuestions(ui), 'the same words typed by the person are a question').toEqual(['answer-q-q2', 'answer-q-q1'])
  await ui.unmount()
})

test('R7 closing the list keeps an unfinished edit; a save or a cancel clears it', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'one')
  await pressKey(ui, 'wake-edit-1')
  await ui.input({ key: 'wake-editing', text: 'half typed', kind: 'change' })
  await spin()
  await openList(ui) // closed
  await openList(ui) // opened again
  expect((await ui.find({ type: 'Input', key: 'wake-editing' }))?.props.value, 'the unfinished edit is back').toBe('half typed')
  await pressKey(ui, 'wake-cancel')
  await openList(ui)
  await openList(ui)
  expect(await ui.find({ type: 'Input', key: 'wake-editing' }), 'cancelled: gone').toBeUndefined()
  await pressKey(ui, 'wake-edit-1')
  await ui.input({ key: 'wake-editing', text: 'saved text' })
  await spin()
  await openList(ui)
  await openList(ui)
  expect(await ui.find({ type: 'Input', key: 'wake-editing' }), 'saved: gone').toBeUndefined()
  expect((w.store.get(LIST_KEY) as { items: { text: string }[] }).items[0]?.text).toBe('saved text')
  await ui.unmount()
})

test('R8 the message that tells the wake is on quotes what the stored list sends', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  w.store.set(LIST_KEY, { items: [item(1, 'only mine')], nextId: 2, isDefaultPaused: true })
  await advance(w, 2_000)
  const told = wakeToasts(w).filter(t => t.startsWith('wake: on'))
  expect(told).toHaveLength(1)
  expect(told[0]).toContain(wakeQuote('only mine'))
  expect(told[0]).not.toContain(wakeQuote(WAKE_TEXT))
})

test('R8b with every prompt paused the message says a wake sends nothing', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  w.store.set(LIST_KEY, { items: [item(1, 'x', true)], nextId: 2, isDefaultPaused: true })
  await advance(w, 2_000)
  const told = wakeToasts(w).filter(t => t.startsWith('wake: on'))
  expect(told).toHaveLength(1)
  expect(told[0]).toMatch(/sends nothing/)
  expect(told[0]).not.toContain(wakeQuote(WAKE_TEXT))
})

test('R9 a store that cannot be read does not lose the sent text from memory', async ($, on) => {
  on('session.info', () => ({ value: { transcriptPath: '' } }))
  let rows = asRows([{ text: 'an ordinary question', uuid: 'q1' }])
  on('session.messages', () => ({ value: rows }))
  const w = await wakeWorld($, on, { isDefaultOn: true })
  await freshSession($, () => {
    w.onGet = key => (key === SENT_KEY ? { deny: 'the store is unreadable' } : undefined) // from the start: the sent texts were never read
  })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'verify the deploy')
  await pressKey(ui, 'wake-pause-default')
  await openList(ui)
  await dueNow(w)
  expect(w.sent.map(s => s.text)).toEqual(['verify the deploy'])
  rows = asRows([{ text: 'an ordinary question', uuid: 'q1' }, { text: 'verify the deploy', uuid: 'wk1' }])
  expect(await shownQuestions(ui)).toEqual(['answer-q-q1'])
  await ui.unmount()
})

// --- round 2 ---

test('R10 the person\'s prompt while the send reads the list: the hour starts over and nothing is submitted', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  await advance(w, 2_000) // armed
  const held = gate()
  w.onGet = key => {
    if (key !== LIST_KEY) return undefined
    w.onGet = undefined
    return held.wait
  }
  await advance(w, H) // due: claimed, the send waits for the list
  await $.prompt.submit(submitOf('typed by the person', COMPOSER)) // activity while the list is read
  await spin()
  held.release()
  await spin()
  expect(w.sent.map(s => s.text), 'only the person\'s own prompt reached the engine').toEqual(['typed by the person'])
})

const rowsOf = (...rows: [string, string][]) => asRows(rows.map(([text, uuid]) => ({ text, uuid })))

test('R11 a wake in flight is known only in the session that sent it', async ($, on) => {
  on('session.info', () => ({ value: { transcriptPath: '' } }))
  let rows = rowsOf(['an ordinary question', 'q1'])
  on('session.messages', () => ({ value: rows }))
  const w = await wakeWorld($, on, { isDefaultOn: true })
  await freshSession($)
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'scoped wake text')
  await pressKey(ui, 'wake-pause-default')
  await openList(ui)
  w.holds[0] = gate().wait // never settles in this test
  await dueNow(w)
  rows = rowsOf(['an ordinary question', 'q1'], ['scoped wake text', 'wk1'])
  expect(await shownQuestions(ui), 'in the sending session it is no question').toEqual(['answer-q-q1'])
  w.sid = 'another-session' // the session moved
  expect(await shownQuestions(ui), 'in another session the same words are a question').toEqual(['answer-q-wk1', 'answer-q-q1'])
  await ui.unmount()
})

test('R11b a session end drops the markers of the wakes in flight', async ($, on) => {
  on('session.info', () => ({ value: { transcriptPath: '' } }))
  let rows = rowsOf(['an ordinary question', 'q1'])
  on('session.messages', () => ({ value: rows }))
  const w = await wakeWorld($, on, { isDefaultOn: true })
  await freshSession($)
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'ended wake text')
  await pressKey(ui, 'wake-pause-default')
  await openList(ui)
  w.holds[0] = gate().wait
  await dueNow(w)
  await ui.unmount()
  await freshSession($) // the session ends; the submit of the old one never settles
  const again = await mountBand($)
  rows = rowsOf(['an ordinary question', 'q1'], ['ended wake text', 'wk1'])
  expect(await shownQuestions(again)).toEqual(['answer-q-wk1', 'answer-q-q1'])
  await again.unmount()
})

test('R12 a wake submission declared lost loses its marker', async ($, on) => {
  on('session.info', () => ({ value: { transcriptPath: '' } }))
  let rows = rowsOf(['an ordinary question', 'q1'])
  on('session.messages', () => ({ value: rows }))
  const w = await wakeWorld($, on, { isDefaultOn: true })
  await freshSession($)
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'lost wake text')
  await pressKey(ui, 'wake-pause-default')
  w.holds[0] = gate().wait // the engine never answers: the prompt may have been removed from the queue
  await dueNow(w)
  expect(w.sent).toHaveLength(1)
  await advance(w, H) // the next due time: skipped, the last wake still waits
  await pressKey(ui, 'wake-edit-1')
  await ui.input({ key: 'wake-editing', text: 'second wake text' })
  await spin()
  await openList(ui) // closed
  await advance(w, H) // 2 x the interval since the first: it counts as lost, the next one is sent
  expect(WAKE_LOST_MS).toBe(2 * H)
  expect(w.sent.map(s => s.text)).toEqual(['lost wake text', 'second wake text'])
  rows = rowsOf(['an ordinary question', 'q1'], ['lost wake text', 'wk1'], ['second wake text', 'wk2'])
  expect(await shownQuestions(ui), 'the lost one is no longer known as a wake; the accepted one is').toEqual(['answer-q-wk1', 'answer-q-q1'])
  await ui.unmount()
})

test('R13 the add field and button are dim with a reason until the list is loaded', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const held = gate()
  w.onGet = key => {
    if (key !== LIST_KEY) return undefined
    w.onGet = undefined
    return held.wait
  }
  const ui = await mountBand($)
  await openList(ui) // the list is read from the store: it waits
  const keys = async () => (await ui.findAll({ type: 'Input' })).map(x => x.key ?? '')
  expect((await keys()).filter(k => k.startsWith('wake-add')), 'no add field before the list is loaded').toEqual([])
  expect((await ui.find({ type: 'Button', key: 'wake-add' }))?.props.dimColor).toBe(true)
  expect(await hasText(ui, 'loading…')).toBe(true)
  await pressKey(ui, 'wake-add') // does nothing
  expect(w.store.has(LIST_KEY)).toBe(false)
  held.release()
  await spin()
  await ui.redraw()
  expect((await keys()).filter(k => k.startsWith('wake-add'))).toHaveLength(1)
  expect((await ui.find({ type: 'Button', key: 'wake-add' }))?.props.dimColor).not.toBe(true)
  expect(await hasText(ui, 'loading…')).toBe(false)
  await ui.unmount()
})
