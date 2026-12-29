import { expect, test } from 'claude-code/testing'
import type { UiScrollArgs, UiScrollResult } from 'claude-code'

import { questionPress } from '../../hooks/answer'
import { pinPress, runPress } from '../../hooks/pins'
import { labels, listKeys, opened, script, settle, start, world } from '../asked-fixtures'
import { A, pin, SCROLL_REJECTED, seededPins } from '../pins-fixtures'

// The `from the end` list: the last questions of the session, then the pins. The engine refuses a scroll that follows an `await`, and
// the test kit does not show where a drawn press scrolls: with no engine under it the scroll is refused, which the mod tells in a toast.

test('the list shows typed and queued questions newest first, and a press scrolls to its row before it awaits anything', async ($, on) => {
  const w = world(on)
  const f = script(w)
  seededPins(on, [pin(A, 'a pinned answer')])
  f.typed('qA', 'alpha question')
  f.assistant('a1')
  f.queued('qB', 'bravo question')
  f.assistant('a2')
  f.typed('qC', 'charlie question')
  f.assistant('a3')
  await start($)
  const ui = await opened($)
  expect(await listKeys(ui)).toEqual(['answer-q-qC', 'answer-q-qB', 'answer-q-qA', 'answer-separator', `pin-go-${A}`])
  expect(await labels(ui)).toEqual(['› charlie question', '› bravo question', '› alpha question'])

  // the target and the moment of the scroll, with a scroll of the test's own
  for (const [press, id] of [[questionPress('qC', true), 'qC'], [pinPress(pin(A, 'a pinned answer')), A]] as const) {
    const scrolls: UiScrollArgs[] = []
    const pressing = runPress((args): Promise<UiScrollResult> => {
      scrolls.push(args)
      return Promise.resolve({})
    }, () => undefined, press)
    expect(scrolls, 'called before the press yields').toEqual([{ to: { requestId: id }, block: 'start' }])
    await pressing
  }

  // each drawn row reaches the scroll in as many turns of the microtask queue as the pin's row, which scrolls at once
  const turnsToToast = async (key: string): Promise<number> => {
    const before = w.toasts.length
    void ui.press({ key }) // not awaited: `ui.press` itself waits for the handler to settle
    let turns = 0
    while (w.toasts.length === before && turns < 1000) {
      turns += 1
      await Promise.resolve()
    }
    await settle()
    return turns
  }
  const atOnce = await turnsToToast(`pin-go-${A}`)
  for (const id of ['qC', 'qB', 'qA']) expect(await turnsToToast(`answer-q-${id}`), id).toBe(atOnce)
  expect(w.toasts, 'every press reached the scroll').toEqual([
    `pin: ${SCROLL_REJECTED}`, `last answer: ${SCROLL_REJECTED}`, `earlier question: ${SCROLL_REJECTED}`, `earlier question: ${SCROLL_REJECTED}`,
  ])
  await ui.unmount()
})
