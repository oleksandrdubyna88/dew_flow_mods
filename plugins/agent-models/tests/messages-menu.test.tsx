import { expect, test } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'

import { itemsRowCells } from '../hooks/messages-menu'
import { BAND, SURFACES, text as drawnText } from './limits-fixtures'
import { script, settle, start, world } from './asked-fixtures'
import { A, FULLSCREEN, MAIN_SCREEN, pin, pinWorld, seededPins } from './pins-fixtures'

// 1.19.0 (research/PLAN_agent_models_1_19_0.md, MM1-MM7): one `messages ▾` button; its menu holds `from the start` (the message viewer) and
// `from the end` (the last-answer list, which has no button of its own any more). A press on `messages ▴` closes whatever of the three is open.

type Ui = Mounted<'terminal' | 'desktop', 'AbovePrompt'>
const QUESTION = 'Why is this red?'
const REASON = 'jumps to an answer need the fullscreen view'
const MARK = '● ' // 1.19.2: the item whose view is open
const keysOf = async (ui: Ui) => (await ui.findAll({ type: 'Button' })).flatMap(b => (b.key === undefined ? [] : [b.key]))
const labelOf = async (ui: Ui, key: string) => (await ui.find({ type: 'Button', key }))?.props.label
const press = async (ui: Ui, key: string) => {
  await ui.press({ key })
  await settle()
  await ui.redraw()
}
const isMenu = async (ui: Ui) => (await keysOf(ui)).includes('messages-from-start') && (await keysOf(ui)).includes('messages-from-end')
const isList = async (ui: Ui) => (await keysOf(ui)).some(k => k.startsWith('answer-q-'))
const isViewer = async (ui: Ui) => (await drawnText(ui, /^Message /)) !== undefined
const isTasks = async (ui: Ui) => (await keysOf(ui)).includes('tasks-close')

// A session whose transcript file holds one question (the list's row) and whose message reader holds the same one (the viewer's page).
const setup = (on: Parameters<typeof world>[0]) => {
  const w = world(on)
  const f = script(w)
  f.typed('u1', QUESTION)
  f.assistant('a1')
  w.messages = [{ role: 'user', text: QUESTION, toolUses: [], uuid: 'u1' }]
  seededPins(on, [pin(A, 'one')])
  const p = pinWorld(on, false)
  return Object.assign(w, { pinWrites: p.writes })
}
const band = ($: Engine, surface: 'terminal' | 'desktop' = 'terminal', viewport: typeof FULLSCREEN | typeof MAIN_SCREEN = FULLSCREEN) =>
  $.ui.mount({ ...BAND, props: { ...BAND.props, isCollapsed: false }, surface, viewport })

