// The wake is on by default, after an hour of quiet; the person can turn it off, and it stays off.
import { expect, test } from 'claude-code/testing'

import { OFF_MARK } from '../../hooks/wake'
import { TURN } from '../account-fixtures'
import { advance, H, lastWake, mountBand, pressWake, spin, START, TEXT, wakeWorld } from '../wake-fixtures'

test('the wake turned off stays off, also in the new session after a /clear, until it is turned on again', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await advance(w, 2_000)
  expect(lastWake(w)).not.toBeNull()
  await pressWake(ui) // off
  expect(w.store.get(`${OFF_MARK}sess-w`), 'kept for a resume in a new process').toBe(true)
  await advance(w, 2_000)
  await advance(w, H)
  expect(lastWake(w)).toBeNull()
  await $.session.end({ reason: 'clear', sessionId: 'sess-w', resume: { id: 'sess-new' } })
  w.sid = 'sess-new'
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await spin()
  await advance(w, 2_000)
  await advance(w, H)
  expect(lastWake(w)).toBeNull()
  expect(w.sent).toHaveLength(0)
  expect(w.store.get(`${OFF_MARK}sess-new`), 'the choice moved to the new session id').toBe(true)
  await pressWake(ui) // on
  expect(lastWake(w)?.nextAt).toBe(w.clk.now + H)
  await ui.unmount()
})

test('turned on while the store refuses the choice: the wake is on, and the message says a resume will be off again', async ($, on) => {
  const w = await wakeWorld($, on) // the store holds the off mark
  const ui = await mountBand($)
  w.onDelete = () => ({ deny: 'disk gone' })
  await pressWake(ui) // on
  expect(lastWake(w)?.nextAt).toBe(w.clk.now + H)
  expect(w.toasts.at(-1)).toMatch(/^wake: on for this run only — the choice could not be saved: .*disk gone/)
  await ui.unmount()
})

test('a -p run is never armed by default', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  await spin()
  await advance(w, 2_000)
  await advance(w, 2_000)
  expect(w.writes.filter(x => x !== null)).toHaveLength(0)
})

test('a new session is armed by itself; a turn longer than the hour is not quiet: the wake comes an hour after its end', async ($, on) => {
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'ok' }))
  const w = await wakeWorld($, on, { isDefaultOn: true })
  await advance(w, 2_000)
  expect(lastWake(w)?.nextAt).toBe(START + 2_000 + H)
  await $.turn.start({ text: 'long work', turnId: 't9' })
  await spin()
  await advance(w, H + 60_000) // past the due time, the turn still runs
  expect(w.sent).toHaveLength(0)
  await $.turn.complete({ ...TURN, turnId: 't9' })
  await spin()
  expect(lastWake(w)?.nextAt).toBe(w.clk.now + H)
  await advance(w, H)
  expect(w.sent.map(s => s.text)).toEqual([TEXT])
})
