// The session's own list of wake prompts: the fixed default (it can only be paused) and the person's prompts. A wake sends every active
// one, joined by a blank line, in one submit.
import { expect, test } from 'claude-code/testing'

import { promptsKey, WAKE_PROMPT_CHARS, WAKE_PROMPT_LIMIT } from '../../hooks/wake-prompts'
import { addPrompt, advance, dueNow, H, lastWake, mountBand, openList, pressKey, spin, TEXT, wakeWorld } from '../wake-fixtures'
import type { WakeWorld } from '../wake-fixtures'

const LIST_KEY = promptsKey('sess-w')
type Stored = { items: { id: number; text: string; isPaused: boolean }[]; nextId: number; isDefaultPaused: boolean }
const texts = (w: WakeWorld): string[] => (w.store.get(LIST_KEY) as Stored | undefined)?.items.map(x => x.text) ?? []

test('a wake sends the active prompts only, in one submit; with every prompt paused it sends nothing and waits another hour', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'alpha')
  await addPrompt(ui, 'beta')
  await pressKey(ui, 'wake-pause-1')
  await dueNow(w)
  expect(w.sent.map(s => s.text)).toEqual([`${TEXT}\n\nbeta`])
  await pressKey(ui, 'wake-pause-1') // alpha plays again
  await pressKey(ui, 'wake-pause-default')
  await advance(w, H)
  expect(w.sent.slice(1).map(s => s.text)).toEqual(['alpha\n\nbeta'])
  await pressKey(ui, 'wake-pause-1')
  await pressKey(ui, 'wake-pause-2')
  await advance(w, H)
  expect(w.sent).toHaveLength(2)
  expect(lastWake(w)?.nextAt).toBe(w.clk.now + H)
  await ui.unmount()
})

test('each edit, move or delete changes the prompt it was pressed on and no other', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  for (const text of ['one', 'two', 'three']) await addPrompt(ui, text)
  await pressKey(ui, 'wake-down-1')
  expect(texts(w)).toEqual(['two', 'one', 'three'])
  await pressKey(ui, 'wake-up-3')
  expect(texts(w)).toEqual(['two', 'three', 'one'])
  await pressKey(ui, 'wake-up-2') // the first row: no wrap
  expect(texts(w)).toEqual(['two', 'three', 'one'])
  await pressKey(ui, 'wake-edit-3')
  await ui.input({ key: 'wake-editing', text: 'three, edited' })
  await spin()
  await ui.redraw()
  expect(texts(w)).toEqual(['two', 'three, edited', 'one'])
  await pressKey(ui, 'wake-delete-3')
  expect(texts(w)).toEqual(['two', 'one'])
  await addPrompt(ui, 'four')
  expect((w.store.get(LIST_KEY) as Stored).items.map(x => x.id), 'the id of a deleted prompt is not used again').toEqual([2, 1, 4])
  await ui.unmount()
})

const items = Array.from({ length: WAKE_PROMPT_LIMIT }, (_, i) => ({ id: i + 1, text: `p${i}`, isPaused: false }))
for (const c of [
  { name: 'a full list', items, text: 'one too many' },
  { name: 'a text over the limit', items: items.slice(0, 1), text: 'x'.repeat(WAKE_PROMPT_CHARS + 1) },
  { name: 'a blank text', items: items.slice(0, 1), text: '   ' },
]) {
  test(`a prompt that cannot be kept changes nothing in the stored list: ${c.name}`, async ($, on) => {
    const w = await wakeWorld($, on, { isDefaultOn: true })
    const stored = { items: c.items, nextId: c.items.length + 1, isDefaultPaused: false }
    w.store.set(LIST_KEY, stored)
    const ui = await mountBand($)
    await openList(ui)
    await addPrompt(ui, c.text)
    expect(w.store.get(LIST_KEY)).toEqual(stored)
    await ui.unmount()
  })
}
