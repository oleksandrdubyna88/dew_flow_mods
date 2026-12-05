import { expect, test } from 'claude-code/testing'

import { WAKE_MS, WAKE_ON_NOTE, WAKE_SENT_NOTE, WAKE_TEXT } from '../hooks/wake'
import { TURN } from './account-fixtures'
import { advance, H, labelOf, lastWake, mountBand, pressWake, spin, START, wakeToasts, wakeWorld } from './wake-fixtures'

// 1.12.0 (research/PLAN_agent_models_1_12_0.md, E1-E7): the wake every hour of quiet, on by default; a press turns it off and it stays off.

test('E1 a new interactive session arms the wake by itself at now + 1 h; the label counts down', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  expect(WAKE_MS).toBe(H)
  const ui = await mountBand($)
  await advance(w, 2_000)
  expect(lastWake(w)?.nextAt).toBe(START + 2_000 + H)
  await ui.redraw()
  expect(await labelOf(ui)).toBe('wake in 1h 0m ▾')
  await ui.unmount()
})

test('E2 E3 E7 a press turns it off and it stays off; a press turns it on again', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await advance(w, 2_000)
  expect(lastWake(w)).not.toBeNull()
  await pressWake(ui) // off
  expect(lastWake(w)).toBeNull()
  await advance(w, 2_000)
  await advance(w, 2_000)
  expect(lastWake(w), 'the default does not arm it again').toBeNull()
  await pressWake(ui) // on
  expect(lastWake(w)?.nextAt).toBe(w.clk.now + H)
  await ui.unmount()
})

test('E4 a -p run is never armed by default', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  await spin()
  await advance(w, 2_000)
  await advance(w, 2_000)
  expect(w.writes.filter(x => x !== null)).toHaveLength(0)
})

test('E6 a finished turn moves the armed due time to now + 1 h; an hour of quiet sends the new wake text', async ($, on) => {
  on('turn.complete', () => ({ text: 'ok' })) // beneath the plugins: registered before the world's first call on $
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await advance(w, 2_000)
  await advance(w, 30 * 60_000) // half an hour
  await $.turn.complete(TURN)
  await spin()
  expect(lastWake(w)?.nextAt).toBe(w.clk.now + H)
  await advance(w, H) // an hour of quiet
  await spin()
  expect(w.sent.map(s => s.text)).toEqual([WAKE_TEXT])
  await ui.unmount()
})

test('E8 a turn longer than the hour is not quiet: no wake is claimed while it runs; its end counts the hour again', async ($, on) => {
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'ok' }))
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await advance(w, 2_000)
  await $.turn.start({ text: 'long work', turnId: 't9' })
  await spin()
  await advance(w, H + 60_000) // past the due time, the turn still runs
  expect(w.sent).toHaveLength(0)
  await $.turn.complete({ ...TURN, turnId: 't9' })
  await spin()
  expect(lastWake(w)?.nextAt).toBe(w.clk.now + H)
  await ui.unmount()
})

test('M3 the wake turning itself on is told once at the top right; a send tells the text and the next hour', async ($, on) => {
  const w = await wakeWorld($, on, { isDefaultOn: true })
  const ui = await mountBand($)
  await advance(w, 2_000)
  await advance(w, 2_000)
  expect(wakeToasts(w).filter(t => t === WAKE_ON_NOTE)).toHaveLength(1)
  expect(WAKE_ON_NOTE).toContain('after 1 hour of quiet')
  expect(WAKE_SENT_NOTE).toMatch(/^wake: sent «проверь, что все начатое .*…» — the next after 1 hour of quiet$/)
  await ui.unmount()
})
