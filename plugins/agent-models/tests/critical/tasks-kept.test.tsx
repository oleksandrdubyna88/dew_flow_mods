import { expect, mock, test } from 'claude-code/testing'

import { SENDING, SESSION_CHANGED } from '../../hooks/tasks'
import { storeKey } from '../../hooks/tasks-store'
import { gate, settle } from '../asked-fixtures'
import { ownClock } from '../limits-fixtures'
import { add, addField, draw, end, K1, label, notes, notesWorld, opened, press, S1, stored, text, texts } from '../tasks-fixtures'

// The notes are the person's own words and the store holds the only copy: only the person's own press changes a list, and only the
// list of its own session.

const S2 = '22222222-3333-4444-8555-666666666666'
const K2 = storeKey(S2)

test('each button of a note changes the stored list, and Apply and To prompt send its text once', async ($, on) => {
  const w = notesWorld(on)
  const sent: { text: string; origin: unknown }[] = []
  const fills: { text: string; mode: unknown }[] = []
  on('prompt.submit', (_, e) => {
    sent.push({ text: e.text, origin: e.origin })
    return { text: e.text }
  })
  on('prompt.read', () => ({ value: { text: 'draft', cursor: 5 } }))
  on('prompt.fill', (_, e) => {
    fills.push({ text: e.text, mode: e.mode })
    return { isFilled: true }
  })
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
  expect(sent).toEqual([{ text: 'c', origin: { kind: 'plugin', name: 'agent-models', asUser: true } }])
  await press(ui, 'task-prompt-4')
  expect(texts(w, K1)).toEqual(['b2'])
  expect(fills).toEqual([{ text: '\nd', mode: 'append' }])
  expect(sent, 'To prompt submits nothing').toHaveLength(1)
  expect(stored(w, K1)?.nextId, 'an id is never reused').toBe(5)
  await ui.unmount()
})

test('a new session starts with an empty list, and a resumed one shows its stored notes', async ($, on) => {
  const w = notesWorld(on, { [K1]: notes('alpha', 'bravo') })
  const clock = ownClock(on, 1_000_000)
  const tick = async () => {
    for (let i = 0; i < 50 && !clock.isWaiting(); i += 1) await settle()
    await clock.tick(2000)
    await settle()
    await ui.redraw()
  }
  const ui = await opened($)
  expect(await label(ui)).toBe('tasks (2)')
  await end($, S1)
  w.sid = S2 // the engine moves to the new id after the end step; the next tick reads it
  await tick()
  expect(await label(ui)).toBe('tasks (0)')
  w.sid = S1
  await tick()
  expect(await label(ui)).toBe('tasks (2)')
  expect(stored(w, K1)).toEqual(notes('alpha', 'bravo'))
  await ui.unmount()
})

const DAMAGED = { items: 'x', nextId: 1 }
const REFUSALS = [
  { name: 'the store refuses the read', value: notes('alpha'), onGet: () => ({ deny: 'disk gone' }) },
  { name: 'the stored value is damaged', value: DAMAGED },
  { name: 'the store refuses the write', value: notes('alpha'), onSet: () => ({ deny: 'store full' }) },
]
for (const { name, value, ...answers } of REFUSALS) {
  test(`an added note keeps the stored list and the typed text: ${name}`, async ($, on) => {
    const w = Object.assign(notesWorld(on, { [K1]: value }), answers)
    const ui = await opened($)
    await add(ui, 'new one')
    await settle()
    await ui.redraw()
    expect(w.store.get(K1)).toEqual(value)
    expect(await text(ui, /^\d+\. new one/)).toBeUndefined()
    expect((await addField(ui))?.props.value).toBe('new one')
    await ui.unmount()
  })
}

test('two fast adds are both stored, in order, each with its own id', async ($, on) => {
  const w = notesWorld(on, { [K1]: notes('a') })
  const ui = await opened($)
  const field = (await addField(ui))?.key ?? ''
  await Promise.all([ui.input({ key: field, text: 'b' }), ui.input({ key: field, text: 'c' })])
  await settle()
  expect(stored(w, K1)).toEqual(notes('a', 'b', 'c'))
  await ui.unmount()
})

