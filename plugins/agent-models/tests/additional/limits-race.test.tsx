import { expect, test } from 'claude-code/testing'

import { BAND, L1, limitsButton, measured, MEASURED, pressLimits, spin, text, window, world } from '../limits-fixtures'

const TURN = { answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as const
const OTHER_LINE = '5h 50% left · resets in 1h 22m · week 74% left · resets Nov 14 · Fable 82% left' // drawn a minute after the clock start
const OTHER_BODY = JSON.stringify(measured({ five_hour: window(50) }))

// Rerun when toggleLimits, fetchLimits or the account read changes.
test('an account change clears the old numbers; a reopen under the new email within a minute fetches again', { timeoutMs: 20_000 }, async ($, on) => {
  let n = 0
  const w = await world($, on, () => ({ status: 200, text: n++ === 0 ? MEASURED : OTHER_BODY }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, isCollapsed: false } })
  await w.clock.advance(30_000)
  await pressLimits(ui)
  expect(await text(ui, L1)).toBeDefined()
  expect(w.calls).toHaveLength(1)
  await w.clock.advance(30_000) // 30 s after the fetch, 60 s after the account read
  w.acct.email = 'other@example.com'
  await $.turn.complete(TURN)
  await spin()
  await ui.redraw()
  expect((await limitsButton(ui))?.props.label).toBe('other@example.com')
  expect(await text(ui, /^5h /)).toBeUndefined() // the old account's numbers are gone
  await pressLimits(ui)
  expect(w.calls).toHaveLength(2)
  expect(await text(ui, OTHER_LINE)).toBeDefined()
  await ui.unmount()
})
