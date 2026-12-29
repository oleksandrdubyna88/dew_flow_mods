import { expect, test } from 'claude-code/testing'

import { WAKE_GUARD_TICKS } from '../../hooks/wake'
import { advance, H, lastWake, mountBand, pressWake, START, wakeWorld } from '../wake-fixtures'

// Rerun when the guard that lets one tick at a time work on the wake changes.
test('a tick that never comes back is given up after 30 more ticks, and the wake is sent', async ($, on) => {
  const w = await wakeWorld($, on)
  const ui = await mountBand($)
  await pressWake(ui)
  const due = START + H
  w.clk.now = due
  w.afterRead = async () => {
    w.afterRead = undefined
    await new Promise<void>(() => undefined) // the first tick never comes back from its state read
  }
  for (let i = 0; i < WAKE_GUARD_TICKS; i += 1) await advance(w, 0)
  expect(w.sent, 'the guard turned 29 ticks away').toHaveLength(0)
  await advance(w, 0)
  expect(w.sent).toHaveLength(1)
  expect(lastWake(w)?.nextAt).toBe(due + H)
  await ui.unmount()
})
