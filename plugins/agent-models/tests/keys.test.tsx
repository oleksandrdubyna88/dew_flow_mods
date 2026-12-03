import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { chooseKey, isModelRequest, leftOf, limitOf, parseKeys, procStart, tokenHash, windowsOf, withKey, isWorthWriting } from '../hooks/keys-rules'
import { endKeysSession, FULL, GUARD, isGuardedCall, keysFetch, NO_FILE, NO_KEY_LEFT, pickFull, pickGone, switchFailed } from '../hooks/keys'
import { keyAccountText, keyReadingLine } from '../hooks/keys-list'
import { resetKeysStore } from '../hooks/keys-store'
import { apiAnswer, engineRequest, entry, KEYS, keysWorld, LIMIT, mode, MODEL_URL, modOf, outOf, reading, sessionKey, spin, used } from './keys-fixtures'
import type { KeysWorld } from './keys-fixtures'

// 1.11.0 (research/PLAN_agent_models_1_11_0.md, K1-K18): a session's model requests go out with its long-lived key, the answers are
// its readings, and in `auto` a key at its limit is marked out and the same request goes again with the next key.

const BAND = {
  plugin: 'agent-models',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 120, scroll: { offset: 0, bodyRows: 39 }, view: {} },
} as const
// The hook body as the engine's `http.fetch` chain runs it: `next` is the API. A refusal (`{ deny }`) throws, as the caller reads it.
let world: KeysWorld
const send = async ($: Engine, url = MODEL_URL) => {
  const w = world
  const r = (await keysFetch(modOf($, w), { url, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string>; body?: unknown } }).init))) as { value?: { status: number }; deny?: string }
  await spin()
  if (r.deny !== undefined) throw new Error(r.deny)
  return r.value as { status: number }
}
const tokens = (w: KeysWorld) => w.sent.filter(s => !s.isProbe).map(s => s.token)

// --- K1, K18 and the pure rules ---

test('K1 the order: no reading first, then the most left (the fuller window counts), a passed reset is 0%, file order on a tie', () => {
  const keys = parseKeys(JSON.stringify({ tokens: KEYS })) as { keys: typeof KEYS }
  expect(keys.keys.map(k => k.label)).toEqual(['k1', 'k2', 'k3'])
  const now = 1000
  const r = (five: number, week: number, resets = 2000) => ({ at: now, fiveHour: { used: five, resetsAt: resets }, sevenDay: { used: week, resetsAt: resets } })
  const base = { keys: keys.keys, counts: {}, now, exclude: new Set<string>() }
  expect(chooseKey({ ...base, readings: { k1: r(10, 10), k3: r(0, 0) } })).toBe('k2') // k2 has no reading
  expect(chooseKey({ ...base, readings: { k1: r(10, 90), k2: r(50, 20), k3: r(30, 30) } })).toBe('k3') // left: 10, 50, 70
  expect(chooseKey({ ...base, readings: { k1: r(99, 99, 500), k2: r(50, 20), k3: r(30, 30) } })).toBe('k1') // k1 reset at 500: 0% used
  expect(chooseKey({ ...base, readings: { k1: r(40, 40), k2: r(40, 40), k3: r(40, 40) } })).toBe('k1')
  expect(leftOf(undefined, now)).toBeUndefined()
})

test('K1b out, full (6) and excluded keys are never chosen; a new token clears an out', () => {
  const now = 1000
  const keys = KEYS
  const out = (label: string, token: string) => ({ at: now, out: { reason: 'rate_limit' as const, until: 5000, tokenHash: tokenHash(token) } })
  expect(chooseKey({ keys, readings: { k1: out('k1', 'tok-one') }, counts: { k2: 6 }, now, exclude: new Set(['k3']) })).toBeUndefined()
  expect(chooseKey({ keys, readings: { k1: out('k1', 'an-old-token') }, counts: { k2: 6 }, now, exclude: new Set(['k3']) })).toBe('k1')
  expect(chooseKey({ keys, readings: { k1: out('k1', 'tok-one') }, counts: {}, now: 6000, exclude: new Set() })).toBe('k1') // until passed
})

