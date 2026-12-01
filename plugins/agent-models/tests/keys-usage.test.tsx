import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { capOf, chooseKey, LOW_LEFT } from '../hooks/keys-rules'
import { keysFetch } from '../hooks/keys'
import { apiAnswer, engineRequest, KEYS, keysWorld, mode, MODEL_URL, modOf, sessionKey, spin } from './keys-fixtures'
import type { KeysWorld } from './keys-fixtures'

// K33, K35, K36 (1.15.1, research/PLAN_agent_models_1_15_1.md, design F): under 5% left auto moves to another key, before the wall.


/** One engine request through the hook body; the token it went out with. */
const send = async ($: Engine, w: KeysWorld, url: string): Promise<string | undefined> => {
  const before = w.sent.length
  const r = (await keysFetch(modOf($, w), { url, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string>; body?: unknown } }).init))) as { deny?: string }
  await spin()
  if (r.deny !== undefined) throw new Error(r.deny)
  return w.sent.slice(before).filter(s => !s.isProbe).at(-1)?.token
}

const fresh = (r: { five: number; week: number }, w: KeysWorld) => ({ at: w.now, fiveHour: { used: r.five }, sevenDay: { used: r.week } })

test('K33 under 5% left auto moves to a key with more; when every key is low it stays; the choice and the cap leave low keys out', async ($, on) => {
  const w = keysWorld(on)
  mode(w, null, true)
  w.store.set('keys/reading/k1', fresh({ five: 97, week: 20 }, w)) // 3% left
  w.store.set('keys/reading/k2', fresh({ five: 40, week: 40 }, w))
  w.store.set('keys/reading/k3', fresh({ five: 30, week: 30 }, w))
  w.store.set('keys/session/sess-1', { pid: w.pid, pidStart: '7000', key: 'k1', at: w.now })
  w.procs.set(w.pid, '7000')
  expect(await send($, w, MODEL_URL)).toBe('tok-three') // the most left
  expect(sessionKey(w, 'sess-1')).toBe('k3')
  const low = keysWorld(on, { sid: 'sess-9' })
  mode(low, null, true, 'sess-9')
  for (const k of KEYS) low.store.set(`keys/reading/${k.label}`, fresh({ five: 98, week: 10 }, low))
  expect(await send($, low, MODEL_URL)).toBe('tok-one') // all low: the old order
  const readings = { k1: { at: 1, fiveHour: { used: 99 } }, k2: { at: 1, fiveHour: { used: 50 } }, k3: { at: 1, fiveHour: { used: 50 } } }
  const base = { keys: KEYS, readings, now: 1000, exclude: new Set<string>() }
  expect(chooseKey({ ...base, counts: { k2: 3, k3: 3 } })).toBe('k2') // k1 has room but is low: the cap goes to 6 on the others
  expect(capOf({ ...base, counts: { k2: 3, k3: 3 } })).toBe(6)
  expect(LOW_LEFT).toBe(5)
})

test('K35 the 5% rule never strands a session: high keys full → a low key with room; a probe that shows the other key low too → it stays', async () => {
  const r = (used: number) => ({ at: 1000, fiveHour: { used } })
  const base = { keys: KEYS, now: 1000, exclude: new Set<string>() }
  // k2 and k3 high but full at 6, k1 low with room: k1 (never no key at all)
  expect(chooseKey({ ...base, readings: { k1: r(97), k2: r(10), k3: r(10) }, counts: { k2: 6, k3: 6 } })).toBe('k1')
  expect(capOf({ ...base, readings: { k1: r(97), k2: r(10), k3: r(10) }, counts: { k2: 6, k3: 6 } })).toBe(3)
})

test('K36 a low key stays when the probe shows the other key low too (or gives no reading)', async ($, on) => {
  const w = keysWorld(on, { api: (_token: string, isProbe: boolean) => (isProbe ? { status: 200, headers: { 'anthropic-ratelimit-unified-5h-utilization': '0.98', 'anthropic-ratelimit-unified-5h-reset': '2000000000' } } : { status: 200 }) })
  mode(w, null, true)
  w.store.set('keys/reading/k1', fresh({ five: 97, week: 20 }, w)) // 3% left, held
  w.store.set('keys/reading/k2', { at: w.now - 20 * 60_000, fiveHour: { used: 10 } }) // stale: looks high, the probe says 98% used
  w.store.set('keys/reading/k3', fresh({ five: 99, week: 20 }, w)) // low
  w.store.set('keys/session/sess-1', { pid: w.pid, pidStart: '7000', key: 'k1', at: w.now })
  w.procs.set(w.pid, '7000')
  expect(await send($, w, MODEL_URL)).toBe('tok-one') // stays on k1
  expect(sessionKey(w, 'sess-1')).toBe('k1')
})
