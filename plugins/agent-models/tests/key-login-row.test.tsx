// KR1-KR2 (1.16.2, research/PLAN_agent_models_1_16_2.md): the account row of a key login when the mod sees the requests. A key's
// token cannot read the usage endpoint (403), so the row draws the key login and that key's reading, never `limits unavailable`.
import { expect, test } from 'claude-code/testing'

import { keysFetch, keysTick, sawEngineRequest } from '../hooks/keys'
import { keyAccountText, shownReading } from '../hooks/keys-list'
import type { KeysView } from '../types'
import { fresh, keyLoginWorld, reading } from './relogin-fixtures'

const KEYS_REF = { plugin: 'agent-models', key: 'keys' } as const
const MODEL_URL = 'https://api.anthropic.com/v1/messages?beta=true'

const viewOf = async ($: Awaited<ReturnType<typeof fresh>>): Promise<KeysView> => {
  const v = (await $.state.get(KEYS_REF)).value as KeysView | undefined
  if (v === undefined) throw new Error('the keys view is not written')
  return v
}

test('KR1 a key login whose requests are seen draws the key login and its reading; a key in use in place draws that key', async () => {
  const w = keyLoginWorld()
  reading(w, 'k4', 40) // 60% left of the 5-hour window
  const $ = await fresh(w)
  await sawEngineRequest($) // the guard does not hide the requests
  for (let i = 0; i < 30; i += 1) await keysTick($) // the minute tick fills the login's row data
  const view = await viewOf($)
  expect(view.hidden).not.toBe(true)
  expect(keyAccountText(view)).toBe('key login · k4 · b@x')
  expect(shownReading(view)).toEqual({ fiveHour: { left: 60 } })
  const inPlace: KeysView = { ...view, mode: { pick: null, auto: true }, current: { label: 'k1', account: 'a@x', text: '', age: '', reading: { fiveHour: { left: 90 } } } }
  expect(keyAccountText(inPlace)).toBe('k1 · a@x')
  expect(shownReading(inPlace)).toEqual({ fiveHour: { left: 90 } })
})

test('KR2 a model request of a key login in the normal mode records the answer as that key\'s reading; the answer is unchanged', async () => {
  const w = keyLoginWorld()
  const $ = await fresh(w)
  for (let i = 0; i < 30; i += 1) await keysTick($)
  const answer = { value: { status: 200, headers: { 'anthropic-ratelimit-unified-5h-utilization': '0.25', 'anthropic-ratelimit-unified-7d-utilization': '0.5' } } }
  const got = await keysFetch($, { url: MODEL_URL, init: { method: 'POST', headers: {} } }, async () => answer)
  expect(got).toBe(answer)
  expect(w.store.get('keys/reading/k4')).toMatchObject({ fiveHour: { used: 25 }, sevenDay: { used: 50 } })
  const view = await viewOf($)
  expect(keyAccountText(view)).toBe('key login · k4 · b@x')
  expect(shownReading(view)).toMatchObject({ fiveHour: { left: 75 }, week: { left: 50 } })
})