test('K16 only https://api.anthropic.com/v1/messages gets a key; the header swap keeps the betas and adds the oauth one', () => {
  expect(isModelRequest('https://api.anthropic.com/v1/messages?beta=true')).toBe(true)
  expect(isModelRequest('https://api.anthropic.com/v1/messages/count_tokens')).toBe(false)
  expect(isModelRequest('https://proxy.example.com/v1/messages')).toBe(false)
  expect(isModelRequest('http://api.anthropic.com/v1/messages')).toBe(false)
  const h = withKey({ Authorization: '[redacted]', 'X-Api-Key': 'k', 'anthropic-beta': 'a,b' }, 'tok')
  expect(h).toEqual({ 'anthropic-beta': 'a,b,oauth-2025-04-20', authorization: 'Bearer tok' })
})

test('K18 the readings: windows from the headers, the limit rule, a write only on a point moved or a minute passed', () => {
  expect(windowsOf(reading(0.234, 0.86))).toEqual({ fiveHour: { used: 23.4, resetsAt: 2_000_000_000_000 }, sevenDay: { used: 86, resetsAt: 2_000_600_000_000 } })
  expect(limitOf(429, LIMIT, 0)).toEqual({ isLimit: true, until: 2_000_600_000_000 })
  expect(limitOf(429, { 'anthropic-ratelimit-unified-status': 'allowed' }, 0)).toEqual({ isLimit: false }) // a throttle
  expect(limitOf(429, { 'anthropic-ratelimit-unified-status': 'rejected', 'retry-after': '30' }, 1000)).toEqual({ isLimit: true, until: 31_000 })
  expect(limitOf(429, { 'anthropic-ratelimit-unified-status': 'rejected' }, 1000)).toEqual({ isLimit: true, until: 1000 + 3_600_000 })
  expect(limitOf(200, LIMIT, 0)).toEqual({ isLimit: false })
  const prev = { at: 0, sevenDay: { used: 50 } }
  expect(isWorthWriting(prev, { at: 30_000, sevenDay: { used: 50.5 } })).toBe(false)
  expect(isWorthWriting(prev, { at: 30_000, sevenDay: { used: 51 } })).toBe(true)
  expect(isWorthWriting(prev, { at: 60_000, sevenDay: { used: 50 } })).toBe(true)
  expect(procStart('9 (a ) b) S 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 777 20')).toBe('777')
})

// --- K3, K4: normal and key sessions ---

test('K3 a normal session: every request goes on untouched, also with a broken keys file; nothing is written', async ($, on) => {
  const w = (world = keysWorld(on, { keysText: '{not json' }))
  const r = await send($)
  expect(r.status).toBe(200)
  expect(w.sent).toEqual([{ token: '[redacted]', isProbe: false }])
  expect([...w.store.keys()]).toEqual([])
})

test('K4 a session on a key: the key goes out, the reading is written from the answer, no token is stored or shown', async ($, on) => {
  const w = (world = keysWorld(on, { api: () => ({ status: 200, headers: reading(0.25, 0.5) }) }))
  mode(w, 'k2', false)
  const r = await send($)
  expect(r.status).toBe(200)
  expect(tokens(w)).toEqual(['tok-two'])
  expect(used(w, 'k2')).toBe(50)
  expect(sessionKey(w, 'sess-1')).toBe('k2')
  const everything = JSON.stringify([...w.store.entries()]) + JSON.stringify(w.toasts)
  for (const k of KEYS) expect(everything.includes(k.token)).toBe(false)
  expect(await send($, 'https://api.anthropic.com/v1/messages/count_tokens').then(x => x.status)).toBe(200)
  expect(w.sent.at(-1)?.token).toBe('[redacted]') // another path keeps the base login
})

