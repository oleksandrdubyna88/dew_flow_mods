import { expect, test } from 'claude-code/testing'

import { A, mountRow, pinButton, pinWorld, PINS_KEY } from '../pins-fixtures'

// The mod draws a pin button under each of Claude's text answers; the answer itself is the engine's row and must never be lost.

const BLOCKS = [
  { name: 'a plain answer', id: A, hasPin: true },
  { name: 'a summary block', id: A, isSummary: true, hasPin: false },
  { name: 'a block with no transcript id', id: 'placeholder', hasPin: false },
  { name: 'an answer while the pins cannot be read', id: A, isRefused: true, hasPin: true },
]
for (const { name, id, isSummary = false, isRefused = false, hasPin } of BLOCKS) {
  test(`the engine's row of an answer is always drawn, with a pin button only where a pin works: ${name}`, async ($, on) => {
    pinWorld(on)
    if (isRefused) on('state.get', PINS_KEY, () => ({ deny: 'refused' }))
    const ui = await mountRow($, id, { text: 'Hello there', isSummary })
    expect(await ui.find({ type: 'Text', text: 'Hello there' })).toBeDefined()
    expect((await pinButton(ui, id)) !== undefined).toBe(hasPin)
    await ui.unmount()
  })
}
