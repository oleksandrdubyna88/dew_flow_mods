// A session's model requests go out with its long-lived key; in `auto` a key at its limit is marked out and the same request goes again
// with the next key.
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { endKeysSession, isGuardedCall, keysFetch, NO_KEY_LEFT, pickFull, pickGone, switchFailed } from '../../hooks/keys'
import { capOf, chooseKey, isModelRequest, tokenHash, withKey } from '../../hooks/keys-rules'
import { apiAnswer, engineRequest, entry, KEYS, keysWorld, LIMIT, mode, MODEL_URL, modOf, outOf, reading, sessionKey, spin, used } from '../keys-fixtures'
import type { KeysWorld } from '../keys-fixtures'

const BAND = {
  plugin: 'agent-models',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 120, scroll: { offset: 0, bodyRows: 39 }, view: {} },
} as const

/** The hook body as the engine's `http.fetch` chain runs it: `next` is the API. A refusal (`{ deny }`) throws, as the caller reads it. */
const send = async ($: Engine, w: KeysWorld, url = MODEL_URL) => {
  const r = (await keysFetch(modOf($, w), { url, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string>; body?: unknown } }).init))) as { value?: { status: number }; deny?: string }
  await spin()
  if (r.deny !== undefined) throw new Error(r.deny)
  return r.value as { status: number }
}
const tokens = (w: KeysWorld) => w.sent.filter(s => !s.isProbe).map(s => s.token)

// --- the choice ---

const NOW = 1000
const read = (fiveHour: number, week = fiveHour, resetsAt = 2000) => ({ at: NOW, fiveHour: { used: fiveHour, resetsAt }, sevenDay: { used: week, resetsAt } })
const outWith = (token: string, until: number) => ({ at: NOW, out: { reason: 'rate_limit' as const, until, tokenHash: tokenHash(token) } })
const only = (label: string) => new Set(KEYS.map(k => k.label).filter(l => l !== label))
type Choice = Partial<Parameters<typeof chooseKey>[0]>
const choices: { name: string; state: Choice; key: string | undefined; cap?: number }[] = [
  { name: 'a key with no reading goes first', state: { readings: { k1: read(10), k3: read(0) } }, key: 'k2' },
  { name: 'then the most left, by the fuller window', state: { readings: { k1: read(10, 90), k2: read(50, 20), k3: read(30) } }, key: 'k3' },
  { name: 'a window whose reset passed is empty', state: { readings: { k1: read(99, 99, 500), k2: read(50, 20), k3: read(30) } }, key: 'k1' },
  { name: 'a tie goes to the key with fewer sessions', state: { readings: { k1: read(10), k2: read(50), k3: read(10) }, counts: { k1: 2, k3: 1 } }, key: 'k3' },
  { name: 'a full tie goes by the file order', state: { readings: { k1: read(10), k2: read(50), k3: read(10) }, counts: { k1: 1, k3: 1 } }, key: 'k1' },
  { name: 'an out key is not chosen, nor an excluded one', state: { readings: { k1: outWith('tok-one', 5000) }, exclude: only('k1') }, key: undefined },
  { name: 'an out of an older token does not count', state: { readings: { k1: outWith('an-old-token', 5000) }, exclude: only('k1') }, key: 'k1' },
  { name: 'an out ends at its time', state: { readings: { k1: outWith('tok-one', 900) }, exclude: only('k1') }, key: 'k1' },
  { name: 'three sessions fill a key while another has room', state: { counts: { k1: 3, k2: 3, k3: 2 } }, key: 'k3', cap: 3 },
  { name: 'up to six when none has room', state: { counts: { k1: 5, k2: 3, k3: 4 } }, key: 'k2', cap: 6 },
  { name: 'never a seventh', state: { counts: { k1: 6, k2: 6, k3: 6 } }, key: undefined },
  { name: 'a key under 5% left does not keep the others at three', state: { readings: { k1: read(99), k2: read(50), k3: read(50) }, counts: { k2: 3, k3: 3 } }, key: 'k2', cap: 6 },
  { name: 'a key under 5% left is taken when the others are full', state: { readings: { k1: read(97), k2: read(10), k3: read(10) }, counts: { k2: 6, k3: 6 } }, key: 'k1', cap: 3 },
]
for (const c of choices) {
  test(`the automatic choice: ${c.name}`, () => {
    const state = { keys: KEYS, readings: {}, counts: {}, now: NOW, exclude: new Set<string>(), ...c.state }
    expect(chooseKey(state)).toBe(c.key)
    if (c.cap !== undefined) expect(capOf(state)).toBe(c.cap)
  })
}

