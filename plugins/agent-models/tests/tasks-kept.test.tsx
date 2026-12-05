import { expect, test } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'
import type { On } from 'claude-code'

import { noAnswer, notRead, notRemoved, notSaved, NO_NOTES, TASKS_UNLOADED } from '../hooks/tasks'
import { NO_STORED, otherLists, storedOf, storeKey } from '../hooks/tasks-store'
import { settle, start } from './asked-fixtures'
import { ownClock } from './limits-fixtures'
import { add, addField, kept, KEPT_SID } from './tasks-fixtures'
import type { KeptWorld } from './tasks-fixtures'

// 1.10.0 (research/PLAN_agent_models_1_10_0.md, K1-K17): the notes live in `$.store` under `tasks/<session id>`; a new process, a
// resume and a session end keep them, and only the person's own press removes one. "A new process" is a fresh test with the store
// seeded: a remount inside one test keeps the module's variables. A hot reload (module variables reset while an old copy runs)
// cannot be modelled here; the plan says the race of two writers of one key is narrowed, not closed.

const BAND = {
  plugin: 'agent-models',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 80, scroll: { offset: 0, bodyRows: 39 }, view: {} },
} as const
type Ui = Mounted<'terminal' | 'desktop', 'AbovePrompt'>

const S1 = KEPT_SID
const S2 = '22222222-3333-4444-8555-666666666666'
const S3 = '33333333-4444-4555-8666-777777777777'
const K1 = storeKey(S1)
const K2 = storeKey(S2)
const K3 = storeKey(S3)
const notes = (...texts: string[]) => ({ items: texts.map((text, i) => ({ id: i + 1, text })), nextId: texts.length + 1 })

