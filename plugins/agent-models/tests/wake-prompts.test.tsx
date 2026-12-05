import { expect, test } from 'claude-code/testing'
import { OFF_MARK } from '../hooks/wake'
import { ALL_PAUSED_NOTE, promptsKey, sentKey, WAKE_PROMPT_CHARS, WAKE_PROMPT_LIMIT } from '../hooks/wake-prompts'
import { advance, dueNow, H, hasButton, hasText, labelOf, lastWake, mountBand, openList, addPrompt, pressKey, spin, TEXT, wakeWorld } from './wake-fixtures'
import type { Ui, WakeWorld } from './wake-fixtures'
import { openFromEnd, openFromStart, pressMessages } from './messages-fixtures'

// 1.18.0 (research/PLAN_agent_models_1_18_0.md, WP1-WP8, WP7b, WP7c): `wake ▾` opens a per-session list of the wake prompts: the fixed
// default (it can only be paused) and the person's own prompts (add, edit, up, down, delete, pause/play); a wake sends every active prompt,
// joined with a blank line, in ONE submit. The on/off toggle of the button's old press is the list's first row.

const LIST_KEY = promptsKey('sess-w') // the keys are made by the production functions, never guessed
const OFF_KEY = `${OFF_MARK}sess-w`
const SENT_KEY = sentKey('sess-w')
type Stored = { items: { id: number; text: string; isPaused: boolean }[]; nextId: number; isDefaultPaused: boolean }
const item = (id: number, text: string, isPaused = false) => ({ id, text, isPaused })

const press = pressKey
const open = openList
const add = addPrompt
const stored = (w: WakeWorld): Stored | undefined => w.store.get(LIST_KEY) as Stored | undefined
const texts = (w: WakeWorld): string[] => stored(w)?.items.map(x => x.text) ?? []

test('WP1 the button press opens the list (label ▴) and does not touch the wake; the `wake: on` row turns it off and writes the off mark', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await advance(w, 2_000)
  expect(lastWake(w)).not.toBeNull()
  expect(await labelOf(ui)).toBe('wake in 1h 0m ▾')
  const writes = w.writes.length
  await open(ui)
  expect(await labelOf(ui)).toBe('wake in 1h 0m ▴')
  expect(lastWake(w), 'the press only opened the list').not.toBeNull()
  expect(w.writes).toHaveLength(writes)
  expect(w.store.has(OFF_KEY)).toBe(false)
  expect((await ui.find({ type: 'Button', key: 'wake-toggle' }))?.props.label).toBe('● wake: on')
  await press(ui, 'wake-toggle')
  expect(lastWake(w), 'the row turned the wake off').toBeNull()
  expect(w.store.get(OFF_KEY)).toBe(true)
  expect((await ui.find({ type: 'Button', key: 'wake-toggle' }))?.props.label).toBe('wake: off')
  expect(await labelOf(ui)).toBe('wake 1h ▴')
  await press(ui, 'wake-toggle')
  expect(lastWake(w)?.nextAt).toBe(w.clk.now + H)
  await open(ui) // closed again
  expect(await labelOf(ui)).toBe('wake in 1h 0m ▾')
  expect(await hasButton(ui, 'wake-toggle')).toBe(false)
  await ui.unmount()
})

test('WP2 the list shows the default prompt (pause only, no edit, move or delete); a wake with only the default sends WAKE_TEXT once', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await open(ui)
  expect(await hasText(ui, `default · ${TEXT}`)).toBe(true)
  expect((await ui.find({ type: 'Button', key: 'wake-pause-default' }))?.props.label).toBe('⏸')
  const keys = (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '')
  expect(keys.filter(k => /^wake-(edit|up|down|delete)-/.test(k)), 'no user prompt: no row has these buttons, so the default row has none').toEqual([])
  expect(keys.filter(k => k.startsWith('wake-pause-')), 'the default row can be paused').toEqual(['wake-pause-default'])
  await dueNow(w)
  expect(w.sent.map(s => s.text)).toEqual([TEXT])
  await ui.unmount()
})

