import { expect, test } from 'claude-code/testing'

import { endKeysSession, keysFetch, NORMAL_FALLBACK, readingView, setKeysInteractive } from '../hooks/keys'
import { keyAccountText, readingParts } from '../hooks/keys-list'
import { isWorthWriting, mergeOther, otherName, otherWindowsOf, parseKeys, tokenHash } from '../hooks/keys-rules'
import { apiAnswer, engineRequest, entry, keysWorld, mode, MODEL_URL, modOf, reading, spin } from './keys-fixtures'

// 1.11.2 (research/PLAN_agent_models_1_11_2.md, N1-N4): the picked key at once, every limit window, one name per row.

const BAND = {
  plugin: 'agent-models',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 160, scroll: { offset: 0, bodyRows: 39 }, view: {} },
} as const
const KEYS_REF = { plugin: 'agent-models', key: 'keys' } as const

test('N1 an answer of the old key after a pick does not put it back into the account row', async ($, on) => {
  const w = keysWorld(on, { api: () => ({ status: 200, headers: reading(0.1, 0.2) }) })
  mode(w, 'k1', false)
  entry(w, 'sess-1', 'k1', 100, '5000')
  const m = modOf($, w)
  let release: () => void = () => undefined
  const held = new Promise<void>(r => { release = r })
  const inFlight = keysFetch(m, { url: MODEL_URL, init: engineRequest }, async x => {
    await held // a long answer of k1
    return apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init)
  })
  await spin()
  entry(w, 'sess-1', 'k2', 100, '5000') // the press took k2 meanwhile
  mode(w, 'k2', false)
  release()
  await inFlight
  const view = (await m.state.get(KEYS_REF)).value
  expect(view?.current).toBeUndefined() // k1's late answer wrote no current
})

test('N1b a press on a key row shows the picked key in the account row at once, with its stored reading', async ($, on) => {
  const w = keysWorld(on)
  w.store.set('keys/reading/k2', { at: w.now, fiveHour: { used: 10 }, sevenDay: { used: 30 } })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  await ui.press({ key: 'keys-k2' })
  await spin()
  await ui.redraw()
  expect((await ui.findAll({ type: 'Text' })).some(t => t.text === 'k2 · two@example.com')).toBe(true)
  await ui.unmount()
})

test('N2 another window: the exact header match, the names, the draw after the weekly part', () => {
  const headers = {
    'anthropic-ratelimit-unified-7d_fable-utilization': '0.3',
    'anthropic-ratelimit-unified-7d_fable-reset': '2000600000',
    'anthropic-ratelimit-unified-5h_fable-utilization': '0.1',
    'anthropic-ratelimit-unified-7d-utilization': '0.5',
    'anthropic-ratelimit-unified-7d-surpassed-threshold': '0.75',
    'anthropic-ratelimit-unified-fallback-percentage': '0.5',
    'anthropic-ratelimit-unified-odd-utilization': '42',
    'anthropic-ratelimit-unified-7d_empty-utilization': ' ',
  }
  const other = otherWindowsOf(headers, 1000)
  expect(Object.keys(other).sort()).toEqual(['5h_fable', '7d_fable'])
  expect(other['7d_fable']).toEqual({ used: 30, at: 1000, resetsAt: 2_000_600_000_000 })
  expect([otherName('7d_fable'), otherName('5h_fable'), otherName('weird')]).toEqual(['Fable', 'Fable 5h', 'weird'])
  const view = readingView({ at: 1000, sevenDay: { used: 50 }, other }, 1000, tokenHash('t'))
  const parts = readingParts(view, 1000)
  expect(parts.map(p => p.text).join('')).toBe('week 50% left · resets — · Fable 70% left · Fable 5h 90% left')
  expect(parts.filter(p => p.isValue === true).map(p => [p.text, p.color])).toEqual([['50%', '#f97316'], ['70%', '#22c55e'], ['90%', '#22c55e']])
})

test('N3 other windows merge per tag, drop after their reset or 7 days unseen; a new tag is worth a write', () => {
  const prev = { '7d_fable': { used: 30, at: 0, resetsAt: 10_000 } }
  expect(mergeOther(prev, {}, 5_000)).toEqual(prev) // a probe without it keeps it
  expect(mergeOther(prev, {}, 10_000)).toBeUndefined() // its reset passed
  expect(mergeOther({ x: { used: 1, at: 0 } }, {}, 7 * 24 * 60 * 60_000)).toBeUndefined() // not carried for 7 days
  const a = { at: 0, sevenDay: { used: 5 } }
  expect(isWorthWriting(a, { at: 1000, sevenDay: { used: 5 }, other: { '7d_fable': { used: 1, at: 1000 } } })).toBe(true)
})

test('N4 a key whose account is its label shows the name once; another account is still shown', () => {
  const parsed = parseKeys(JSON.stringify([{ label: 'a@x.com', account: 'A@X.com ', token: 't1' }, { label: '200usd', account: 'me@x.com', token: 't2' }])) as { keys: { label: string; account: string }[] }
  expect(parsed.keys.map(k => [k.label, k.account])).toEqual([['a@x.com', ''], ['200usd', 'me@x.com']])
  const v = (label: string, account: string) => ({ isOpen: false, rows: [], mode: { pick: label, auto: false }, current: { label, account, text: '', age: '' } })
  expect(keyAccountText(v('a@x.com', ''))).toBe('a@x.com')
  expect(keyAccountText(v('200usd', 'me@x.com'))).toBe('200usd · me@x.com')
})