const text = (ui: Ui, t: string | RegExp) => ui.find({ type: 'Text', text: t })
// 1.20.1: the label ends with the arrow (` ▾` closed, ` ▴` open); these checks compare the count only, TT1-TT3 check the arrow
const label = async (ui: Ui) => ((await ui.find({ type: 'Button', key: 'my-tasks' }))?.props.label as string | undefined)?.replace(/ [▾▴]$/, '')
const world = (on: On, entries: Readonly<Record<string, unknown>> = {}): KeptWorld => {
  on('agent.list', () => ({ value: [] }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return kept(on, entries)
}
const band = async ($: Engine) => {
  const ui = await $.ui.mount(BAND)
  await settle()
  await ui.redraw()
  return ui
}
const opened = async ($: Engine) => {
  const ui = await band($)
  await ui.press({ key: 'my-tasks' })
  await settle()
  await ui.redraw()
  return ui
}
const press = async (ui: Ui, key: string) => {
  await ui.press({ key })
  await settle()
  await ui.redraw()
}
const end = async ($: Engine, sid: string) => {
  await $.session.end({ reason: 'clear', sessionId: sid, resume: { id: sid } })
  await settle()
}
const hold = () => {
  let release: () => void = () => undefined
  const held = new Promise<void>(resolve => {
    release = resolve
  })
  return { held, release }
}
const stored = (w: KeptWorld, key: string) => w.store.get(key) as { items: { id: number; text: string }[]; nextId: number } | undefined
const lineOf = (make: (r: string) => string, words: string) => new RegExp(`^${make('').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*${words}`)
const texts = (w: KeptWorld, key: string) => stored(w, key)?.items.map(x => x.text)

// --- pure ---

test('K0 storedOf: nothing stored is the empty list; a malformed value is not a list; nextId never below a note', () => {
  expect(storedOf(undefined)).toEqual(NO_STORED)
  expect(storedOf(null)).toBeUndefined()
  expect(storedOf({ items: 'x', nextId: 1 })).toBeUndefined()
  expect(storedOf({ items: [{ id: 'a', text: 'x' }], nextId: 1 })).toBeUndefined()
  expect(storedOf({ items: [{ id: 5, text: 'x', extra: 1 }], nextId: 2 })).toEqual({ items: [{ id: 5, text: 'x' }], nextId: 6 })
  expect(storeKey('abc')).toBe('tasks/abc')
  expect(otherLists(['tasks/a', 'tasks/b', 'other'], 'tasks/a')).toBe(1)
})

// --- K1-K17 ---

test('K1 a new process (a resume) shows the stored notes; before the first read the button says tasks (…)', async ($, on) => {
  const w = world(on, { [K1]: notes('alpha', 'bravo') })
  const gate = hold()
  w.onGet = () => gate.held
  const ui = await $.ui.mount(BAND)
  await ui.redraw()
  expect(await label(ui)).toBe(TASKS_UNLOADED)
  gate.release()
  await settle()
  await ui.redraw()
  expect(await label(ui)).toBe('tasks (2)')
  await ui.unmount()
})

test('K2 add, edit, move, delete, apply and to prompt each change the store', async ($, on) => {
  const w = world(on)
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('prompt.fill', () => ({ isFilled: true }))
  const ui = await opened($)
  for (const t of ['a', 'b', 'c', 'd']) {
    await add(ui, t)
    await settle()
  }
  expect(texts(w, K1)).toEqual(['a', 'b', 'c', 'd'])
  await press(ui, 'task-down-1')
  expect(texts(w, K1)).toEqual(['b', 'a', 'c', 'd'])
  await press(ui, 'task-up-1')
  expect(texts(w, K1)).toEqual(['a', 'b', 'c', 'd'])
  await press(ui, 'task-edit-2')
  await ui.input({ key: 'task-editing', text: 'b2' })
  await settle()
  expect(texts(w, K1)).toEqual(['a', 'b2', 'c', 'd'])
  await press(ui, 'task-delete-1')
  expect(texts(w, K1)).toEqual(['b2', 'c', 'd'])
  await press(ui, 'task-apply-3')
  expect(texts(w, K1)).toEqual(['b2', 'd'])
  await press(ui, 'task-prompt-4')
  expect(texts(w, K1)).toEqual(['b2'])
  expect(stored(w, K1)?.nextId).toBe(5)
  await ui.unmount()
})

test('K3 another session id shows an empty list; the first session\'s notes are untouched', async ($, on) => {
  const w = world(on, { [K1]: notes('alpha') })
  w.sid = S2
  const ui = await opened($)
  expect(await label(ui)).toBe('tasks (0)')
  expect(await text(ui, NO_NOTES)).toBeDefined()
  expect(stored(w, K1)).toEqual(notes('alpha'))
  expect(w.sets).toEqual([])
  await ui.unmount()
})

test('K4 a /clear: the session end clears the copy, the tick loads the new session; the old one comes back by its id', async ($, on) => {
  const w = world(on, { [K1]: notes('alpha', 'bravo') })
  const clock = ownClock(on, 1_000_000)
  const ui = await opened($)
  expect(await label(ui)).toBe('tasks (2)')
  await end($, S1)
  w.sid = S2 // the engine moves to the new id after the end step; the next tick compares it with the loaded key
  for (let i = 0; i < 50 && !clock.isWaiting(); i += 1) await settle()
  await clock.tick(2000)
  await settle()
  await ui.redraw()
  expect(await label(ui)).toBe('tasks (0)')
  w.sid = S1
  for (let i = 0; i < 50 && !clock.isWaiting(); i += 1) await settle()
  await clock.tick(2000)
  await settle()
  await ui.redraw()
  expect(await label(ui)).toBe('tasks (2)')
  expect(stored(w, K1)).toEqual(notes('alpha', 'bravo'))
  await ui.unmount()
})

// A 1.9.0 atom: the `tasks` state holds notes and no `key` field until the mod writes it.
const seed19 = (on: On, items: { id: number; text: string }[], hasKey: boolean) => {
  let isSeeded = true
  const value = { isOpen: false, items, nextId: items.length + 1, draft: '', isSending: false, ...(hasKey ? { key: null } : {}) }
  on('state.get', { plugin: 'agent-models', key: 'tasks' }, async (_, e, next) => {
    const answer = await next(e)
    return isSeeded ? { value: { value, version: answer.value?.version ?? 0 } } : answer
  })
  on('state.set', { plugin: 'agent-models', key: 'tasks' }, (_, e, next) => {
    isSeeded = false
    return next(e)
  })
}

test('K5 the move from 1.9.0: an atom with notes and no key gives them to the empty store once', async ($, on) => {
  const w = world(on)
  seed19(on, notes('old1', 'old2').items, false)
  const ui = await opened($)
  expect(texts(w, K1)).toEqual(['old1', 'old2'])
  expect(await label(ui)).toBe('tasks (2)')
  await ui.unmount()
})

test('K6 a cleared atom (key null) with notes left in it moves nothing into the new session', async ($, on) => {
  const w = world(on)
  w.sid = S2
  seed19(on, notes('late').items, true)
  const ui = await opened($)
  expect(stored(w, K2)).toBeUndefined()
  expect(await label(ui)).toBe('tasks (0)')
  await ui.unmount()
})

test('K7 a refused read: the line shows, an add is refused and keeps its text; a later read shows the list', async ($, on) => {
  const w = world(on, { [K1]: notes('alpha') })
  w.onGet = () => ({ deny: 'disk gone' })
  const ui = await opened($)
  expect(await text(ui, lineOf(notRead, 'disk gone'))).toBeDefined()
  expect(await label(ui)).toBe(TASKS_UNLOADED)
  await add(ui, 'new one')
  await settle()
  await ui.redraw()
  expect((await addField(ui))?.props.value).toBe('new one')
  expect(w.sets).toEqual([])
  w.onGet = undefined
  await press(ui, 'my-tasks') // 1.20.1: a press on the open list closes it; the next press opens it and reads again
  await press(ui, 'my-tasks')
  expect(await label(ui)).toBe('tasks (1)')
  await ui.unmount()
})

test('K8 a refused save of an add: the note is not listed, the field keeps the text, the line says why', async ($, on) => {
  const w = world(on)
  w.onSet = () => ({ deny: 'store full' })
  const ui = await opened($)
  await add(ui, 'keep me')
  await settle()
  await ui.redraw()
  expect(await text(ui, lineOf(notSaved, 'store full'))).toBeDefined()
  expect(await label(ui)).toBe('tasks (0)')
  expect((await addField(ui))?.props.value).toBe('keep me')
  await ui.unmount()
})

test('K9 a refused removal after an Apply keeps the note and says so', async ($, on) => {
  const w = world(on, { [K1]: notes('send me') })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const ui = await opened($)
  w.onSet = () => ({ deny: 'locked' })
  await press(ui, 'task-apply-1')
  expect(await text(ui, lineOf(notRemoved, 'locked'))).toBeDefined()
  expect(texts(w, K1)).toEqual(['send me'])
  expect(await label(ui)).toBe('tasks (1)')
  await ui.unmount()
})

test('K10 two fast adds are both stored, in order, with ids n and n+1', async ($, on) => {
  const w = world(on, { [K1]: notes('a') })
  const ui = await opened($)
  const field = (await addField(ui))?.key ?? ''
  const one = ui.input({ key: field, text: 'b' })
  const two = ui.input({ key: field, text: 'c' })
  await Promise.all([one, two])
  await settle()
  expect(stored(w, K1)).toEqual({ items: [{ id: 1, text: 'a' }, { id: 2, text: 'b' }, { id: 3, text: 'c' }], nextId: 4 })
  await ui.unmount()
})

test('K11 a save held over a session end and a switch goes to the old key; the new session\'s copy is untouched', async ($, on) => {
  const w = world(on)
  const ui = await opened($)
  const gate = hold()
  w.onSet = () => gate.held
  await add(ui, 'pressed in S1')
  await settle()
  await end($, S1)
  w.sid = S2
  await press(ui, 'my-tasks') // loads S2
  gate.release()
  await settle()
  await ui.redraw()
  expect(texts(w, K1)).toEqual(['pressed in S1'])
  expect(stored(w, K2)).toBeUndefined()
  expect(await label(ui)).toBe('tasks (0)')
  await ui.unmount()
})

test('K12 an Apply whose submit is held over a switch removes the note from its own session only', async ($, on) => {
  const w = world(on, { [K1]: notes('same'), [K2]: notes('same') })
  const gate = hold()
  on('prompt.submit', async (_, e) => {
    await gate.held
    return { text: e.text }
  })
  const ui = await opened($)
  await ui.press({ key: 'task-apply-1' })
  await settle()
  await end($, S1)
  w.sid = S2
  await press(ui, 'my-tasks')
  gate.release()
  await settle()
  expect(texts(w, K1)).toEqual([])
  expect(texts(w, K2)).toEqual(['same'])
  await ui.unmount()
})

test('K13 the last note deleted keeps the key with its next id; the next add takes that id', async ($, on) => {
  const w = world(on, { [K1]: notes('only') })
  const ui = await opened($)
  await press(ui, 'task-delete-1')
  expect(stored(w, K1)).toEqual({ items: [], nextId: 2 })
  await add(ui, 'next')
  await settle()
  expect(stored(w, K1)).toEqual({ items: [{ id: 2, text: 'next' }], nextId: 3 })
  await ui.unmount()
})

test('K14 Close pressed while an add is being saved stays closed; an open edit row stays open', async ($, on) => {
  const w = world(on, { [K1]: notes('edit me') })
  const ui = await opened($)
  await press(ui, 'task-edit-1')
  const gate = hold()
  w.onSet = () => gate.held
  await add(ui, 'slow')
  await settle()
  await ui.redraw()
  expect(await ui.find({ type: 'Input', key: 'task-editing' })).toBeDefined()
  gate.release()
  await settle()
  await ui.redraw()
  expect(await ui.find({ type: 'Input', key: 'task-editing' }), 'the edit row survives the save').toBeDefined()
  const late = hold()
  w.onSet = () => late.held
  await add(ui, 'slower')
  await settle()
  await press(ui, 'tasks-close')
  expect(await ui.find({ type: 'Button', key: 'tasks-close' })).toBeUndefined()
  late.release()
  await settle()
  await ui.redraw()
  expect(await ui.find({ type: 'Button', key: 'tasks-close' }), 'still closed after the save resolved').toBeUndefined()
  expect(texts(w, K1)).toEqual(['edit me', 'slow', 'slower'])
  await ui.unmount()
})

test('K15 an add before the first read keeps its text and adds nothing; open waits for the read; other keys are never touched', async ($, on) => {
  const w = world(on, { [K1]: notes('stored'), [K3]: notes('other session') })
  const gate = hold()
  w.onGet = () => gate.held
  const seen: string[] = []
  const get = w.onGet
  w.onGet = key => {
    seen.push(key)
    return get(key)
  }
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'my-tasks' })
  await settle()
  await ui.redraw()
  await add(ui, 'too early')
  await settle()
  await ui.redraw()
  expect((await addField(ui))?.props.value, 'the early text is kept').toBe('too early')
  expect(w.sets).toEqual([])
  gate.release()
  await settle()
  await ui.redraw()
  expect(await label(ui)).toBe('tasks (1)')
  await add(ui, 'added')
  await settle()
  expect(texts(w, K1)).toEqual(['stored', 'added'])
  expect(stored(w, K3)).toEqual(notes('other session'))
  expect(seen.every(k => k === K1)).toBe(true)
  expect(w.sets.every(s => s.key === K1)).toBe(true)
  await ui.unmount()
})