test('WP3 two prompts added, one paused: a wake sends the default and the active one joined by a blank line, in one submit', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await open(ui)
  await add(ui, 'alpha')
  await add(ui, 'beta')
  expect(texts(w)).toEqual(['alpha', 'beta'])
  await press(ui, 'wake-pause-1')
  expect(stored(w)).toEqual({ items: [item(1, 'alpha', true), item(2, 'beta')], nextId: 3, isDefaultPaused: false })
  expect((await ui.find({ type: 'Button', key: 'wake-pause-1' }))?.props.label).toBe('▶')
  expect((await ui.find({ type: 'Button', key: 'wake-pause-2' }))?.props.label).toBe('⏸')
  await dueNow(w)
  expect(w.sent.map(s => s.text)).toEqual([`${TEXT}\n\nbeta`])
  expect(w.sent[0]?.origin).toMatchObject({ kind: 'plugin', name: 'agent-models', asUser: true })
  await press(ui, 'wake-pause-1') // played again
  await advance(w, H)
  expect(w.sent.map(s => s.text)).toEqual([`${TEXT}\n\nbeta`, `${TEXT}\n\nalpha\n\nbeta`])
  await ui.unmount()
})

test('WP4 the default paused and one prompt active: only that prompt is sent', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await open(ui)
  await add(ui, 'only mine')
  await press(ui, 'wake-pause-default')
  expect((await ui.find({ type: 'Button', key: 'wake-pause-default' }))?.props.label).toBe('▶')
  expect(stored(w)?.isDefaultPaused).toBe(true)
  await dueNow(w)
  expect(w.sent.map(s => s.text)).toEqual(['only mine'])
  await ui.unmount()
})

test('WP5 every prompt paused: nothing is sent, the list says so, and the timer moves on', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await open(ui)
  expect(await hasText(ui, ALL_PAUSED_NOTE)).toBe(false)
  await press(ui, 'wake-pause-default')
  expect(await hasText(ui, 'all prompts paused: a wake sends nothing')).toBe(true)
  await advance(w, 2_000)
  await advance(w, H)
  expect(w.sent).toHaveLength(0)
  expect(lastWake(w)?.nextAt, 'the claim moved the due time').toBe(w.clk.now + H)
  await advance(w, H)
  expect(w.sent).toHaveLength(0)
  expect(lastWake(w)?.nextAt).toBe(w.clk.now + H)
  await ui.unmount()
})

test('WP6 edit, move and delete a user prompt; the default row has none of them; a 21st prompt and a too long text are refused', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await open(ui)
  await add(ui, 'one')
  await add(ui, 'two')
  await add(ui, 'three')
  await press(ui, 'wake-down-1')
  expect(texts(w)).toEqual(['two', 'one', 'three'])
  await press(ui, 'wake-up-3')
  expect(texts(w)).toEqual(['two', 'three', 'one'])
  await press(ui, 'wake-up-2') // the first row: no wrap
  expect(texts(w)).toEqual(['two', 'three', 'one'])
  await press(ui, 'wake-edit-3')
  const editor = await ui.find({ type: 'Input', key: 'wake-editing' })
  expect(editor?.props.value).toBe('three')
  await ui.input({ key: 'wake-editing', text: 'three, edited' })
  await spin()
  await ui.redraw()
  expect(texts(w)).toEqual(['two', 'three, edited', 'one'])
  expect(await ui.find({ type: 'Input', key: 'wake-editing' })).toBeUndefined()
  await press(ui, 'wake-delete-2')
  expect(texts(w)).toEqual(['three, edited', 'one'])
  expect(stored(w)?.nextId, 'an id is never reused').toBe(4)
  await dueNow(w)
  expect(w.sent.map(s => s.text)).toEqual([`${TEXT}\n\nthree, edited\n\none`])
  // the limits
  await add(ui, 'x'.repeat(WAKE_PROMPT_CHARS + 1))
  expect(texts(w)).toEqual(['three, edited', 'one'])
  expect(await hasText(ui, /at most 4000 characters/)).toBe(true)
  await add(ui, '   ')
  expect(texts(w)).toEqual(['three, edited', 'one'])
  await add(ui, 'y'.repeat(WAKE_PROMPT_CHARS)) // exactly the limit
  expect(texts(w)).toHaveLength(3)
  w.store.set(LIST_KEY, { items: Array.from({ length: WAKE_PROMPT_LIMIT }, (_, i) => item(i + 1, `p${i}`)), nextId: WAKE_PROMPT_LIMIT + 1, isDefaultPaused: false })
  await open(ui) // closed
  await ui.unmount()
  const again = await mountBand($)
  await open(again)
  await add(again, 'one too many')
  expect(texts(w)).toHaveLength(WAKE_PROMPT_LIMIT)
  expect(await hasText(again, /at most 20 prompts/)).toBe(true)
  await again.unmount()
})