test('P3 on Claude Code 2.1.334, which refuses the mod\'s $.fs read of its own /proc entry, a session on a key still sends with the key', async ($, on) => {
  // 1.15.6 (todo/PLAN_agent_models_1_15_6.md): the engine refuses `$.fs.read(/proc/<own pid>/stat)` with UNHELD; the key switch
  // failed and stopped every request. The start time is read through `cat`, in the same format as before.
  resetKeysStore() // the start time of this process is cached per process: read it again
  try {
    const w = (world = keysWorld(on, { ownUnheld: true, api: () => ({ status: 200, headers: reading(0.25, 0.5) }) }))
    mode(w, 'k2', false)
    const r = await send($)
    expect(r.status).toBe(200)
    expect(tokens(w)).toEqual(['tok-two'])
    expect(w.cats).toEqual([['cat', '/proc/100/stat']])
    expect((w.store.get('keys/session/sess-1') as { pidStart?: string } | undefined)?.pidStart).toBe('5000') // field 22, as an older mod writes it
  } finally {
    resetKeysStore()
  }
})

// --- K5-K8, K14, K15: the limit ---

test('K5 auto at the limit: the key is out until its reset, the same request goes again with the next key, the turn gets the 200', async ($, on) => {
  const w = (world = keysWorld(on, { api: token => (token === 'tok-one' ? { status: 429, headers: LIMIT } : { status: 200, headers: reading(0.1, 0.1) }) }))
  mode(w, 'k1', true)
  w.store.set('keys/reading/k2', { at: w.now, sevenDay: { used: 90 } })
  w.store.set('keys/reading/k3', { at: w.now, sevenDay: { used: 20 } })
  const r = await send($)
  expect(r.status).toBe(200)
  expect(tokens(w)).toEqual(['tok-one', 'tok-three']) // k3 has the most left
  expect(outOf(w, 'k1')).toMatchObject({ reason: 'rate_limit', until: 2_000_600_000_000 })
  expect(sessionKey(w, 'sess-1')).toBe('k3')
  expect(w.toasts.some(t => t.includes('k1 is out until') && t.includes('→ k3'))).toBe(true)
  await send($)
  expect(tokens(w).at(-1)).toBe('tok-three') // the next request stays on k3
})

test('K6 a 429 that is a throttle goes back unchanged and marks nothing; a 401 is confirmed by a probe before an out', async ($, on) => {
  let isRefused = false
  const w = (world = keysWorld(on, {
    api: (token, isProbe) => {
      if (token === 'tok-one' && !isProbe) return isRefused ? { status: 401 } : { status: 429, headers: { 'anthropic-ratelimit-unified-status': 'allowed' } }
      return { status: 200, headers: reading(0.1, 0.1) }
    },
  }))
  mode(w, 'k1', true)
  expect((await send($)).status).toBe(429)
  expect(outOf(w, 'k1')).toBeUndefined()
  expect(tokens(w)).toEqual(['tok-one'])
  isRefused = true // K15: the request is refused, but the key's own probe answers 200: not an out, no switch
  expect((await send($)).status).toBe(401)
  expect(outOf(w, 'k1')).toBeUndefined()
  expect(sessionKey(w, 'sess-1')).toBe('k1')
})

test('K15 a 401 the probe confirms marks out: auth and auto moves on; a new token in the keys file clears it', async ($, on) => {
  const w = (world = keysWorld(on, { api: token => (token === 'tok-one' ? { status: 401 } : { status: 200, headers: reading(0.1, 0.1) }) }))
  mode(w, 'k1', true)
  w.store.set('keys/reading/k3', { at: w.now, sevenDay: { used: 99 } })
  const r = await send($)
  expect(r.status).toBe(200)
  expect(outOf(w, 'k1')).toMatchObject({ reason: 'auth' })
  expect(sessionKey(w, 'sess-1')).toBe('k2')
  w.keysText = JSON.stringify([{ ...KEYS[0], token: 'tok-one-new' }, KEYS[1], KEYS[2]])
  w.keysMtime += 1000 // the file changed
  mode(w, 'k1', false)
  w.api = () => ({ status: 200, headers: reading(0.1, 0.1) })
  await send($)
  expect(tokens(w).at(-1)).toBe('tok-one-new')
})