test('K16 a press drawn for S1 does nothing after an in-process /resume to S3, whose note has the same id', async ($, on) => {
  const w = world(on, { [K1]: notes('mine'), [K3]: notes('theirs') })
  const ui = await opened($)
  w.sid = S3 // the switch, before any redraw or tick
  await press(ui, 'task-delete-1')
  expect(texts(w, K3)).toEqual(['theirs'])
  expect(texts(w, K1)).toEqual(['mine'])
  await ui.unmount()
})

test('K17 a refused read in another session clears the copy: no notes of S1 are shown as S2\'s', async ($, on) => {
  const w = world(on, { [K1]: notes('alpha') })
  const ui = await opened($)
  expect(await label(ui)).toBe('tasks (1)')
  w.sid = S2
  w.onGet = () => ({ deny: 'malformed' })
  await press(ui, 'my-tasks') // 1.20.1: a press on the open list closes it; the next press opens it and reads again
  await press(ui, 'my-tasks')
  expect(await label(ui)).toBe(TASKS_UNLOADED)
  expect(await text(ui, '1. alpha')).toBeUndefined()
  expect(await text(ui, lineOf(notRead, 'malformed'))).toBeDefined()
  await ui.unmount()
})

test('K18 session start loads the list', async ($, on) => {
  world(on, { [K1]: notes('a', 'b', 'c') })
  const ui = await $.ui.mount(BAND)
  await start($)
  await settle()
  await ui.redraw()
  expect(await label(ui)).toBe('tasks (3)')
  await ui.unmount()
})

