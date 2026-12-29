import { expect, test } from 'claude-code/testing'

import { addField, draw, K1, notesWorld, opened, press, texts, type } from '../tasks-fixtures'

// Rerun when changing the add field, `keepTyped` or `addTask` in hooks/tasks.tsx.
test('typing a note writes no state, and an added note draws a new, empty field', async ($, on) => {
  const w = notesWorld(on)
  let writes = 0
  on('state.set', { plugin: 'agent-models', key: 'tasks' }, (_, e, next) => {
    writes += 1
    return next(e)
  })
  const ui = await opened($)
  const first = (await addField(ui))?.key
  const before = writes
  for (const t of ['a', 'ab', 'abc', 'abcd']) await type(ui, t)
  expect(writes, 'a write per key would redraw older text over newer').toBe(before)
  await press(ui, 'tasks-add')
  expect(texts(w, K1)).toEqual(['abcd'])
  expect((await addField(ui))?.key, 'a late redraw of the old field cannot reach the new one').not.toBe(first)
  expect(await draw(ui)).toBe('')
  await ui.unmount()
})