for (const surface of SURFACES) {
  test(`MM1 the account row has messages ▾ and no last answer ▾ (${surface})`, async ($, on) => {
    setup(on)
    await start($)
    const ui = await band($, surface)
    expect(await labelOf(ui, 'my-messages')).toBe('messages ▾')
    expect(await keysOf(ui)).not.toContain('last-answer')
    expect(await ui.find({ type: 'Text', text: /last answer/ })).toBeUndefined()
    const keys = await keysOf(ui)
    expect(keys.indexOf('my-messages'), 'the first cell of the row').toBe(0)
    expect(await isMenu(ui), 'the menu is closed').toBe(false)
    await ui.unmount()
  })

  test(`MM2 a press opens the menu with from the start and from the end; a second press closes it (${surface})`, async ($, on) => {
    setup(on)
    await start($)
    const ui = await band($, surface)
    await press(ui, 'my-messages')
    expect(await labelOf(ui, 'my-messages')).toBe('messages ▴')
    expect(await isMenu(ui)).toBe(true)
    expect(await labelOf(ui, 'messages-from-start')).toBe('from the start')
    expect(await labelOf(ui, 'messages-from-end')).toBe('from the end')
    await press(ui, 'my-messages')
    expect(await labelOf(ui, 'my-messages')).toBe('messages ▾')
    expect(await isMenu(ui)).toBe(false)
    await ui.unmount()
  })

  test(`MM3 from the start opens the viewer (as the messages press did); the two items stay, from the start marked (${surface})`, async ($, on) => {
    setup(on)
    await start($)
    const ui = await band($, surface)
    await press(ui, 'my-messages')
    await press(ui, 'messages-from-start')
    await settle()
    await ui.redraw()
    expect(await isMenu(ui), '1.19.2: the items stay while the viewer is open').toBe(true)
    expect(await labelOf(ui, 'messages-from-start')).toBe(`${MARK}from the start`)
    expect(await labelOf(ui, 'messages-from-end')).toBe('from the end')
    expect((await drawnText(ui, /^Message /))?.text).toBe('Message 1 / 1')
    expect(await keysOf(ui)).toContain('close')
    expect(await isList(ui)).toBe(false)
    await ui.unmount()
  })

  test(`MM4 from the end opens the answer list (the question and the pins); the two items stay, from the end marked (${surface})`, async ($, on) => {
    setup(on)
    await start($)
    const ui = await band($, surface)
    await press(ui, 'my-messages')
    await press(ui, 'messages-from-end')
    expect(await isMenu(ui), '1.19.2: the items stay while the list is open').toBe(true)
    expect(await labelOf(ui, 'messages-from-end')).toBe(`${MARK}from the end`)
    expect(await labelOf(ui, 'messages-from-start')).toBe('from the start')
    const keys = await keysOf(ui)
    expect(keys).toContain('answer-q-u1')
    expect(keys).toContain(`pin-go-${A}`)
    expect(await labelOf(ui, 'my-messages'), 'the list is open: the button says so').toBe('messages ▴')
    expect(await isViewer(ui)).toBe(false)
    await ui.unmount()
  })

  test(`MM9 from the start and from the end switch back and forth; a press on the marked item keeps its view (${surface})`, async ($, on) => {
    setup(on)
    await start($)
    const ui = await band($, surface)
    await press(ui, 'my-messages')
    await press(ui, 'messages-from-start')
    await settle()
    await ui.redraw()
    expect(await isViewer(ui)).toBe(true)
    await press(ui, 'messages-from-end')
    expect(await isViewer(ui), 'the viewer closed').toBe(false)
    expect(await isList(ui), 'the list opened').toBe(true)
    expect(await labelOf(ui, 'messages-from-end')).toBe(`${MARK}from the end`)
    await press(ui, 'messages-from-end')
    expect(await isList(ui), 'a press on the marked item keeps the list').toBe(true)
    expect(await isMenu(ui)).toBe(true)
    await press(ui, 'messages-from-start')
    await settle()
    await ui.redraw()
    expect(await isList(ui)).toBe(false)
    expect(await isViewer(ui)).toBe(true)
    expect(await labelOf(ui, 'messages-from-start')).toBe(`${MARK}from the start`)
    expect(await labelOf(ui, 'messages-from-end')).toBe('from the end')
    await press(ui, 'my-messages')
    expect(await isViewer(ui)).toBe(false)
    expect(await isMenu(ui), 'messages ▴ closes the view and the items').toBe(false)
    await ui.unmount()
  })
}

test('MM5 on the main screen from the end is dim with its reason and a press does nothing; from the start works', async ($, on) => {
  const w = setup(on)
  await start($)
  const ui = await band($, 'terminal', MAIN_SCREEN)
  await press(ui, 'my-messages')
  const end = await ui.find({ type: 'Button', key: 'messages-from-end' })
  expect(end?.props.dimColor).toBe(true)
  expect((await ui.find({ type: 'Text', text: REASON }))?.props.dimColor).toBe(true)
  const before = w.pinWrites.length
  await press(ui, 'messages-from-end')
  expect(await isList(ui)).toBe(false)
  expect(await isMenu(ui), 'nothing happened: the menu stays').toBe(true)
  expect(w.pinWrites.slice(before).filter(x => x.key === 'answerListOpen')).toEqual([])
  expect(w.toasts).toEqual([])
  const start$ = await ui.find({ type: 'Button', key: 'messages-from-start' })
  expect(start$?.props.dimColor).not.toBe(true)
  await press(ui, 'messages-from-start')
  await settle()
  await ui.redraw()
  expect((await drawnText(ui, /^Message /))?.text).toBe('Message 1 / 1')
  await ui.unmount()
})

test('MM10 the items row width the viewer counts: 38 cells in the fullscreen view, the reason added on the main screen', () => {
  expect(itemsRowCells(true, 'start')).toBe('[ ● from the start ]'.length + 2 + '[ from the end ]'.length)
  expect(itemsRowCells(true, 'start')).toBe(38)
  expect(itemsRowCells(false, 'start')).toBe(38 + 2 + REASON.length)
  expect(itemsRowCells(true, undefined)).toBe(36)
})

