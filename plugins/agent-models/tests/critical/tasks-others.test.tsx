import { expect, mock, test } from 'claude-code/testing'

import { storeKey } from '../../hooks/tasks-store'
import { NOTE_CHANGED, NOTE_GONE } from '../../hooks/tasks-others'
import { K1, label, notes, notesWorld, opened, press, S1, stored, text, texts } from '../tasks-fixtures'

// The notes of other sessions are the person's own words and the store holds the only copy: a note leaves a list only by a press on it,
// and a move that fails half-way leaves it in both lists.

const A = storeKey('aaaaaaaa-2222-4333-8444-555555555555')
const B = storeKey('bbbbbbbb-2222-4333-8444-555555555555')
const C = storeKey('cccccccc-2222-4333-8444-555555555555')
const D = storeKey('dddddddd-2222-4333-8444-555555555555')
const idIn = (key: string, id: number) => `${key.slice('tasks/'.length)}-${id}`
const NOW = Date.UTC(2026, 11, 29, 12)
const DAY = 24 * 60 * 60_000
const LONG = `${'word '.repeat(40)}the end\nof the note`

test('the row shows the notes of other sessions only, newest change first, a long one whole on a press; with none there is no row', async ($, on) => {
  mock.clock(on, { now: NOW })
  const damaged = { items: 'x', nextId: 1 }
  const w = notesWorld(on, {
    [K1]: notes('mine'),
    [A]: notes('undated'), // written before 1.20.2
    [B]: { ...notes('older'), at: NOW - 3 * DAY, folder: 'api' },
    [C]: { ...notes(LONG), at: NOW - 5 * 60_000, folder: 'site' },
    [D]: damaged,
  })
  const ui = await opened($)
  const row = async () => (await ui.find({ type: 'Button', key: 'others' }))?.props.label
  expect(await row()).toBe('notes of other sessions (3) ▾')
  expect(await text(ui, 'older')).toBeUndefined()
  await press(ui, 'others')
  const drawn = (await ui.findAll({ type: 'Text' })).map(x => x.text)
  const at = (t: string) => drawn.findIndex(x => x.startsWith(t))
  const order = ['site · 5 min ago', 'word word', 'api · 3 d ago', 'older', 'an earlier session', 'undated'].map(at)
  expect(order).toEqual([...order].sort((a, b) => a - b))
  expect(order).not.toContain(-1)
  expect(await text(ui, LONG)).toBeUndefined()
  await press(ui, `other-all-${idIn(C, 1)}`)
  expect(await text(ui, LONG)).toBeDefined()
  for (const key of [A, B, C]) await press(ui, `other-delete-${idIn(key, 1)}`)
  expect(await row()).toBeUndefined()
  expect(w.store.get(D), 'a list that cannot be read is never written').toEqual(damaged)
  expect(texts(w, K1)).toEqual(['mine'])
  await ui.unmount()
})

test('a full page does not hide the notes behind it: the next page shows them with nothing changed', async ($, on) => {
  const w = notesWorld(on, { [A]: notes(...Array.from({ length: 11 }, (_, i) => `note ${i + 1}`)) })
  const ui = await opened($)
  await press(ui, 'others')
  expect(await text(ui, 'note 10')).toBeDefined()
  expect(await text(ui, 'note 11')).toBeUndefined()
  await press(ui, 'others-next')
  expect(await text(ui, 'note 11')).toBeDefined()
  expect(texts(w, A)).toHaveLength(11)
  expect((await ui.find({ type: 'Button', key: 'others-next' }))?.props.label).toBe('back to the first 10 (now 11-11 of 11)')
  await ui.unmount()
})

test('`move here` puts the whole note into this list and takes it out of the other, once also for two fast presses', async ($, on) => {
  const w = notesWorld(on, { [K1]: notes('mine'), [A]: notes('stays', LONG) })
  const ui = await opened($)
  await press(ui, 'others')
  const key = `other-move-${idIn(A, 2)}`
  await Promise.all([ui.press({ key }), ui.press({ key })])
  await press(ui, 'others')
  expect(texts(w, K1)).toEqual(['mine', LONG])
  expect(stored(w, A)).toEqual({ items: notes('stays').items, nextId: 3 })
  expect(await label(ui)).toBe('tasks (2)')
  await ui.unmount()
})

