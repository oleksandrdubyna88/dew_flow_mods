import { expect, test } from 'claude-code/testing'

import { noAnswer, notRemoved } from '../../hooks/tasks'
import { gate, settle } from '../asked-fixtures'
import { K1, notes, notesWorld, opened, press, text, texts } from '../tasks-fixtures'

// Rerun when changing `bounded`, `enqueue`, `changeNotes` or `applyTask` in hooks/tasks.tsx.
test('a store call that never answers ends as a refusal, and the notes can be changed again', async ($, on) => {
  const w = notesWorld(on, { [K1]: notes('send me') })
  const bound = gate()
  let isPassed = false
  on('clock.sleep', async () => {
    // the bounds asked before the test lets time pass end then; the ones asked after never end (they race a call that answers)
    if (isPassed) await new Promise<void>(() => undefined)
    await bound.wait
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const ui = await opened($)
  w.onSet = () => new Promise<void>(() => undefined) // a lock nobody releases
  await ui.press({ key: 'task-apply-1' })
  await settle()
  isPassed = true
  bound.release() // the time bound passes for the call in flight: the hung save
  await settle()
  await ui.redraw()
  expect(await text(ui, notRemoved(noAnswer('the store')))).toBeDefined()
  expect(await text(ui, /Waits until Claude/)).toBeUndefined()
  w.onSet = undefined
  await press(ui, 'task-delete-1')
  expect(texts(w, K1)).toEqual([])
  await ui.unmount()
})
