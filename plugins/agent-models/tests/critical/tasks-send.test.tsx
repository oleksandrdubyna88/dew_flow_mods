import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { submitRefusal } from '../../hooks/tasks'
import { gate, settle } from '../asked-fixtures'
import { add, K1, notes, notesWorld, opened, press, text, texts } from '../tasks-fixtures'

// Apply sends a note as a prompt and To prompt puts it in the prompt box: a note leaves the list only when its text got there.

const answers = (on: On, submit: () => Promise<unknown>, isFilled: boolean) => {
  const calls = { submits: 0, fills: 0 }
  on('prompt.submit', async (_, e) => {
    calls.submits += 1
    return ((await submit()) ?? { text: e.text }) as { text: string }
  })
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('prompt.fill', () => {
    calls.fills += 1
    return { isFilled }
  })
  return calls
}

test('a denied submit is a refusal, as a dropped one is', () => {
  expect(submitRefusal({ deny: 'not allowed' })).toBe('Not sent: not allowed') // called directly: the test kit refuses a hook that answers `deny`
})

const REFUSALS = [
  { name: 'an Apply that a hook drops', key: 'task-apply-1', submit: async () => ({ drop: 'a hook said no' }), line: /^Not sent/ },
  { name: 'an Apply that throws', key: 'task-apply-1', submit: () => Promise.reject(new Error('gone')), line: /^Not sent/ },
  { name: 'a To prompt that the box refuses', key: 'task-prompt-1', submit: async () => undefined, line: /^Not put in the prompt box/ },
]
for (const { name, key, submit, line } of REFUSALS) {
  test(`a note that was not sent stays in the list and the band says so: ${name}`, async ($, on) => {
    const w = notesWorld(on)
    answers(on, submit, false)
    const ui = await opened($)
    await add(ui, 'x')
    await press(ui, key)
    expect(texts(w, K1)).toEqual(['x'])
    expect(await text(ui, line)).toBeDefined()
    await ui.unmount()
  })
}

test('while an Apply waits for the turn to end, no note is sent, put in the prompt box or deleted a second time', async ($, on) => {
  const w = notesWorld(on, { [K1]: notes('a', 'b') })
  const submit = gate()
  const calls = answers(on, () => submit.wait, true)
  const ui = await opened($)
  await press(ui, 'task-apply-1')
  for (const key of ['task-apply-1', 'task-apply-2', 'task-prompt-1', 'task-delete-1']) {
    await press(ui, key)
    expect({ ...calls, notes: texts(w, K1) }, key).toEqual({ submits: 1, fills: 0, notes: ['a', 'b'] })
  }
  submit.release()
  await settle()
  await ui.redraw()
  expect(texts(w, K1), 'the sent note goes when the submit settles').toEqual(['b'])
  await press(ui, 'task-apply-2')
  expect(calls.submits, 'Apply works again').toBe(2)
  await ui.unmount()
})