test('three live sessions fill a key; a dead or reused pid does not count; a 4th session takes the next key', async ($, on) => {
  const w = keysWorld(on)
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
  await send($, w)
  expect(tokens(w)).toEqual(['tok-two'])
  expect(w.store.has('keys/session/dead')).toBe(false) // swept
  expect(w.store.has('keys/session/reused')).toBe(false)
})

// --- what goes out ---

test('only https://api.anthropic.com/v1/messages gets a key; the header swap keeps the betas and adds the oauth one', () => {
  expect(isModelRequest('https://api.anthropic.com/v1/messages?beta=true')).toBe(true)
  expect(isModelRequest('https://api.anthropic.com/v1/messages/count_tokens')).toBe(false)
  expect(isModelRequest('https://proxy.example.com/v1/messages')).toBe(false)
  expect(isModelRequest('http://api.anthropic.com/v1/messages')).toBe(false)
  const h = withKey({ Authorization: '[redacted]', 'X-Api-Key': 'k', 'anthropic-beta': 'a,b' }, 'tok')
  expect(h).toEqual({ 'anthropic-beta': 'a,b,oauth-2025-04-20', authorization: 'Bearer tok' })
})

test('a session on a key: the key goes out, the reading is written from the answer, no token is stored or shown', async ($, on) => {
  const w = keysWorld(on, { api: () => ({ status: 200, headers: reading(0.25, 0.5) }) })
  mode(w, 'k2', false)
  const r = await send($, w)
  expect(r.status).toBe(200)
  expect(tokens(w)).toEqual(['tok-two'])
  expect(used(w, 'k2')).toBe(50)
  expect(sessionKey(w, 'sess-1')).toBe('k2')
  const everything = JSON.stringify([...w.store.entries()]) + JSON.stringify(w.toasts)
  for (const k of KEYS) expect(everything.includes(k.token)).toBe(false)
  expect((await send($, w, 'https://api.anthropic.com/v1/messages/count_tokens')).status).toBe(200)
  expect(w.sent.at(-1)?.token).toBe('[redacted]') // another path keeps the base login
})

test('a session on the normal login sends untouched and writes nothing, also with a broken keys file', async ($, on) => {
  const w = keysWorld(on, { keysText: '{not json' })
  expect((await send($, w)).status).toBe(200)
  expect(w.sent).toEqual([{ token: '[redacted]', isProbe: false }])
  expect([...w.store.keys()]).toEqual([])
})

test('a failure before the send denies a keyed request; a normal session passes; a failure after an answer keeps the answer', async ($, on) => {
  const w = keysWorld(on)
  mode(w, 'k1', false)
  w.failGet = key => (key.startsWith('keys/session/') ? 'store locked' : undefined)
  await expect(send($, w)).rejects.toThrow(switchFailed('store locked').slice(0, 30))
  expect(w.sent).toEqual([])
  mode(w, null, false)
  expect((await send($, w)).status).toBe(200) // normal: never refused
  mode(w, 'k1', false)
  w.failGet = key => (key.startsWith('keys/reading/') ? 'store locked' : undefined) // the bookkeeping after the answer fails
  expect((await send($, w)).status).toBe(200)
})

const allOut = (w: KeysWorld): void => {
  for (const k of KEYS) w.store.set(`keys/reading/${k.label}`, { at: w.now, out: { reason: 'rate_limit', until: w.now + 60_000, tokenHash: tokenHash(k.token) } })
}
const refusals: { name: string; given: (w: KeysWorld) => void; reason: string }[] = [
  {
    name: 'auto with every key out',
    given: w => {
      allOut(w)
      mode(w, null, true)
    },
    reason: NO_KEY_LEFT,
  },
  {
    name: 'a picked key that is out, with no other left',
    given: w => {
      allOut(w)
      mode(w, 'k2', true)
    },
    reason: NO_KEY_LEFT,
  },
  { name: 'a picked key that left the keys file', given: w => mode(w, 'gone', false), reason: pickGone('gone') },
  {
    name: 'a fixed key that is full',
    given: w => {
      mode(w, 'k1', false)
      for (const n of [1, 2, 3]) entry(w, `other-${n}`, 'k1', 200 + n)
    },
    reason: pickFull('k1'),
  },
]
for (const c of refusals) {
  test(`refused, and nothing is sent on another login: ${c.name}`, async ($, on) => {
    const w = keysWorld(on)
    c.given(w)
    await expect(send($, w)).rejects.toThrow(c.reason)
    expect(tokens(w)).toEqual([])
  })
}