const FULL = notes(...Array.from({ length: 100 }, (_, i) => `n${i}`))
for (const { name, own, refused, mine, there } of [
  { name: 'this list is full', own: FULL, refused: undefined, mine: 100, there: 1 },
  { name: 'the store refuses to save it here', own: notes('mine'), refused: K1, mine: 1, there: 1 },
  { name: 'the store refuses to take it out there', own: notes('mine'), refused: A, mine: 2, there: 1 },
]) {
  test(`a move that cannot be finished never loses the note and says why: ${name}`, async ($, on) => {
    const w = notesWorld(on, { [K1]: own, [A]: notes('precious') })
    w.onSet = key => (key === refused ? { deny: 'store full' } : undefined)
    const ui = await opened($)
    await press(ui, 'others')
    await press(ui, `other-move-${idIn(A, 1)}`)
    expect(texts(w, K1)).toHaveLength(mine)
    expect(texts(w, A)).toHaveLength(there)
    expect(await text(ui, refused === undefined ? /holds at most 100/ : /store full/)).toBeDefined()
    await ui.unmount()
  })
}

for (const action of ['delete', 'move']) {
  test(`a press on a note its own session has changed meanwhile changes nothing: ${action}`, async ($, on) => {
    const w = notesWorld(on, { [K1]: notes('mine'), [A]: notes('old') })
    const ui = await opened($)
    await press(ui, 'others')
    const now = { items: [{ id: 1, text: 'edited' }, { id: 2, text: 'added' }], nextId: 3 }
    w.store.set(A, now) // the other terminal
    await press(ui, `other-${action}-${idIn(A, 1)}`)
    expect(w.store.get(A)).toEqual(now)
    expect(texts(w, K1)).toEqual(['mine'])
    expect(await text(ui, NOTE_GONE)).toBeDefined()
    expect(await text(ui, 'edited'), 'the row shows the list as it is now').toBeDefined()
    await ui.unmount()
  })
}

test('a note changed by its own session while it is moved stays there, and the move says so', async ($, on) => {
  const w = notesWorld(on, { [K1]: notes('mine'), [A]: notes('old') })
  const now = notes('edited')
  w.onSet = key => {
    if (key === K1) w.store.set(A, now) // the other terminal, while this list is saved
    return undefined
  }
  const ui = await opened($)
  await press(ui, 'others')
  await press(ui, `other-move-${idIn(A, 1)}`)
  expect(texts(w, K1)).toEqual(['mine', 'old'])
  expect(w.store.get(A)).toEqual(now)
  expect(await text(ui, new RegExp(NOTE_CHANGED))).toBeDefined()
  await ui.unmount()
})

test('presses on two notes at once are both done', async ($, on) => {
  const w = notesWorld(on, { [A]: notes('one', 'two', 'three') })
  const ui = await opened($)
  await press(ui, 'others')
  await Promise.all([ui.press({ key: `other-move-${idIn(A, 1)}` }), ui.press({ key: `other-delete-${idIn(A, 2)}` })])
  await press(ui, 'others')
  expect(texts(w, A)).toEqual(['three'])
  expect(texts(w, K1)).toEqual(['one'])
  await ui.unmount()
})

test('a changed list keeps when and in which folder it was changed, for the other sessions to tell it by', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('session.root', () => ({ value: '/home/me/git/shop/' }))
  const w = notesWorld(on, { [K1]: notes('a', 'b') })
  const ui = await opened($)
  await press(ui, 'task-delete-1')
  expect(w.store.get(K1)).toMatchObject({ at: NOW, folder: 'shop' })
  expect(w.sid).toBe(S1)
  await ui.unmount()
})