test('K19 a store call that never answers is a refusal after the time bound: no Apply stays sending, the list reads again', async ($, on) => {
  const w = world(on, { [K1]: notes('send me') })
  const bound = hold()
  let isPassed = false
  on('clock.sleep', async () => {
    // the bounds asked before the test lets time pass end then; the ones asked after never end (they race a call that answers)
    if (isPassed) await new Promise<void>(() => undefined)
    await bound.held
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const ui = await opened($)
  w.onSet = () => new Promise<void>(() => undefined) // a lock nobody releases
  await ui.press({ key: 'task-apply-1' })
  await settle()
  isPassed = true
  bound.release() // the time bound passes for the calls in flight: the hung save
  await settle()
  await ui.redraw()
  expect(await text(ui, lineOf(notRemoved, noAnswer('the store')))).toBeDefined()
  expect(await text(ui, /Waits until Claude/)).toBeUndefined()
  w.onSet = undefined
  await press(ui, 'task-delete-1')
  expect(texts(w, K1)).toEqual([])
  await ui.unmount()
})

test('K20 a draw right after a session end, before the engine moves to the new id, never loads the ended list', async ($, on) => {
  const w = world(on, { [K1]: notes('alpha', 'bravo') })
  const ui = await opened($)
  expect(await label(ui)).toBe('tasks (2)')
  await end($, S1) // the id is still S1 here
  await ui.redraw()
  await settle()
  await ui.redraw()
  expect(await label(ui)).toBe(TASKS_UNLOADED)
  w.sid = S2
  await press(ui, 'my-tasks')
  expect(await label(ui)).toBe('tasks (0)')
  await ui.unmount()
})

test('K21 a session end drops a load that hangs: the next session reads its own list', async ($, on) => {
  const w = world(on, { [K2]: notes('new session') })
  w.onGet = () => new Promise<void>(() => undefined) // the first read never answers (no time bound: the clock is refused)
  const ui = await opened($)
  expect(await label(ui)).toBe(TASKS_UNLOADED)
  await end($, S1)
  w.sid = S2
  w.onGet = undefined
  await press(ui, 'my-tasks')
  expect(await label(ui)).toBe('tasks (1)')
  await ui.unmount()
})

test('K22 Close during a slow add keeps the text it kept; a refused, then shortened add leaves an empty field', async ($, on) => {
  const w = world(on)
  const ui = await opened($)
  const gate = hold()
  w.onSet = () => gate.held
  await add(ui, 'slow')
  await settle()
  await ui.input({ key: (await addField(ui))?.key ?? '', text: 'kept by close', kind: 'change' })
  await press(ui, 'tasks-close')
  gate.release()
  await settle()
  w.onSet = undefined
  await press(ui, 'my-tasks')
  expect((await addField(ui))?.props.value, 'the text Close kept').toBe('kept by close')
  await add(ui, 'x'.repeat(4001))
  await settle()
  await ui.redraw()
  expect((await addField(ui))?.props.value).toBe('x'.repeat(4001))
  await add(ui, 'short')
  await settle()
  await ui.redraw()
  expect((await addField(ui))?.props.value, 'the refused text is gone after a good add').toBe('')
  expect(texts(w, K1)).toEqual(['slow', 'short'])
  await ui.unmount()
})
