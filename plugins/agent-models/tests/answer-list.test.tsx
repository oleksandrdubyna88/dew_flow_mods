import { expect, test } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'

import { BAND, SURFACES, text as drawnText } from './limits-fixtures'
import { script, settle, start as startSession, world } from './asked-fixtures'
import { openFromEnd, openFromStart } from './messages-fixtures'
import {
  A, B, FULLSCREEN, GREY, ICON_ON, iconOf, idOf, lastListOpen, lastPins, MAIN_SCREEN, manyPins, mountRow, pin, pinWorld, RASPBERRY,
  SCROLL_REJECTED, seededList, seededPins,
} from './pins-fixtures'

// The list under the account row (1.6.0; since 1.19.0 it opens from `messages ▾`, `from the end`, and closes by `messages ▴`): the button's two states, the first row
// (the last question), the pin rows and their `x`, and the views closing each other. The harness cannot see where the mod's own scroll goes: a press that scrolls is seen by the toast of the engine's rejection.

type Ui = Mounted<'terminal' | 'desktop', 'AbovePrompt'>
const QUESTION = 'Why is this red?'
const start = startSession
const keysOf = async (ui: Ui) => (await ui.findAll({ type: 'Button' })).flatMap(b => (b.key === undefined ? [] : [b.key]))
const listKeys = async (ui: Ui) => (await keysOf(ui)).filter(k => k.startsWith('answer-q-') || k.startsWith('pin-'))
const labelOf = async (ui: Ui, key: string) => (await ui.find({ type: 'Button', key }))?.props.label
const press = async (ui: Ui, key: string) => {
  await ui.press({ key })
  await settle()
  await ui.redraw()
}
// The press of the old `last answer ▾` button: the messages button, then `from the end`.
const openList = async (ui: Ui) => {
  await openFromEnd(ui)
  await settle()
  await ui.redraw()
}
// A session whose transcript file holds the owner's question, and the pin world.
const setup = async (_$: Engine, on: Parameters<typeof world>[0], questions: readonly string[] = [QUESTION]) => {
  const w = world(on)
  const f = script(w)
  questions.forEach((text, i) => {
    f.typed(`u${i + 1}`, text)
    f.assistant(`a${i + 1}`)
  })
  w.messages = questions.map((text, i) => ({ role: 'user', text, toolUses: [], uuid: `u${i + 1}` })) // what the messages viewer reads
  const p = pinWorld(on, false)
  return { s: w, w: p }
}
const band = ($: Engine, surface: 'terminal' | 'desktop' = 'terminal', viewport: typeof FULLSCREEN | typeof MAIN_SCREEN = FULLSCREEN) =>
  $.ui.mount({ ...BAND, surface, viewport })

// --- the button ---

for (const surface of SURFACES) {
  test(`L1 the button reads messages ▾ closed and ▴ with the list open; a press on ▴ closes the list under the account row (${surface})`, async ($, on) => {
    await setup($, on)
    await start($)
    const ui = await band($, surface)
    expect(await labelOf(ui, 'my-messages')).toBe('messages ▾')
    expect(await listKeys(ui)).toEqual([])
    await openList(ui)
    expect(await labelOf(ui, 'my-messages')).toBe('messages ▴')
    const keys = await keysOf(ui)
    expect(keys.indexOf('answer-q-u1')).toBeGreaterThan(keys.indexOf('my-messages'))
    await press(ui, 'my-messages')
    expect(await labelOf(ui, 'my-messages')).toBe('messages ▾')
    expect(await listKeys(ui)).toEqual([])
    await ui.unmount()
  })
}

test('L2 the open list: the question first, then the pins oldest first, each with an x', async ($, on) => {
  await setup($, on)
  seededPins(on, [pin(A, 'first pinned answer'), pin(B, 'second pinned answer')])
  await start($)
  const ui = await band($)
  await openList(ui)
  expect(await listKeys(ui)).toEqual(['answer-q-u1', `pin-go-${A}`, `pin-x-${A}`, `pin-go-${B}`, `pin-x-${B}`])
  expect(await labelOf(ui, 'answer-q-u1')).toBe(`› ${QUESTION}`)
  expect(await labelOf(ui, `pin-go-${A}`)).toBe(`${ICON_ON} first pinned answer`)
  expect(await labelOf(ui, `pin-go-${B}`)).toBe(`${ICON_ON} second pinned answer`)
  expect((await ui.find({ type: 'Text', text: ICON_ON }))?.props.color).toBe(RASPBERRY)
  expect((await ui.findAll({ type: 'Text', text: /^x$/ })).map(x => x.props.color)).toEqual(['#ef4444', '#ef4444'])
  await ui.unmount()
})

// The harness cannot see where the mod's scroll goes (see `pinWorld`): a press is seen by the toast of the engine's rejection, under the
// row's own heading. The target and the order of the call are tested on `questionPress` and `pinPress` with fakes (T10, A5a, L4a).
test('L3 a press on the newest question row scrolls (the toast of the rejected scroll names the last answer) and does not close the list', async ($, on) => {
  const { s } = await setup($, on)
  await start($)
  const ui = await band($)
  await openList(ui)
  await press(ui, 'answer-q-u1')
  expect(s.toasts).toEqual([`last answer: ${SCROLL_REJECTED}`])
  expect(await labelOf(ui, 'my-messages')).toBe('messages ▴')
  await ui.unmount()
})

