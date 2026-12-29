import { expect, test } from 'claude-code/testing'

import { LOW_NOTICE, NOTICE_LIMITS_MS, autoTick } from '../../hooks/auto-restart'
import { noteKeysTurn, startKeysTurn } from '../../hooks/keys'
import { fresh, reading, worldOf } from '../relogin-fixtures'

const LOW_TICKS = 300 // the 2 s tick: one look every 10 minutes

// Rerun when the notice of a low limit or its fetch of the limits changes.
test('a normal login whose requests are hidden is told once when it falls under 5%, by limits fetched at most every 10 minutes', async () => {
  const w = worldOf({ limitsLeft: { fiveHour: 80, week: 3 } })
  const $ = await fresh(w)
  startKeysTurn('t1')
  await noteKeysTurn($, { turnId: 't1', reason: 'answer', usage: {} }) // an answer with no request seen: the guard hides them
  /** One look of the notice with these limits; the fetches and the notices so far. */
  const look = async (week: number, later = 0): Promise<{ fetches: number; told: number }> => {
    w.now += later
    w.limitsLeft = { fiveHour: 80, week }
    for (const key of ['k1', 'k4']) reading(w, key, 10) // a key with room to go to
    for (let i = 0; i < LOW_TICKS; i += 1) await autoTick($, undefined)
    return { fetches: w.limitsFetches, told: w.toasts.filter(t => t === LOW_NOTICE('normal')).length }
  }
  expect(await look(3)).toEqual({ fetches: 1, told: 1 })
  expect(await look(3), 'the last fetch is young').toEqual({ fetches: 1, told: 1 })
  expect(await look(60, NOTICE_LIMITS_MS + 1), 'back over 5%').toEqual({ fetches: 2, told: 1 })
  expect(await look(2, NOTICE_LIMITS_MS + 1), 'a new week that runs low is told again').toEqual({ fetches: 3, told: 2 })
})
