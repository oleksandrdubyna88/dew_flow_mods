// The timer of the wake: each 2 s tick compares the clock with the due time and sends the wake prompt once it has come. The clock is
// steered by hand: `advance` moves it and runs one period of the timer.
import { expect, test } from 'claude-code/testing'

import { advance, gate, H, lastWake, mountBand, pressWake, spin, START, TEXT, tick, wakeWorld } from '../wake-fixtures'

const ARMED = { nextAt: START + H, minute: 60 } // what turning the wake on at START stores

test('a wake is sent once at its due time, never before; a computer asleep for seven hours gives one wake, not seven', async ($, on) => {
  const w = await wakeWorld($, on)
  const held = gate()
  w.holds[0] = held.wait
  const ui = await mountBand($)
  await pressWake(ui)
  await advance(w, H - 4_000)
  expect(w.sent).toHaveLength(0)
  await advance(w, 4_000) // now = nextAt
  expect(w.sent).toEqual([{ text: TEXT, origin: expect.objectContaining({ kind: 'plugin', name: 'agent-models', asUser: true }) }])
  expect(lastWake(w)?.nextAt, 'the next due time is set while the prompt still waits for its turn').toBe(w.clk.now + H)
  await advance(w, 2_000)
  expect(w.sent).toHaveLength(1)
  held.release()
  await spin()
  await advance(w, 7 * H)
  expect(w.sent).toHaveLength(2)
  expect(lastWake(w)?.nextAt).toBe(w.clk.now + H)
  await advance(w, 2_000)
  expect(w.sent).toHaveLength(2)
  await ui.unmount()
})

test('a tick that read a due wake sends nothing when the due time was moved before its claim', async ($, on) => {
  const w = await wakeWorld($, on)
  const ui = await mountBand($)
  await pressWake(ui)
  w.clk.now = ARMED.nextAt
  const g = gate()
  w.afterRead = async () => {
    w.afterRead = undefined
    await g.wait // the tick holds the due state it read; later reads (the presses) go through
  }
  const ticking = tick(w, 0)
  await spin()
  await pressWake(ui) // off
  await pressWake(ui) // on again: the due time is now + 1 h, as if another process had claimed this one
  g.release()
  await ticking
  await spin()
  expect(w.sent).toHaveLength(0)
  expect(lastWake(w)?.nextAt).toBe(ARMED.nextAt + H)
  await ui.unmount()
})

test('a stored off mark keeps a resumed session off: no wake is armed and none is sent', async ($, on) => {
  const w = await wakeWorld($, on) // the store holds the off mark of this session; this process never saw the press
  await advance(w, 2_000)
  await advance(w, H)
  expect(w.writes).toHaveLength(0)
  expect(w.sent).toHaveLength(0)
})

test('the end of a session turns its wake off before the next session can start', async ($, on) => {
  const w = await wakeWorld($, on, { seed: ARMED })
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  await spin()
  expect(w.events).toEqual(['write:null', 'end'])
})

test('a wake prompt that never starts holds back one due time; two hours after it was sent it counts as lost and the wake goes on', async ($, on) => {
  const w = await wakeWorld($, on)
  w.holds[0] = new Promise<void>(() => undefined) // the person removed it from the queue: it never settles
  const ui = await mountBand($)
  await pressWake(ui)
  await advance(w, H)
  expect(w.sent).toHaveLength(1)
  await advance(w, H)
  expect(w.sent, 'nothing piles up behind a prompt that may still wait').toHaveLength(1)
  await advance(w, H)
  expect(w.sent).toHaveLength(2)
  await ui.unmount()
})