test('L4 a press on a pin row scrolls (a pin toast); L12 the scroll is refused: a toast, the pins stay, nothing is written, nothing throws', async ($, on) => {
  const { s, w } = await setup($, on)
  seededPins(on, [pin(A, 'one'), pin(B, 'two')])
  await start($)
  const ui = await band($)
  await openList(ui)
  await press(ui, `pin-go-${B}`)
  await press(ui, `pin-go-${A}`)
  expect(s.toasts, 'the engine here rejects every scroll').toEqual([`pin: ${SCROLL_REJECTED}`, `pin: ${SCROLL_REJECTED}`])
  expect(await listKeys(ui), 'the pins stay').toEqual(['answer-q-u1', `pin-go-${A}`, `pin-x-${A}`, `pin-go-${B}`, `pin-x-${B}`])
  expect(lastPins(w), 'a scroll never writes the pins').toBeUndefined()
  await ui.unmount()
})

test('L5 a press on x removes the pin: the list redraws without it and the icon under its row turns grey', async ($, on) => {
  const { w } = await setup($, on)
  seededPins(on, [pin(A, 'one'), pin(B, 'two')])
  await start($)
  const ui = await band($)
  const row = await mountRow($, A, { text: 'one' })
  expect((await iconOf(row))?.props.color).toBe(RASPBERRY)
  await openList(ui)
  await press(ui, `pin-x-${A}`)
  expect(lastPins(w)).toEqual([pin(B, 'two')])
  expect(await listKeys(ui)).toEqual(['answer-q-u1', `pin-go-${B}`, `pin-x-${B}`])
  await row.redraw()
  expect((await iconOf(row))?.props.color).toBe(GREY)
  await row.unmount()
  await ui.unmount()
})

test('L6 with no question yet the first row is dim text with no press', async ($, on) => {
  await setup($, on, [])
  await start($)
  const ui = await band($)
  await openList(ui)
  expect((await ui.find({ type: 'Text', text: '› no question yet' }))?.props.dimColor).toBe(true)
  expect(await listKeys(ui)).toEqual([])
  await ui.unmount()
})

test('L7 the list stays open after a scroll; only messages ▴ closes it', async ($, on) => {
  const { s, w } = await setup($, on)
  seededPins(on, [pin(A, 'one')])
  await start($)
  const ui = await band($)
  await openList(ui)
  await press(ui, 'answer-q-u1')
  await press(ui, `pin-go-${A}`)
  expect(s.toasts).toHaveLength(2) // both rows scrolled (the engine here rejects the scroll)
  expect(await labelOf(ui, 'my-messages')).toBe('messages ▴')
  expect(await listKeys(ui)).toEqual(['answer-q-u1', `pin-go-${A}`, `pin-x-${A}`])
  await press(ui, 'my-messages')
  expect(await listKeys(ui)).toEqual([])
  expect(lastListOpen(w)).toBe(false)
  await ui.unmount()
})

test('L8 the list, the tasks view and the message viewer are never open together', async ($, on) => {
  await setup($, on)
  await start($)
  const ui = await band($)
  const isViewer = async () => (await drawnText(ui, /^Message /)) !== undefined
  const isTasks = async () => (await ui.find({ type: 'Button', key: 'tasks-close' })) !== undefined
  const isList = async () => (await listKeys(ui)).length > 0
  await openList(ui)
  expect([await isList(), await isTasks(), await isViewer()]).toEqual([true, false, false])
  await press(ui, 'my-tasks')
  expect([await isList(), await isTasks(), await isViewer()], 'the tasks view closes the list').toEqual([false, true, false])
  await openList(ui)
  expect([await isList(), await isTasks(), await isViewer()], 'the list closes the tasks view').toEqual([true, false, false])
  await press(ui, 'my-messages') // 1.19.0: the viewer and the list have one entry: messages ▴ closes the list
  expect([await isList(), await isTasks(), await isViewer()], 'messages ▴ closes the list').toEqual([false, false, false])
  await openFromStart(ui)
  await press(ui, 'close') // the viewer is drawn in a moment: the first redraw may still show it loading
  expect(await isViewer(), 'Close ends the viewer').toBe(false)
  await openFromStart(ui)
  await ui.redraw()
  expect(await isViewer()).toBe(true)
  expect(await isList()).toBe(false)
  await press(ui, 'my-messages') // the viewer is open: messages ▴ closes it
  expect([await isList(), await isTasks(), await isViewer()], 'messages ▴ closes the viewer').toEqual([false, false, false])
  await ui.unmount()
})