test('an Apply held over a /clear blocks no button of the new session, and removes its note from its own session only', async ($, on) => {
  const w = notesWorld(on, { [K1]: notes('same'), [K2]: notes('new', 'same') })
  const submit = gate()
  const sent: string[] = []
  on('prompt.submit', async (_, e) => {
    sent.push(e.text)
    if (sent.length === 1) await submit.wait
    return { text: e.text }
  })
  const ui = await opened($)
  await press(ui, 'task-apply-1')
  await end($, S1)
  w.sid = S2
  await press(ui, 'my-tasks')
  await press(ui, 'task-apply-1') // the same id as the note whose submit is held
  expect(sent).toEqual(['same', 'new'])
  expect(texts(w, K2)).toEqual(['same'])
  submit.release()
  await settle()
  await ui.redraw()
  expect(texts(w, K1)).toEqual([])
  expect(texts(w, K2)).toEqual(['same'])
  expect(await label(ui)).toBe('tasks (1)')
  expect(await text(ui, '1. same')).toBeDefined()
  await ui.unmount()
})

test('a press on a note drawn before a /resume does nothing to the note with the same id in the resumed session', async ($, on) => {
  const w = notesWorld(on, { [K1]: notes('mine'), [K2]: notes('theirs') })
  const ui = await opened($)
  w.sid = S2 // the switch, before any redraw or tick
  await press(ui, 'task-delete-1')
  expect(texts(w, K2)).toEqual(['theirs'])
  expect(texts(w, K1)).toEqual(['mine'])
  await ui.unmount()
})

test('a held Apply is not sent again when its session is resumed, and its note is free once it settles', async ($, on) => {
  const w = notesWorld(on, { [K1]: notes('once'), [K2]: notes() })
  const submit = gate()
  let sent = 0
  on('prompt.submit', async () => {
    sent += 1
    await submit.wait
    return { drop: 'refused' }
  })
  const ui = await opened($)
  await press(ui, 'task-apply-1')
  for (const [from, to] of [[S1, S2], [S2, S1]] as const) {
    await end($, from)
    w.sid = to
    await press(ui, 'my-tasks')
  }
  await press(ui, 'task-apply-1')
  expect(sent).toBe(1)
  expect(await text(ui, SENDING)).toBeDefined()
  submit.release()
  await settle()
  await ui.redraw()
  expect(await text(ui, SENDING)).toBeUndefined()
  expect(texts(w, K1)).toEqual(['once'])
  await press(ui, 'task-delete-1')
  expect(texts(w, K1)).toEqual([])
  await ui.unmount()
})

for (const isEdit of [false, true]) {
  test(`a text entered after a session change, in a list drawn before it, is kept in the add field: ${isEdit ? 'an edit' : 'a new note'}`, async ($, on) => {
    const w = notesWorld(on, { [K1]: notes('mine'), [K2]: notes('theirs') })
    const ui = await opened($)
    if (isEdit) await press(ui, 'task-edit-1')
    w.sid = S2 // the switch, before any redraw or tick
    if (isEdit) await ui.input({ key: 'task-editing', text: 'my words' })
    else await add(ui, 'my words')
    await settle()
    await ui.redraw()
    expect(await draw(ui)).toBe('my words')
    expect(await text(ui, SESSION_CHANGED)).toBeDefined()
    expect([texts(w, K1), texts(w, K2)]).toEqual([['mine'], ['theirs']])
    await ui.unmount()
  })
}

test('a change that is being saved when the session ends reaches the store before the end goes on', async ($, on) => {
  const w = notesWorld(on, { [K1]: notes('done', 'open') })
  mock.clock(on)
  const save = gate()
  const ui = await opened($)
  w.onSet = () => save.wait
  await press(ui, 'task-delete-1')
  let isEnded = false
  const ending = $.session.end({ reason: 'clear', sessionId: S1, resume: { id: S1 } }).then(() => {
    isEnded = true
  })
  await settle()
  expect(isEnded, 'the end waits for the save').toBe(false)
  save.release()
  await ending
  expect(texts(w, K1)).toEqual(['open'])
  await ui.unmount()
})