test('N5 (1.12.0) with more than one key and no choice saved, auto is on by default; with one key, the normal login; a saved choice wins', async ($, on) => {
  const w = keysWorld(on)
  const m = modOf($, w)
  const sent: string[] = []
  const send = () => keysFetch(m, { url: MODEL_URL, init: engineRequest }, async x => {
    const r = await apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init)
    sent.push(w.sent.at(-1)?.token ?? '')
    return r
  })
  for (const k of ['k1', 'k2', 'k3']) w.store.set(`keys/reading/${k}`, { at: w.now, sevenDay: { used: k === 'k2' ? 5 : 50 } })
  await send()
  expect(sent.at(-1)).toBe('tok-two') // auto by default: the key with the most left
  mode(w, null, false) // the person chose the normal login
  await send()
  expect(sent.at(-1)).toBe('[redacted]')
  w.store.delete('keys/mode/sess-1')
  w.keysText = JSON.stringify([{ label: 'only', account: '', token: 'tok-only' }])
  w.keysMtime += 1000
  await send()
  expect(sent.at(-1)).toBe('[redacted]') // one key: the normal login by default
})

test('N6 the default auto with no free key falls back to the normal login; a saved auto refuses', async ($, on) => {
  const w = keysWorld(on)
  const m = modOf($, w)
  for (const k of ['k1', 'k2', 'k3']) w.store.set(`keys/reading/${k}`, { at: w.now, out: { reason: 'rate_limit', until: w.now + 60_000, tokenHash: tokenHash(`tok-${k === 'k1' ? 'one' : k === 'k2' ? 'two' : 'three'}`) } })
  const r = (await keysFetch(m, { url: MODEL_URL, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init))) as { value?: unknown; deny?: string }
  expect(r.deny).toBeUndefined()
  expect(w.sent.filter(s => !s.isProbe).at(-1)?.token).toBe('[redacted]') // the normal login
  mode(w, null, true) // a saved auto
  const r2 = (await keysFetch(m, { url: MODEL_URL, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init))) as { deny?: string }
  expect(r2.deny).toBeDefined()
})

test('N7 a -p run gets no default auto', async ($, on) => {
  const w = keysWorld(on)
  setKeysInteractive(false)
  try {
    await keysFetch(modOf($, w), { url: MODEL_URL, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init))
    expect(w.sent.at(-1)?.token).toBe('[redacted]')
  } finally {
    setKeysInteractive(true)
  }
})

test('K11b a /clear carries a saved normal login too: the new session does not fall into the default auto', async ($, on) => {
  const w = keysWorld(on)
  mode(w, null, false) // the person pressed normal login
  const m = modOf($, w)
  await endKeysSession(m, 'sess-1', 'clear')
  w.sid = 'sess-2'
  await keysFetch(m, { url: MODEL_URL, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init))
  expect(w.store.get('keys/mode/sess-2')).toEqual({ pick: null, auto: false })
  expect(w.sent.at(-1)?.token).toBe('[redacted]')
})

// 1.13.2: the key told at the top right once per change (research/PLAN_agent_models_1_13_2.md, M4)
test('M4 the first key, a manual pick and the fall back to the normal login are each told once; the same key again tells nothing', async ($, on) => {
  const w = keysWorld(on)
  const m = modOf($, w)
  await endKeysSession(m, w.sid, 'other') // a clean start of what was told
  const req = () => keysFetch(m, { url: MODEL_URL, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init))
  const keyNotes = () => w.toasts.filter(t => t.startsWith('key:'))
  await req()
  const first = keyNotes()
  expect(first).toHaveLength(1)
  expect(first[0]).toMatch(/^key: k\d$/)
  await req()
  expect(keyNotes()).toHaveLength(1)
  const firstKey = first[0]!.slice(5)
  const other = firstKey === 'k2' ? 'k3' : 'k2'
  mode(w, other, false) // a manual pick: auto off, this key
  await req()
  expect(keyNotes().at(-1)).toBe(`key: ${firstKey} → ${other}`)
  expect(w.toasts.join('\n')).not.toContain('tok-')
  mode(w, null, true)
  w.store.delete(`keys/mode/${w.sid}`)
  for (const k of ['k1', 'k2', 'k3']) w.store.set(`keys/reading/${k}`, { at: w.now, out: { reason: 'rate_limit', until: w.now + 60_000, tokenHash: tokenHash(`tok-${k === 'k1' ? 'one' : k === 'k2' ? 'two' : 'three'}`) } })
  await req()
  expect(keyNotes().at(-1)).toBe(`key: ${other} → ${NORMAL_FALLBACK}`)
  await endKeysSession(m, w.sid, 'other')
})

test('M4b a -p run tells no key', async ($, on) => {
  const w = keysWorld(on)
  const m = modOf($, w)
  await endKeysSession(m, w.sid, 'other')
  mode(w, null, true)
  setKeysInteractive(false)
  try {
    await keysFetch(m, { url: MODEL_URL, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init))
  } finally {
    setKeysInteractive(true)
  }
  expect(w.toasts.filter(t => t.startsWith('key:'))).toEqual([])
  await endKeysSession(m, w.sid, 'other')
})

test('M4c a /clear goes on from the key last told: the new id tells nothing for the same key', async ($, on) => {
  const w = keysWorld(on)
  const m = modOf($, w)
  await endKeysSession(m, w.sid, 'other')
  mode(w, 'k2', false)
  const req = () => keysFetch(m, { url: MODEL_URL, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init))
  await req()
  expect(w.toasts.filter(t => t.startsWith('key:'))).toEqual(['key: k2'])
  await endKeysSession(m, w.sid, 'clear')
  w.sid = 'sess-after-clear'
  await req()
  expect(w.toasts.filter(t => t.startsWith('key:'))).toEqual(['key: k2'])
  await endKeysSession(m, w.sid, 'other')
})