// A refused write of one view's state must not leave another view open: each opener runs ALL its closes, whatever one of them does.
// (1.19.0: the viewer opens only from the menu, which no list or viewer is open under: `messages ▴` closes them first, so no opener of the viewer meets an open list.)
for (const [name, denied, steps] of [
  ['the list opening, the viewer\'s write refused: the tasks view still closes', 'viewer', ['my-tasks', 'list']],
  ['the tasks view opening, the viewer\'s write refused: the list still closes', 'viewer', ['list', 'my-tasks']],
  ['the tasks view opening, its own write refused: the list still closes', 'tasks', ['list', 'my-tasks']],
] as const) {
  test(`L8b ${name}`, async ($, on) => {
    await setup($, on)
    on('state.set', { plugin: 'agent-models', key: denied }, () => ({ deny: 'refused' }))
    await start($)
    const ui = await band($)
    const isTasks = async () => (await ui.find({ type: 'Button', key: 'tasks-close' })) !== undefined
    const isList = async () => (await listKeys(ui)).length > 0
    for (const step of steps) {
      if (step === 'list') await openList(ui)
      else await press(ui, step)
    }
    const last = steps.at(-1)
    const open = [await isList(), await isTasks()]
    if (last === 'list') expect(open, 'only the list is open').toEqual([true, false])
    else if (denied === 'tasks') expect(await isList(), 'the tasks view\'s opener closed the list although its own write was refused').toBe(false)
    else expect(open, 'only the tasks view is open').toEqual([false, true])
    await ui.unmount()
  })
}

// The one flow where the menu's opener meets an open list: a list stored open while the main screen hides it (the button reads ▾).
test('L8c a list stored open on the main screen, the tasks write refused: a press on messages ▾ still closes the list', async ($, on) => {
  const { w } = await setup($, on)
  seededList(on, true)
  on('state.set', { plugin: 'agent-models', key: 'tasks' }, () => ({ deny: 'refused' }))
  await start($)
  const ui = await band($, 'terminal', MAIN_SCREEN)
  expect(await labelOf(ui, 'my-messages')).toBe('messages ▾')
  await press(ui, 'my-messages')
  expect(lastListOpen(w), 'the stored list flag is closed').toBe(false)
  expect((await keysOf(ui)).includes('messages-from-start'), 'the menu is open').toBe(true)
  await ui.unmount()
})

test('L9 on the terminal main screen no list, even when the list is stored open', async ($, on) => {
  await setup($, on)
  seededList(on, true)
  seededPins(on, [pin(A, 'one')])
  await start($)
  const ui = await band($, 'terminal', MAIN_SCREEN)
  expect(await labelOf(ui, 'my-messages'), 'a list stored open is hidden: the button reads closed').toBe('messages ▾')
  expect(await listKeys(ui)).toEqual([])
  await ui.unmount()
})

test('L11 fifty pins: every row is drawn, nothing is cut by the mod', async ($, on) => {
  await setup($, on)
  seededPins(on, manyPins(50))
  seededList(on, true)
  await start($)
  const ui = await band($)
  const keys = await listKeys(ui)
  expect(keys.filter(k => k.startsWith('pin-go-'))).toHaveLength(50)
  expect(keys.filter(k => k.startsWith('pin-x-'))).toHaveLength(50)
  expect(keys[0]).toBe('answer-q-u1')
  expect(keys[1]).toBe(`pin-go-${idOf(1)}`)
  expect(keys.at(-1)).toBe(`pin-x-${idOf(50)}`)
  await ui.unmount()
})

// --- the text of the first row ---

test('Q1 the question text is cut to 60 characters with an ellipsis, at its first line', async ($, on) => {
  await setup($, on, [`${'q'.repeat(80)}\nsecond line`])
  await start($)
  const ui = await band($)
  await openList(ui)
  expect(await labelOf(ui, 'answer-q-u1')).toBe(`› ${'q'.repeat(59)}…`)
  await ui.unmount()
})

for (const [name, raw, shown] of [
  ['a reminder block is dropped', '<system-reminder>noise</system-reminder>\nthe real ask\nand more', 'the real ask'],
  ['blanks are collapsed', '  \n  spaced   out  ', 'spaced out'],
  ['a quote mark is kept: the question is the owner\'s words', '> not a quote mark here', '> not a quote mark here'],
] as const) {
  test(`Q2 the question text: ${name}`, async ($, on) => {
    await setup($, on, [raw])
    await start($)
    const ui = await band($)
    await openList(ui)
    expect(await labelOf(ui, 'answer-q-u1')).toBe(`› ${shown}`)
    await ui.unmount()
  })
}

// --- a value stored by an older version ---

test('P9 a state stored before 1.6.0 (no pins, no list flag, a 1.5.0 question with no text) reads fine: the list is drawn from the file, the old value is ignored', async ($, on) => {
  const { s } = await setup($, on)
  s.seeds.lastQuestion = { uuid: 'old-u1' }
  await start($)
  const ui = await band($)
  expect(await labelOf(ui, 'my-messages')).toBe('messages ▾')
  await openList(ui)
  expect(await labelOf(ui, 'answer-q-u1')).toBe(`› ${QUESTION}`)
  expect(await listKeys(ui)).toEqual(['answer-q-u1'])
  const row = await mountRow($, A)
  expect((await iconOf(row))?.props.color, 'no pins: grey').toBe(GREY)
  await row.unmount()
  await ui.unmount()
})