test('with every key out and no choice saved, the default auto goes out on the normal login', async ($, on) => {
  const w = keysWorld(on)
  allOut(w)
  expect((await send($, w)).status).toBe(200)
  expect(tokens(w)).toEqual(['[redacted]'])
})

// --- a key's limit ---

const keyRefusals = [
  { name: 'the limit', answer: { status: 429, headers: LIMIT }, out: { reason: 'rate_limit', until: 2_000_600_000_000 } },
  { name: 'a 401 that its probe confirms', answer: { status: 401 }, out: { reason: 'auth' } },
]
for (const c of keyRefusals) {
  test(`auto on a key refused with ${c.name}: the key is out, the same request goes again with the next key, and the session stays there`, async ($, on) => {
    const w = keysWorld(on, { api: token => (token === 'tok-one' ? c.answer : { status: 200, headers: reading(0.1, 0.1) }) })
    mode(w, 'k1', true)
    w.store.set('keys/reading/k2', { at: w.now, sevenDay: { used: 90 } })
    w.store.set('keys/reading/k3', { at: w.now, sevenDay: { used: 20 } })
    const r = await send($, w)
    expect(r.status).toBe(200)
    expect(tokens(w)).toEqual(['tok-one', 'tok-three']) // k3 has the most left
    expect(outOf(w, 'k1')).toMatchObject(c.out)
    expect(sessionKey(w, 'sess-1')).toBe('k3')
    await send($, w)
    expect(tokens(w).at(-1)).toBe('tok-three')
  })
}

test('a 429 that is a throttle goes back unchanged and marks nothing; a 401 is confirmed by a probe before an out', async ($, on) => {
  let isRefused = false
  const w = keysWorld(on, {
    api: (token, isProbe) => {
      if (token === 'tok-one' && !isProbe) return isRefused ? { status: 401 } : { status: 429, headers: { 'anthropic-ratelimit-unified-status': 'allowed' } }
      return { status: 200, headers: reading(0.1, 0.1) }
    },
  })
  mode(w, 'k1', true)
  expect((await send($, w)).status).toBe(429)
  expect(outOf(w, 'k1')).toBeUndefined()
  expect(tokens(w)).toEqual(['tok-one'])
  isRefused = true // the request is refused, but the key's own probe answers 200: not an out, no switch
  expect((await send($, w)).status).toBe(401)
  expect(outOf(w, 'k1')).toBeUndefined()
  expect(sessionKey(w, 'sess-1')).toBe('k1')
})

test('a session fixed on a key (auto off) at its limit: the key is marked, no switch', async ($, on) => {
  const w = keysWorld(on, { api: () => ({ status: 429, headers: LIMIT }) })
  mode(w, 'k2', false)
  expect((await send($, w)).status).toBe(429)
  expect(tokens(w)).toEqual(['tok-two'])
  expect(outOf(w, 'k2')).toMatchObject({ reason: 'rate_limit' })
})

// --- the choice of the person ---

const saved = [
  { name: 'a key with auto', choice: { pick: 'k2', auto: true }, token: 'tok-two' },
  { name: 'the normal login', choice: { pick: null, auto: false }, token: '[redacted]' }, // it does not fall into the default auto
]
for (const c of saved) {
  test(`/clear carries the saved choice to the new session and keeps it for a resume of the old one: ${c.name}`, async ($, on) => {
    const w = keysWorld(on)
    mode(w, c.choice.pick, c.choice.auto)
    await send($, w)
    await endKeysSession(modOf($, w), 'sess-1', 'clear') // what the session.end hook runs
    expect(w.store.has('keys/session/sess-1')).toBe(false)
    expect(w.store.get('keys/mode/sess-1')).toEqual(c.choice)
    w.sid = 'sess-2'
    await send($, w)
    expect(w.store.get('keys/mode/sess-2')).toEqual(c.choice)
    expect(tokens(w)).toEqual([c.token, c.token])
  })
}

test('the login list: a press picks the key; auto off keeps the key in use now', async ($, on) => {
  const w = keysWorld(on)
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  await ui.press({ key: 'keys-k2' })
  await spin()
  expect(w.store.get('keys/mode/sess-1')).toEqual({ pick: 'k2', auto: true }) // the default auto stays on
  entry(w, 'sess-1', 'k3', 100, '5000') // auto moved the session from k2 to k3
  await ui.press({ key: 'keys-auto' })
  await spin()
  expect(w.store.get('keys/mode/sess-1')).toEqual({ pick: 'k3', auto: false })
  await ui.unmount()
})