test('WP7 a broken stored value reads as the default; the next change stores a good one', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  for (const bad of ['text', 7, { items: 'x', nextId: 1 }, { items: [{ id: 'a', text: 1 }], nextId: 1, isDefaultPaused: false }, { items: [], nextId: 0.5, isDefaultPaused: 'no' }, null]) {
    w.store.set(LIST_KEY, bad)
    await $.session.end({ reason: 'clear', sessionId: 'sess-w', resume: { id: 'sess-w' } })
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await spin()
    const ui = await mountBand($)
    await open(ui)
    expect(await hasText(ui, `default · ${TEXT}`)).toBe(true)
    expect((await ui.find({ type: 'Button', key: 'wake-pause-default' }))?.props.label).toBe('⏸')
    expect(await ui.findAll({ type: 'Button' }).then(b => b.filter(x => x.key?.startsWith('wake-edit-')))).toHaveLength(0)
    await ui.unmount()
  }
  w.store.set(LIST_KEY, { items: 'x' })
  await $.session.end({ reason: 'clear', sessionId: 'sess-w', resume: { id: 'sess-w' } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await spin()
  const ui = await mountBand($)
  await open(ui)
  await add(ui, 'fresh')
  expect(stored(w)).toEqual({ items: [item(1, 'fresh')], nextId: 2, isDefaultPaused: false })
  await ui.unmount()
})

test('WP7b the list kept in the store survives the loss of the band\'s copy: the same rows, and the next wake sends the same joined text', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await open(ui)
  await add(ui, 'first')
  await add(ui, 'second')
  await add(ui, 'third')
  await press(ui, 'wake-down-1')
  await press(ui, 'wake-edit-3')
  await ui.input({ key: 'wake-editing', text: 'third, edited' })
  await spin()
  await press(ui, 'wake-pause-2')
  await press(ui, 'wake-pause-default')
  await press(ui, 'wake-pause-default') // played again
  const kept = JSON.parse(JSON.stringify(stored(w)))
  expect(kept).toEqual({ items: [item(2, 'second', true), item(1, 'first'), item(3, 'third, edited')], nextId: 4, isDefaultPaused: false })
  await ui.unmount()
  // the band's copy is dropped (a session end clears it); the session starts again on the same id
  await $.session.end({ reason: 'clear', sessionId: 'sess-w', resume: { id: 'sess-w' } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await spin()
  const again = await mountBand($)
  await open(again)
  expect(stored(w)).toEqual(kept)
  expect((await again.find({ type: 'Button', key: 'wake-pause-2' }))?.props.label).toBe('▶')
  expect(await hasText(again, 'first')).toBe(true)
  expect(await hasText(again, 'third, edited')).toBe(true)
  await dueNow(w)
  expect(w.sent.map(s => s.text)).toEqual([`${TEXT}\n\nfirst\n\nthird, edited`])
  await again.unmount()
})

test('WP7c a wake sent, the mod started over and the list edited: the transcript prompt still counts as the wake, not as a question of the person', async ($, on) => {
  on('session.info', () => ({ value: { transcriptPath: '' } })) // a session with no file: the list reads the engine's rows
  let rows = [{ role: 'user' as const, text: 'an ordinary question', toolUses: [], uuid: 'q1' }]
  on('session.messages', () => ({ value: rows }))
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await open(ui)
  await add(ui, 'check the build')
  await press(ui, 'wake-pause-default')
  await dueNow(w)
  expect(w.sent.map(s => s.text)).toEqual(['check the build'])
  expect(w.store.get(SENT_KEY)).toEqual(['check the build'])
  await ui.unmount()
  // the mod starts over (a session end clears what it holds in memory), then the list is edited: the sent text is no longer in it
  await $.session.end({ reason: 'clear', sessionId: 'sess-w', resume: { id: 'sess-w' } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await spin()
  const again = await mountBand($)
  await open(again)
  await press(again, 'wake-edit-1')
  await again.input({ key: 'wake-editing', text: 'something quite different' })
  await spin()
  expect(texts(w)).toEqual(['something quite different'])
  rows = [
    { role: 'user' as const, text: 'an ordinary question', toolUses: [], uuid: 'q1' },
    { role: 'user' as const, text: 'check the build', toolUses: [], uuid: 'wk1' }, // the wake's line in the transcript
    { role: 'user' as const, text: 'something quite different', toolUses: [], uuid: 'q2' }, // the same words typed later are a question
  ]
  await openFromEnd(again)
  await spin()
  await again.redraw()
  const shown = (await again.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('answer-q-')).map(b => b.key)
  expect(shown, 'the wake line is no question; the edited text typed later is').toEqual(['answer-q-q2', 'answer-q-q1'])
  await again.unmount()
})

test('WP7d the sent texts kept in the store are the last fifty', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const seeded = Array.from({ length: 49 }, (_, i) => `s${i}`)
  w.store.set(SENT_KEY, seeded)
  await $.session.end({ reason: 'clear', sessionId: 'sess-w', resume: { id: 'sess-w' } }) // the memory of the sent texts starts over and reads the store
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await spin()
  const ui = await mountBand($)
  await open(ui)
  await add(ui, 'n')
  await press(ui, 'wake-pause-default')
  await dueNow(w)
  for (let i = 0; i < 2; i += 1) {
    await press(ui, 'wake-edit-1')
    await ui.input({ key: 'wake-editing', text: `v${i}` })
    await spin()
    await advance(w, H)
  }
  expect(w.sent.map(s => s.text)).toEqual(['n', 'v0', 'v1'])
  expect(w.store.get(SENT_KEY), '49 kept and 3 sent: the oldest of the 52 goes').toEqual([...seeded.slice(2), 'n', 'v0', 'v1'])
  await ui.unmount()
})

test('WP8 opening the wake list closes the tasks, messages menu, messages viewer, answer list, login and restart views, and each of them closes it', async ($, on) => {
  await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  const isWakeOpen = async () => (await labelOf(ui))?.endsWith('▴') === true
  const labelEnds = async (key: string) => ((await ui.find({ type: 'Button', key }))?.props.label as string | undefined)?.endsWith('▴') === true
  const hasQuestionRows = async () => (await ui.findAll({ type: 'Button' })).some(b => b.key?.startsWith('answer-q-')) || (await hasText(ui, '› no question yet'))
  // [name, the press that opens it, is it open, the press that closes it]; 1.19.0: the viewer and the answer list open from the messages menu
  const others: [string, () => Promise<unknown>, () => Promise<boolean>, () => Promise<unknown>][] = [
    ['tasks', () => press(ui, 'my-tasks'), () => hasButton(ui, 'tasks-close'), () => press(ui, 'tasks-close')],
    ['messages menu', () => press(ui, 'my-messages'), () => hasButton(ui, 'messages-from-start'), () => pressMessages(ui)],
    ['answer list', () => openFromEnd(ui), hasQuestionRows, () => pressMessages(ui)],
    ['login', () => press(ui, 'login'), () => hasButton(ui, 'keys-normal'), () => press(ui, 'login')],
    ['restart', () => press(ui, 'restart'), () => labelEnds('restart'), () => press(ui, 'restart')],
    ['messages viewer', () => openFromStart(ui), () => hasText(ui, /^Message \d|Could not read this session/), () => pressMessages(ui)], // this world has no transcript: the viewer draws its failure line
  ]
  for (const [name, opener, isOpen, closer] of others) {
    await opener()
    await ui.redraw()
    expect(await isOpen(), `${name} opened`).toBe(true)
    await open(ui)
    expect(await isWakeOpen(), `wake opened over ${name}`).toBe(true)
    expect(await isOpen(), `${name} closed by the wake list`).toBe(false)
    await opener()
    await ui.redraw()
    expect(await isOpen(), `${name} opened again`).toBe(true)
    expect(await isWakeOpen(), `the wake list closed by ${name}`).toBe(false)
    await closer()
  }
  await ui.unmount()
})

// 1.19.2: the text of a prompt row never touches the pause button: two spaces between them, on the default row and on a user's row.
type DrawnNode = { type?: string; key?: string; props?: Record<string, unknown>; children?: unknown[] }
const isDrawn = (x: unknown): x is DrawnNode => typeof x === 'object' && x !== null
const keyOf = (n: DrawnNode): unknown => n.key ?? n.props?.key
/** The children of the drawn node that holds the child keyed `key` (depth first). */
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
  const i = kids.findIndex(k => isDrawn(k) && keyOf(k) === key)
  const next = kids[i + 1]
  return isDrawn(next) ? { type: next.type, text: next.children?.[0] } : next
}

test('WP-GAP the default row and a user row draw two spaces between the pause button and the text', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await open(ui)
  expect(await afterPause(ui, 'wake-pause-default')).toEqual({ type: 'Text', text: '  ' })
  await addPrompt(ui, '123')
  const id = stored(w)?.items.find(x => x.text === '123')?.id // the id the store gave it, never guessed
  expect(id).toBeDefined()
  expect(await afterPause(ui, `wake-pause-${id}`)).toEqual({ type: 'Text', text: '  ' })
  await ui.unmount()
})