test('K7 no key left: refused before the send, with the soonest reset; never sent on the base login or a used-up key', async ($, on) => {
  const w = (world = keysWorld(on, { api: () => ({ status: 429, headers: LIMIT }) }))
  mode(w, null, true)
  await expect(send($)).rejects.toThrow(NO_KEY_LEFT)
  expect(w.sent.filter(x => x.isProbe).map(x => x.token)).toEqual(['tok-one', 'tok-two', 'tok-three']) // the first choice probes the unread keys: all out
  expect(tokens(w)).toEqual([]) // the request itself never went out
  expect(w.toasts.some(t => t.includes(NO_KEY_LEFT) && t.includes('the soonest reset is'))).toBe(true)
  for (const k of KEYS) expect(outOf(w, k.label)).toMatchObject({ reason: 'rate_limit' })
  mode(w, 'k2', true) // a picked key that is out, nothing else usable: refused too
  await expect(send($)).rejects.toThrow(NO_KEY_LEFT)
  expect(tokens(w)).toEqual([])
})

test('K7b auto with all keys full (6 each, 1.14.0) is refused, never sent on a key with 6 sessions', async ($, on) => {
  const w = (world = keysWorld(on))
  mode(w, null, true)
  for (const k of KEYS) w.store.set(`keys/reading/${k.label}`, { at: w.now, sevenDay: { used: 10 } })
  let pid = 300
  for (const k of KEYS) for (const n of [1, 2, 3, 4, 5, 6]) entry(w, `${k.label}-${n}`, k.label, (pid += 1))
  await expect(send($)).rejects.toThrow(NO_KEY_LEFT)
  expect(tokens(w)).toEqual([])
})

test('K8 a session fixed on a key (auto off) at its limit: marked and told, no switch', async ($, on) => {
  const w = (world = keysWorld(on, { api: () => ({ status: 429, headers: LIMIT }) }))
  mode(w, 'k2', false)
  expect((await send($)).status).toBe(429)
  expect(tokens(w)).toEqual(['tok-two'])
  expect(outOf(w, 'k2')).toMatchObject({ reason: 'rate_limit' })
  expect(w.toasts.some(t => t.includes('auto is off'))).toBe(true)
})

test('K14 parallel 429s: a request whose key is no longer the session\'s follows the session\'s key and chooses nothing', async ($, on) => {
  const w = (world = keysWorld(on, {
    api: token => {
      if (token !== 'tok-one') return { status: 200, headers: reading(0.1, 0.1) }
      w.store.set('keys/session/sess-1', { pid: 100, pidStart: '5000', key: 'k3', at: w.now }) // another request of this session switched meanwhile
      return { status: 429, headers: LIMIT }
    },
  }))
  mode(w, 'k1', true)
  const r = await send($)
  expect(r.status).toBe(200)
  expect(tokens(w)).toEqual(['tok-one', 'tok-three'])
  expect(w.sent.filter(s => s.isProbe)).toEqual([]) // no choice was made: no probes
})

// --- K2: sessions ---

test('K2 three live sessions fill a key; a dead or reused pid does not count; a 4th session takes the next key', async ($, on) => {
  const w = (world = keysWorld(on))
  mode(w, null, true)
  w.store.set('keys/reading/k1', { at: w.now, sevenDay: { used: 0 } })
  w.store.set('keys/reading/k2', { at: w.now, sevenDay: { used: 50 } })
  w.store.set('keys/reading/k3', { at: w.now, sevenDay: { used: 60 } })
  entry(w, 'a', 'k1', 201)
  entry(w, 'b', 'k1', 202)
  entry(w, 'c', 'k1', 203)
  entry(w, 'dead', 'k2', 204)
  w.procs.delete(204)
  entry(w, 'reused', 'k2', 205, '1')
  w.procs.set(205, '2') // the pid lives again, as another process
  await send($)
  expect(tokens(w)).toEqual(['tok-two'])
  expect(w.store.has('keys/session/dead')).toBe(false) // swept
  expect(w.store.has('keys/session/reused')).toBe(false)
})

