// Under 5% left, auto moves a session to another key before the limit stops it.
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { keysFetch } from '../../hooks/keys'
import { apiAnswer, engineRequest, KEYS, keysWorld, mode, MODEL_URL, modOf, sessionKey, spin } from '../keys-fixtures'
import type { KeysWorld } from '../keys-fixtures'

/** One engine request through the hook body; the token it went out with. */
const send = async ($: Engine, w: KeysWorld, url: string): Promise<string | undefined> => {
  const before = w.sent.length
  const r = (await keysFetch(modOf($, w), { url, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string>; body?: unknown } }).init))) as { deny?: string }
  await spin()
  if (r.deny !== undefined) throw new Error(r.deny)
  return w.sent.slice(before).filter(s => !s.isProbe).at(-1)?.token
}

const fresh = (r: { five: number; week: number }, w: KeysWorld) => ({ at: w.now, fiveHour: { used: r.five }, sevenDay: { used: r.week } })

test('under 5% left auto moves to a key with more; when every key is low it takes one all the same', async ($, on) => {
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
  expect(await send($, low, MODEL_URL)).toBe('tok-one') // all low: the file order
})
