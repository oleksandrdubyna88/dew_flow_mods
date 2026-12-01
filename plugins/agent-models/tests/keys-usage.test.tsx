import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { capOf, chooseKey, isUsageRequest, LOW_LEFT, tokenHash } from '../hooks/keys-rules'
import { keysFetch } from '../hooks/keys'
import { apiAnswer, engineRequest, KEYS, keysWorld, mode, MODEL_URL, modOf, sessionKey, spin } from './keys-fixtures'
import type { KeysWorld } from './keys-fixtures'

// K30-K33 (1.15.1, todo/PLAN_agent_models_1_15_1.md): the engine's own usage check goes out with the session's key (an
// organization login at its wall stopped every prompt before any request), and under 5% left auto moves to another key.

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage?at_wall=1'
const REDACTED = '[redacted]' // the engine's own credential, as the fixture's request carries it: untouched

/** One engine request through the hook body; the token it went out with. */
const send = async ($: Engine, w: KeysWorld, url: string): Promise<string | undefined> => {
  const before = w.sent.length
  const r = (await keysFetch(modOf($, w), { url, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string>; body?: unknown } }).init))) as { deny?: string }
  await spin()
  if (r.deny !== undefined) throw new Error(r.deny)
  return w.sent.slice(before).filter(s => !s.isProbe).at(-1)?.token
}

const fresh = (r: { five: number; week: number }, w: KeysWorld) => ({ at: w.now, fiveHour: { used: r.five }, sevenDay: { used: r.week } })

test('K30 a session on a key: the engine\'s usage check goes out with the key; no reading is written from it', async ($, on) => {
  const w = keysWorld(on)
  mode(w, 'k2', false)
  expect(await send($, w, USAGE_URL)).toBe('tok-two')
  expect(w.store.has('keys/reading/k2')).toBe(false)
  expect(sessionKey(w, 'sess-1')).toBe('k2')
})

test('K31 a session on keys that holds none yet takes a key for the usage check; with every key out it goes untouched', async ($, on) => {
  const w = keysWorld(on)
  mode(w, null, true)
  for (const k of KEYS) w.store.set(`keys/reading/${k.label}`, fresh({ five: 10, week: 10 }, w))
  expect(await send($, w, USAGE_URL)).toBe('tok-one')
  expect(sessionKey(w, 'sess-1')).toBe('k1')
  const out = keysWorld(on, { sid: 'sess-2' })
  mode(out, null, true, 'sess-2')
  for (const k of KEYS) out.store.set(`keys/reading/${k.label}`, { at: out.now, out: { reason: 'rate_limit', until: out.now + 3_600_000, tokenHash: tokenHash(k.token), since: out.now } })
  expect(await send($, out, USAGE_URL)).toBe(REDACTED) // never refused: the engine's check goes out on the normal login
})

test('K32 a normal session\'s usage check and a key session\'s profile call go out untouched; only the usage path is keyed', async ($, on) => {
  const w = keysWorld(on)
  mode(w, null, false)
  expect(await send($, w, USAGE_URL)).toBe(REDACTED)
  const k = keysWorld(on)
  mode(k, 'k1', false)
  expect(await send($, k, 'https://api.anthropic.com/api/oauth/profile')).toBe(REDACTED)
  expect(isUsageRequest('https://api.anthropic.com/api/oauth/usage')).toBe(true)
  expect(isUsageRequest('https://api.anthropic.com/api/oauth/usage?skip_spend=1')).toBe(true)
  expect(isUsageRequest('http://api.anthropic.com/api/oauth/usage')).toBe(false)
  expect(isUsageRequest('https://proxy.example.com/api/oauth/usage')).toBe(false)
  expect(isUsageRequest('https://api.anthropic.com/api/oauth/usage/x')).toBe(false)
})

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

test('K34 a key that may not read usage (403): the check goes again untouched, the engine never sees the 403; remembered for an hour', async ($, on) => {
  const w = keysWorld(on, { api: (token: string) => ({ status: token === 'tok-two' ? 403 : 200 }) })
  mode(w, 'k2', false)
  let seen: { headers?: Record<string, string> } | undefined
  const r = (await keysFetch(modOf($, w), { url: USAGE_URL, init: engineRequest }, async x => {
    seen = (x as { init?: { headers?: Record<string, string> } }).init
    return apiAnswer(w, seen)
  })) as { value?: { status: number } }
  await spin()
  expect(r.value?.status).toBe(200) // the untouched retry's answer
  expect(w.sent.filter(s => !s.isProbe).map(s => s.token)).toEqual(['tok-two', REDACTED])
  expect(seen?.headers?.authorization).toBe(REDACTED)
  const before = w.sent.length
  expect(await send($, w, USAGE_URL)).toBe(REDACTED) // within the hour: untouched at once, no keyed try
  expect(w.sent.length - before).toBe(1)
})

test('K30b the keyed usage check carries the oauth beta and its answer comes back unchanged', async ($, on) => {
  const w = keysWorld(on)
  mode(w, 'k1', false)
  let headers: Record<string, string> | undefined
  const answer = { value: { status: 200, ok: true, headers: { x: '1' }, text: '{"five_hour":{}}' } }
  const r = await keysFetch(modOf($, w), { url: USAGE_URL, init: engineRequest }, async x => {
    headers = (x as { init?: { headers?: Record<string, string> } }).init?.headers
    return answer
  })
  expect(r).toBe(answer)
  expect(headers?.authorization).toBe('Bearer tok-one')
  expect(headers?.['anthropic-beta']).toContain('oauth-2025-04-20')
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