// --- K9: a failing hook ---

test('K9 a failure before the send denies a keyed request; a normal session passes; a failure after an answer keeps the answer', async ($, on) => {
  const w = (world = keysWorld(on))
  mode(w, 'k1', false)
  w.failGet = key => (key.startsWith('keys/session/') ? 'store locked' : undefined)
  await expect(send($)).rejects.toThrow(switchFailed('store locked').slice(0, 30))
  expect(w.sent).toEqual([])
  mode(w, null, false)
  expect((await send($)).status).toBe(200) // normal: never refused
  mode(w, 'k1', false)
  w.failGet = key => (key.startsWith('keys/reading/') ? 'store locked' : undefined) // the bookkeeping after the answer fails
  expect((await send($)).status).toBe(200)
})

// --- K11: resume and /clear ---

test('K11 /clear: the mode moves to the new session id; a resumed id keeps its mode', async ($, on) => {
  const w = (world = keysWorld(on))
  mode(w, 'k2', true)
  await send($)
  expect(sessionKey(w, 'sess-1')).toBe('k2')
  await endKeysSession(modOf($, w), 'sess-1', 'clear') // what the session.end hook runs (register.tsx)
  expect(w.store.has('keys/session/sess-1')).toBe(false)
  expect(w.store.get('keys/mode/sess-1')).toEqual({ pick: 'k2', auto: true }) // kept for a resume
  w.sid = 'sess-2'
  await send($)
  expect(w.store.get('keys/mode/sess-2')).toEqual({ pick: 'k2', auto: true })
  expect(tokens(w).at(-1)).toBe('tok-two')
})

// --- K10, K12, K17: the list, the account line, the guard ---

test('K10 the list: normal, the keys with readings and counts, auto; a full key is dim; a press picks; no keys file says why', async ($, on) => {
  const w = (world = keysWorld(on))
  w.store.set('keys/reading/k1', { at: w.now, fiveHour: { used: 40 }, sevenDay: { used: 86 } })
  w.store.set('keys/reading/k2', { at: w.now, sevenDay: { used: 10 } })
  w.store.set('keys/reading/k3', { at: w.now, sevenDay: { used: 10 } })
  entry(w, 'a', 'k3', 201)
  entry(w, 'b', 'k3', 202)
  entry(w, 'c', 'k3', 203)
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  const labels = (await ui.findAll({ type: 'Button' })).filter(b => String(b.key).startsWith('keys-')).map(b => `${b.props.label}${b.props.dimColor === true ? ' [dim]' : ''}`)
  expect(labels).toEqual([
    'keys: personal ~/.config/claude-tokens (shared: no /home/claude-keys/keys.json)', // 1.14.0: the folder row first
    '  normal login', // 1.12.0: three keys, so auto is on by default
    '  k1 · one@example.com · 5h 60% left · resets in — · week 14% left · resets — · 0/3', // 1.11.1: the limits line's text
    '  k2 · two@example.com · week 90% left · resets — · 0/3',
    `  k3 · three@example.com · week 90% left · resets — · 3/3 (${FULL}) [dim]`,
    '● auto: on',
  ])
  await ui.press({ key: 'keys-k2' })
  await spin()
  expect(w.store.get('keys/mode/sess-1')).toEqual({ pick: 'k2', auto: true }) // the pick, with the default auto on
  await ui.press({ key: 'keys-auto' })
  await spin()
  expect(w.store.get('keys/mode/sess-1')).toEqual({ pick: 'k2', auto: false }) // auto off keeps the key in use
  w.keysText = undefined
  await ui.press({ key: 'login' })
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: NO_FILE })).toBeDefined()
  await ui.unmount()
})

test('K10b opening the list probes stale keys once; a fresh one is not probed', async ($, on) => {
  const w = (world = keysWorld(on))
  w.store.set('keys/reading/k1', { at: w.now, sevenDay: { used: 10 } }) // fresh
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  expect(w.sent.filter(s => s.isProbe).map(s => s.token)).toEqual(['tok-two', 'tok-three'])
  expect(used(w, 'k2')).toBe(20)
  await ui.unmount()
})

