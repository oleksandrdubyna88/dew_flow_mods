// LN1 (1.16.0, research/PLAN_agent_models_1_16_0.md, design E): the low-limit notice of a hidden login that no automatic move serves:
// a key login under 5% left with auto off, and a normal login whose requests the guard hides (its limits fetched when stale).
import { expect, test } from 'claude-code/testing'

import { LOW_MOVE_NOTE, LOW_NOTICE, NOTICE_LIMITS_MS, autoTick, noteTurnEnd } from '../hooks/auto-restart'
import { noteKeysTurn, startKeysTurn } from '../hooks/keys'
import { fresh, keyLoginWorld, markerOf, reading, worldOf } from './relogin-fixtures'
import type { World } from './relogin-fixtures'

const LOW_TICKS = 300 // the 2 s tick: one look every 10 minutes

/** The guard hides the requests of this session: an answered turn with no engine request seen. */
const hide = async ($: Awaited<ReturnType<typeof fresh>>): Promise<void> => {
  startKeysTurn('t1')
  await noteKeysTurn($, { turnId: 't1', reason: 'answer', usage: {} })
}
const looks = async ($: Awaited<ReturnType<typeof fresh>>, n = 1): Promise<void> => {
  for (let i = 0; i < n * LOW_TICKS; i += 1) await autoTick($, undefined)
}
const told = (w: World, who: string): number => w.toasts.filter(t => t === LOW_NOTICE(who)).length
const keyLoginLow = (isAuto: boolean, k1Used = 10): World => {
  const w = keyLoginWorld()
  w.store.set('keys/mode/sess-l', { pick: null, auto: isAuto })
  reading(w, 'k4', 97)
  reading(w, 'k1', k1Used)
  return w
}

test('LN1 a hidden key login under 5% with auto off and another key high: one notice, not again until it went back over 5%', async () => {
  const w = keyLoginLow(false)
  const $ = await fresh(w)
  await hide($)
  await looks($)
  expect(told(w, 'k4')).toBe(1)
  expect(LOW_NOTICE('k4')).toBe('login k4 has under 5% left — press relogin on a key with room')
  await looks($, 2)
  expect(told(w, 'k4')).toBe(1) // not again in the window
  expect(w.commands).toEqual([]) // auto is off: nothing moves by itself
  reading(w, 'k4', 50) // back over 5%
  await looks($)
  reading(w, 'k4', 98)
  await looks($)
  expect(told(w, 'k4')).toBe(2) // a new window under 5%: told again
})

test('LN1b with auto on the 5% move runs and no notice is told; with no high key nothing is told or moved', async () => {
  const moving = keyLoginLow(true)
  const $ = await fresh(moving)
  await hide($)
  noteTurnEnd(moving.now - 200_000)
  await looks($)
  expect(moving.commands).toEqual(['exit'])
  expect(markerOf(moving)).toMatchObject({ login: 'k1' })
  expect(moving.toasts).toContain(LOW_MOVE_NOTE('k4', 'k1'))
  expect(told(moving, 'k4')).toBe(0)

  const none = keyLoginLow(false, 98) // every key is low: no key with room
  const $n = await fresh(none)
  await hide($n)
  await looks($n)
  expect(told(none, 'k4')).toBe(0)
  expect(none.commands).toEqual([])
})

test('LN1c a key login whose requests are not hidden is not told: the keys switch inside the session', async () => {
  const w = keyLoginLow(false)
  const $ = await fresh(w)
  await looks($) // no answered turn without a request: not hidden
  expect(told(w, 'k4')).toBe(0)
})

test('LN1d a hidden normal login: its limits are fetched when stale, a window under 5% tells once, and the fetch is not repeated within 10 minutes', async () => {
  const w = worldOf({ limitsLeft: { fiveHour: 80, week: 3 } })
  reading(w, 'k1', 10)
  reading(w, 'k4', 10)
  const $ = await fresh(w)
  await hide($)
  await looks($)
  expect(w.limitsFetches).toBe(1)
  expect(told(w, 'normal')).toBe(1) // the weekly window counts too
  await looks($, 2)
  expect(w.limitsFetches).toBe(1) // the last fetch is under 10 minutes old
  expect(told(w, 'normal')).toBe(1)
  w.now += NOTICE_LIMITS_MS + 1
  reading(w, 'k1', 10)
  reading(w, 'k4', 10)
  w.limitsLeft = { fiveHour: 80, week: 60 } // back over 5%
  await looks($)
  expect(w.limitsFetches).toBe(2)
  w.now += NOTICE_LIMITS_MS + 1
  reading(w, 'k1', 10)
  reading(w, 'k4', 10)
  w.limitsLeft = { fiveHour: 2, week: 60 }
  await looks($)
  expect(told(w, 'normal')).toBe(2) // the 5-hour window under 5%: told again
})

test('LN1e a normal login the guard does not hide, one with no key with room, and a login of its own token fetch nothing and tell nothing', async () => {
  const open = worldOf({ limitsLeft: { fiveHour: 1, week: 1 } })
  reading(open, 'k1', 10)
  const $o = await fresh(open)
  await looks($o)
  expect(open.limitsFetches).toBe(0)
  expect(told(open, 'normal')).toBe(0)

  const full = worldOf({ limitsLeft: { fiveHour: 1, week: 1 } })
  reading(full, 'k1', 99)
  reading(full, 'k4', 99)
  const $f = await fresh(full)
  await hide($f)
  await looks($f)
  expect(full.limitsFetches).toBe(0)
  expect(told(full, 'normal')).toBe(0)

  const own = worldOf({ limitsLeft: { fiveHour: 1, week: 1 } })
  own.env.set('CLAUDE_CODE_OAUTH_TOKEN', 'own-token') // claude-as
  reading(own, 'k1', 10)
  const $a = await fresh(own)
  await hide($a)
  await looks($a)
  expect(own.limitsFetches).toBe(0)
  expect(told(own, 'normal')).toBe(0)
})
