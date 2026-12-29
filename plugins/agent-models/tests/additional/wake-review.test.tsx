// The stored list of wake prompts: what a reader accepts, and which of two writes wins.
import { expect, test } from 'claude-code/testing'

import { NO_PROMPTS, promptsKey, promptsOf, WAKE_PROMPT_CHARS, WAKE_PROMPT_LIMIT } from '../../hooks/wake-prompts'
import { addPrompt, gate, hasText, mountBand, openList, pressKey, spin, wakeWorld } from '../wake-fixtures'

const item = (id: number, text: unknown, isPaused = false) => ({ id, text, isPaused })
const good = { items: [item(1, 'a'), item(2, 'b', true)], nextId: 3, isDefaultPaused: true }

// Rerun when the rules, the limits or the stored shape of the prompt list change.
test('a stored list that breaks one rule is read as the default list, never in part', () => {
  expect(promptsOf(good)).toEqual(good)
  expect(promptsOf({ ...good, items: [item(1, 'x'.repeat(WAKE_PROMPT_CHARS))] }).items, 'exactly the limit is good').toHaveLength(1)
  const bad: [string, unknown][] = [
    ['a text', 'text'],
    ['a number', 7],
    ['null', null],
    ['prompts that are no array', { ...good, items: 'x' }],
    ['a prompt that is no text', { ...good, items: [item(1, 1)] }],
    ['a blank prompt', { ...good, items: [item(1, '   ')] }],
    ['a prompt over the limit', { ...good, items: [item(1, 'x'.repeat(WAKE_PROMPT_CHARS + 1))] }],
    ['more prompts than the limit', { ...good, items: Array.from({ length: WAKE_PROMPT_LIMIT + 1 }, (_, i) => item(i + 1, `p${i}`)), nextId: 99 }],
    ['the same id twice', { ...good, items: [item(1, 'a'), item(1, 'b')] }],
    ['id 0', { ...good, items: [item(0, 'a')] }],
    ['an unsafe id', { ...good, items: [item(2 ** 53, 'a')] }],
    ['a negative nextId', { ...good, nextId: -3 }],
    ['a fractional nextId', { ...good, nextId: 1.5 }],
  ]
  for (const [name, value] of bad) expect(promptsOf(value), name).toEqual(NO_PROMPTS)
})

// Rerun when the queue of the changes or its time bound changes.
test('a store write that ran out of time and lands late does not replace a newer change', async ($, on) => {
  const bound = gate()
  let isPassed = false
  on('clock.sleep', async () => {
    if (isPassed) await new Promise<void>(() => undefined) // the bounds asked later never end
    await bound.wait
    return { value: undefined }
  })
  const key = promptsKey('sess-w')
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await openList(ui)
  await addPrompt(ui, 'one')
  const slow = gate()
  w.onSet = k => (k === key ? slow.wait : undefined) // the next write is slow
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
  expect(w.store.get(key)).toEqual({ items: [item(1, 'one', true), item(2, 'two')], nextId: 3, isDefaultPaused: false })
  await ui.unmount()
})