test('K12 the account line of a key session: the label and account in place of the email, and the key reading under it', async ($, on) => {
  const w = (world = keysWorld(on, { api: () => ({ status: 200, headers: reading(0.3, 0.6) }) }))
  mode(w, 'k1', false)
  const m = modOf($, w)
  await keysFetch(m, { url: MODEL_URL, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init))
  const view = (await m.state.get({ plugin: 'agent-models', key: 'keys' } as const)).value
  expect(view?.current).toEqual({
    label: 'k1',
    account: 'one@example.com',
    text: '5h 30% · week 60%',
    age: 'now',
    reading: { fiveHour: { left: 70, resetsAt: 2_000_000_000_000 }, week: { left: 40, resetsAt: 2_000_600_000_000 } }, // 1.11.1: drawn in the limits line's colors
  })
  expect(keyAccountText({ isOpen: false, rows: [], mode: { pick: null, auto: false }, current: view?.current })).toBeUndefined() // normal: the email
  const seeded = { isOpen: false, rows: [], mode: { pick: 'k1', auto: false }, current: view?.current }
  expect(keyAccountText(seeded)).toBe('k1 · one@example.com')
  expect(keyReadingLine(seeded)).toBe('5h 30% · week 60% (now)')
  let isSeeded = true
  on('state.get', { plugin: 'agent-models', key: 'keys' }, async (_, e, next) => {
    const answer = await next(e)
    return isSeeded ? { value: { value: seeded, version: answer.value?.version ?? 0 } } : answer
  })
  on('state.set', { plugin: 'agent-models', key: 'keys' }, (_, e, next) => {
    isSeeded = false
    return next(e)
  })
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Text', text: 'k1 · one@example.com' })).toBeDefined()
  const colorOf = async (t: string) => (await ui.findAll({ type: 'Text' })).find(x => x.text === t && x.props.color !== undefined)?.props.color
  expect(await colorOf('70%')).toBe('#22c55e') // 1.11.1: the limits line's parts and colors
  expect(await colorOf('40%')).toBe('#f97316')
  await ui.unmount()
})

test('K17 the tool guard refuses tools that name the keys folder, search for a token or grep a folder above it; others pass', () => {
  expect(isGuardedCall('Read', { file_path: '/home/u/.config/claude-tokens/keys.json' })).toBe(true)
  expect(isGuardedCall('Bash', { command: 'cat ~/.config/claude-tokens/key' })).toBe(true)
  expect(isGuardedCall('Bash', { command: 'cat ~/.config/claude-tok*/k*' })).toBe(true)
  expect(isGuardedCall('Grep', { pattern: 'sk-ant-oat', path: '/tmp' })).toBe(true)
  for (const path of ['~', '~/', '~/.config', '/home/u', '/home/u/.config/', '/', '/root']) expect(isGuardedCall('Grep', { pattern: 'x', path }), path).toBe(true)
  expect(isGuardedCall('Glob', { pattern: '**/*.json', path: '~/.config' })).toBe(true)
  expect(isGuardedCall('MultiEdit', { file_path: '~/.config/claude-tokens/keys.json' })).toBe(true)
  expect(isGuardedCall('Grep', { pattern: 'x', path: '/home/u/git/repo' })).toBe(false)
  expect(isGuardedCall('Read', { file_path: '/home/u/./.config/claude-tokens/key' })).toBe(true)
  expect(isGuardedCall('Bash', { command: 'cat ~/.config/claude*/keys.json' })).toBe(true)
  // editing this mod's own sources, whose text names the folder, is allowed
  expect(isGuardedCall('Edit', { file_path: '/home/u/git/mods/hooks/keys-rules.ts', old_string: "'.config/claude-tokens'", new_string: 'x' })).toBe(false)
  expect(isGuardedCall('Write', { file_path: '/home/u/git/mods/README.md', content: 'keys in ~/.config/claude-tokens/keys.json' })).toBe(false)
  expect(isGuardedCall('Bash', { command: 'ls ~/.config' })).toBe(false)
  expect(isGuardedCall('WebFetch', { url: 'claude-tokens' })).toBe(false)
  expect(GUARD).toContain('claude-tokens')
})