test('MM5b on the fullscreen view from the end shows no reason', async ($, on) => {
  setup(on)
  await start($)
  const ui = await band($)
  await press(ui, 'my-messages')
  const end = await ui.find({ type: 'Button', key: 'messages-from-end' })
  expect(end, 'the button is drawn').toBeDefined()
  expect(end?.props.dimColor).not.toBe(true)
  expect(await ui.find({ type: 'Text', text: REASON })).toBeUndefined()
  await ui.unmount()
})

test('MM6 opening the menu closes the tasks, login and restart lists; opening each of them closes the menu', async ($, on) => {
  setup(on)
  await start($)
  const ui = await band($)
  const isLogin = async () => (await keysOf(ui)).includes('keys-normal') // the login list's first row
  const isRestart = async () => String(await labelOf(ui, 'restart')).endsWith('▴')

  await press(ui, 'my-tasks')
  expect(await isTasks(ui)).toBe(true)
  await press(ui, 'my-messages')
  expect([await isMenu(ui), await isTasks(ui)], 'the menu closes the tasks view').toEqual([true, false])
  await press(ui, 'my-tasks')
  expect([await isMenu(ui), await isTasks(ui)], 'the tasks view closes the menu').toEqual([false, true])
  await press(ui, 'my-tasks')

  await press(ui, 'login')
  expect(await isLogin()).toBe(true)
  await press(ui, 'my-messages')
  expect([await isMenu(ui), await isLogin()], 'the menu closes the login list').toEqual([true, false])
  await press(ui, 'login')
  expect([await isMenu(ui), await isLogin()], 'the login list closes the menu').toEqual([false, true])
  await press(ui, 'login')

  await press(ui, 'restart')
  expect(await isRestart()).toBe(true)
  await press(ui, 'my-messages')
  expect([await isMenu(ui), await isRestart()], 'the menu closes the restart list').toEqual([true, false])
  await press(ui, 'restart')
  expect([await isMenu(ui), await isRestart()], 'the restart list closes the menu').toEqual([false, true])
  await ui.unmount()
})

test('MM7 a press on messages ▴ closes the answer list; the same for the viewer', async ($, on) => {
  setup(on)
  await start($)
  const ui = await band($)
  await press(ui, 'my-messages')
  await press(ui, 'messages-from-end')
  expect(await isList(ui)).toBe(true)
  await press(ui, 'my-messages')
  expect(await isList(ui), 'the list is closed').toBe(false)
  expect(await isMenu(ui), 'and no menu is left').toBe(false)
  expect(await labelOf(ui, 'my-messages')).toBe('messages ▾')

  await press(ui, 'my-messages')
  await press(ui, 'messages-from-start')
  await settle()
  await ui.redraw()
  expect(await isViewer(ui)).toBe(true)
  expect(await labelOf(ui, 'my-messages')).toBe('messages ▴')
  await press(ui, 'my-messages')
  expect(await isViewer(ui), 'the viewer is closed').toBe(false)
  expect(await labelOf(ui, 'my-messages')).toBe('messages ▾')
  await ui.unmount()
})

// coai review: a refused read of the menu's flag must not stop the band: the menu counts as closed and the rest is drawn.
test('MM11 a refused read of the list flag on from the end changes nothing: the menu stays open, no list opens; the next press opens it', async ($, on) => {
  setup(on)
  let isRefused = false
  on('state.get', { plugin: 'agent-models', key: 'answerListOpen' }, (_, e, next) => (isRefused ? { deny: 'refused' } : next(e)))
  await start($)
  const ui = await band($)
  await press(ui, 'my-messages')
  isRefused = true
  await ui.press({ key: 'messages-from-end' })
  await settle()
  isRefused = false
  await ui.redraw()
  expect(await isMenu(ui), 'the menu is still open').toBe(true)
  expect(await labelOf(ui, 'messages-from-end'), 'nothing is marked').toBe('from the end')
  expect(await isList(ui)).toBe(false)
  await press(ui, 'messages-from-end')
  expect(await isList(ui), 'the next press opens the list').toBe(true)
  await ui.unmount()
})

test('MM8 a refused state read of the menu flag draws the band with the menu closed', async ($, on) => {
  setup(on)
  on('state.get', { plugin: 'agent-models', key: 'messagesMenuOpen' }, () => ({ deny: 'refused' }))
  await start($)
  const ui = await band($)
  expect(await labelOf(ui, 'my-messages')).toBe('messages ▾')
  expect(await keysOf(ui)).toContain('my-tasks')
  expect(await isMenu(ui)).toBe(false)
  await ui.unmount()
})