// --- the tool guard ---

const guarded: { tool: string; input: Record<string, string>; isRefused: boolean }[] = [
  // the personal folder
  { tool: 'Read', input: { file_path: '/home/u/.config/claude-tokens/keys.json' }, isRefused: true },
  { tool: 'Read', input: { file_path: '/home/u/./.config/claude-tokens/key' }, isRefused: true },
  { tool: 'MultiEdit', input: { file_path: '~/.config/claude-tokens/keys.json' }, isRefused: true },
  { tool: 'Bash', input: { command: 'cat ~/.config/claude-tokens/key' }, isRefused: true },
  { tool: 'Bash', input: { command: 'cat ~/.config/claude-tok*/k*' }, isRefused: true },
  { tool: 'Bash', input: { command: 'cat ~/.config/claude*/keys.json' }, isRefused: true },
  // a search for a token, or one that would walk into the folder
  { tool: 'Grep', input: { pattern: 'sk-ant-oat', path: '/tmp' }, isRefused: true },
  ...['~', '~/', '~/.config', '/home/u', '/home/u/.config/', '/', '/root'].map(path => ({ tool: 'Grep', input: { pattern: 'x', path }, isRefused: true })),
  { tool: 'Glob', input: { pattern: '**/*.json', path: '~/.config' }, isRefused: true },
  // the shared folder, however the path is written
  { tool: 'Read', input: { file_path: '/home/claude-keys' }, isRefused: true },
  { tool: 'Read', input: { file_path: '/home//claude-keys/keys.json' }, isRefused: true },
  { tool: 'Read', input: { file_path: '/home/jinx/../claude-keys/state/reading.k1.json' }, isRefused: true },
  { tool: 'Grep', input: { pattern: 'x', path: '/home/claude-keys' }, isRefused: true },
  { tool: 'Bash', input: { command: 'cat /home/claude-keys/keys.json' }, isRefused: true },
  { tool: 'Bash', input: { command: 'cd /home && cat claude-keys/keys.json' }, isRefused: true },
  { tool: 'Bash', input: { command: 'cat /home//claude-keys/keys.json' }, isRefused: true },
  { tool: 'Bash', input: { command: 'cat /home/jinx/../claude-keys/keys.json' }, isRefused: true },
  { tool: 'Bash', input: { command: 'cat /home/claude-key?/keys.json' }, isRefused: true },
  { tool: 'Bash', input: { command: 'ls /home/claude-ke*' }, isRefused: true },
  { tool: 'Bash', input: { command: 'ls claude-k*' }, isRefused: true },
  // other work, also on this mod's own sources, whose text names the folder
  { tool: 'Grep', input: { pattern: 'x', path: '/home/u/git/repo' }, isRefused: false },
  { tool: 'Edit', input: { file_path: '/home/u/git/mods/hooks/keys-rules.ts', old_string: "'.config/claude-tokens'", new_string: 'x' }, isRefused: false },
  { tool: 'Write', input: { file_path: '/home/u/git/mods/README.md', content: 'keys in ~/.config/claude-tokens/keys.json' }, isRefused: false },
  { tool: 'Bash', input: { command: 'ls ~/.config' }, isRefused: false },
  { tool: 'WebFetch', input: { url: 'claude-tokens' }, isRefused: false },
  { tool: 'Read', input: { file_path: '/repo/plugins/agent-models/bin/claude-keys-sync.sh' }, isRefused: false },
  { tool: 'Bash', input: { command: 'bash bin/claude-keys-sync.sh' }, isRefused: false },
  { tool: 'Bash', input: { command: 'node --test tools/claude-keys-sync.test.mjs' }, isRefused: false },
]
test('the tool guard refuses a call that reaches a keys folder or searches for a token, and lets other calls through', () => {
  for (const c of guarded) expect(isGuardedCall(c.tool, c.input), `${c.tool} ${JSON.stringify(c.input)}`).toBe(c.isRefused)
})

test('the guard stands before the tool: a refused call never runs, another call does', async ($, on) => {
  keysWorld(on)
  const ran: string[] = []
  on('tool.call', (_, e) => {
    ran.push(String((e as { file_path?: unknown }).file_path))
    return { result: {} } as never
  })
  const refused = await $.tool.call({ tool: 'Read', file_path: '/home/claude-keys/keys.json' })
  expect(refused.deny).toBeDefined()
  await $.tool.call({ tool: 'Read', file_path: '/home/u/notes.txt' })
  expect(ran).toEqual(['/home/u/notes.txt'])
})