// --- the code review's cases (1.11.0) ---

test('K19 a resumed or crashed session takes its key again through the count: a fixed key that is full now is refused', async ($, on) => {
  const w = (world = keysWorld(on))
  mode(w, 'k1', false)
  entry(w, 'sess-1', 'k1', 999, '1') // the entry of the process before the resume
  w.procs.delete(999)
  entry(w, 'a', 'k1', 201)
  entry(w, 'b', 'k1', 202)
  entry(w, 'c', 'k1', 203)
  await expect(send($)).rejects.toThrow(pickFull('k1'))
  expect(tokens(w)).toEqual([])
  w.procs.delete(203) // one leaves: the session takes the key with its own pid
  expect((await send($)).status).toBe(200)
  expect(w.store.get('keys/session/sess-1')).toMatchObject({ key: 'k1', pid: 100, pidStart: '5000' })
})

test('K20 a picked key no longer in the keys file is refused, not sent on the base login', async ($, on) => {
  const w = (world = keysWorld(on))
  mode(w, 'gone', false)
  await expect(send($)).rejects.toThrow(pickGone('gone'))
  expect(w.sent).toEqual([])
})

test('K21 auto off keeps the key in use now, not an older pick', async ($, on) => {
  const w = (world = keysWorld(on))
  mode(w, 'k1', true)
  entry(w, 'sess-1', 'k3', 100, '5000') // auto moved from k1 to k3
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  await ui.press({ key: 'keys-auto' })
  await spin()
  expect(w.store.get('keys/mode/sess-1')).toEqual({ pick: 'k3', auto: false })
  await ui.unmount()
})

test('K22 a 200 of a request that began before the out does not clear it; a later one does', async ($, on) => {
  const w = (world = keysWorld(on))
  mode(w, 'k1', false)
  w.store.set('keys/reading/k1', { at: w.now, out: { reason: 'rate_limit', until: w.now + 60_000, tokenHash: tokenHash('tok-one'), since: w.now + 5 } })
  await send($) // began at now, before since
  expect(outOf(w, 'k1')).toMatchObject({ reason: 'rate_limit' })
  w.now += 10
  await send($)
  expect(outOf(w, 'k1')).toBeUndefined()
})

test('K23 a refused pick keeps the session on its old key', async ($, on) => {
  const w = (world = keysWorld(on))
  entry(w, 'sess-1', 'k2', 100, '5000')
  entry(w, 'a', 'k1', 201)
  entry(w, 'b', 'k1', 202)
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw() // k1 is drawn with 2 sessions: its row is pressable
  entry(w, 'c', 'k1', 203) // a third session takes k1 before the press lands
  await ui.press({ key: 'keys-k1' })
  await spin()
  expect(w.store.get('keys/mode/sess-1')).toBeUndefined() // the pick was refused under the count
  expect(sessionKey(w, 'sess-1')).toBe('k2')
  await ui.unmount()
  expect(procStart('1 (x) S 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 42 20')).toBe('42')
})

test('K24 a /proc read error other than ENOENT keeps a session counted (and its entry)', async ($, on) => {
  const w = (world = keysWorld(on))
  mode(w, null, true)
  w.store.set('keys/reading/k1', { at: w.now, sevenDay: { used: 0 } })
  w.store.set('keys/reading/k2', { at: w.now, sevenDay: { used: 50 } })
  w.store.set('keys/reading/k3', { at: w.now, sevenDay: { used: 60 } })
  entry(w, 'a', 'k1', 201)
  entry(w, 'b', 'k1', 202)
  entry(w, 'c', 'k1', 203, 'EACCES')
  await send($)
  expect(tokens(w)).toEqual(['tok-two']) // k1 counts 3: the unreadable one is not swept
  expect(w.store.has('keys/session/c')).toBe(true)
})
