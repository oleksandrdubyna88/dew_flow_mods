// MO1-MO8, MO6b (1.17.0, research/PLAN_agent_models_1_17_0.md): relogin over the cap, the per-key `manual only` flag that no automatic choice
// passes, and the row colours (out grey, full grey-blue). Two worlds: relogin-fixtures (the starter, two keys k1 and k4, the restart)
// and keys-fixtures (three keys, the http.fetch hook, the band the list is drawn in).
import { expect, test } from 'claude-code/testing'

import { hasKeyWithRoom, keyLoginTarget, keysFetch, keysTick, moveTarget, takeKey } from '../hooks/keys'
import { refreshKeys, toggleManual } from '../hooks/keys-list'
import { autoKeys, capOf, MAX_PER_KEY, ROOM_PER_KEY, tokenHash } from '../hooks/keys-rules'
import { folderOf, getManual, LEASE_MS, liveCounts } from '../hooks/keys-store'
import { FULL_COLOR } from '../hooks/prompts'
import { pressRelogin, reloginReason } from '../hooks/relogin'
import { currentRestart } from '../hooks/restart'
import type { KeyRowView } from '../types'
import { apiAnswer, engineRequest, entry, keysWorld, KEYS, LIMIT, mode, MODEL_URL, modOf as fakeOf, spin } from './keys-fixtures'
import type { KeysWorld } from './keys-fixtures'
import { fresh, KEYS_FILE, markerOf, reading, RUN, SHARED_DIR, SID, sessionEntry, STARTER_START, useShared, worldOf } from './relogin-fixtures'
import type { World } from './relogin-fixtures'

const KEYS_REF = { plugin: 'agent-models', key: 'keys' } as const
const BAND = {
  plugin: 'agent-models',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 160, scroll: { offset: 0, bodyRows: 39 }, view: {} },
} as const

type Mod = Awaited<ReturnType<typeof fresh>>
const rowsOf = async ($: Mod): Promise<KeyRowView[]> => ((await $.state.get(KEYS_REF)) as { value?: { rows?: KeyRowView[] } }).value?.rows ?? []
/** Three other live sessions on `label` (their pids are alive in the relogin world). */
const fill = (w: World, label: string, n = 3, base = 900): void => {
  for (let i = 1; i <= n; i += 1) {
    const pid = base + i
    w.files.set(`/proc/${pid}/stat`, `${pid} (x) S 1 ${'1 '.repeat(17)}s${i} 1 1`)
    w.store.set(`keys/session/other-${label}-${i}`, { pid, pidStart: `s${i}`, key: label, at: w.now })
  }
}
const outReading = (w: World, label: string, token: string): void =>
  void w.store.set(`keys/reading/${label}`, { at: w.now, out: { reason: 'rate_limit', until: w.now + 3_600_000, tokenHash: tokenHash(token) } })
const flag = (w: World, label: string): void => void w.store.set(`keys/manual/${label}`, true)

// --- relogin over the cap ---

test('MO1 relogin on a full key (3/3 with room on another): the button is not dim; the press takes the place (4/3) and the marker names the key', async () => {
  const w = worldOf()
  fill(w, 'k1') // k1 holds 3; k4 has room, so the cap is 3
  reading(w, 'k4', 10)
  const $ = await fresh(w)
  await refreshKeys($)
  const k1 = (await rowsOf($)).find(r => r.label === 'k1')
  expect(k1).toMatchObject({ count: 3, cap: 3 })
  const run = (await currentRestart($)).run
  expect(reloginReason(run, 'k1', k1)).toBeUndefined() // the full row is no reason to dim relogin
  await pressRelogin($, 'k1')
  expect(w.commands).toEqual(['exit'])
  expect(markerOf(w)).toMatchObject({ login: 'k1' })
  expect(w.atExit[0]).toMatchObject({ key: 'k1' })
  expect(sessionEntry(w)).toMatchObject({ key: 'k1' })
  expect(await liveCounts($, { kind: 'personal', dir: '/home/u/.config/claude-tokens' }, 'another')).toEqual({ k1: 4 }) // over the cap, shown as it is
})

test('MO2 relogin on an out key stays dim with its reason and the starter is not asked', async () => {
  const w = worldOf()
  outReading(w, 'k1', 'tok-one')
  const $ = await fresh(w)
  await refreshKeys($)
  const k1 = (await rowsOf($)).find(r => r.label === 'k1')
  const reason = reloginReason((await currentRestart($)).run, 'k1', k1)
  expect(reason).toMatch(/^out until /)
  await pressRelogin($, 'k1')
  expect(w.commands).toEqual([])
  expect(w.toasts.some(t => t.startsWith('relogin: out until '))).toBe(true)
  expect(sessionEntry(w)).toBeUndefined()
})

test('MO3 takeKey without force still refuses a full key (cap 3 and cap 6); with force it keeps the place', async () => {
  const k3 = worldOf()
  fill(k3, 'k1')
  reading(k3, 'k4', 10)
  const $3 = await fresh(k3)
  const keys = [{ label: 'k1', account: '', token: 'tok-one' }, { label: 'k4', account: '', token: 'tok-four' }]
  expect(await takeKey($3, SID, 'k1', keys)).toEqual({ cap: ROOM_PER_KEY })
  expect(sessionEntry(k3)).toBeUndefined()

  const k6 = worldOf()
  fill(k6, 'k1', 6)
  fill(k6, 'k4', 3) // no key has room: the cap is 6
  const $6 = await fresh(k6)
  expect(await takeKey($6, SID, 'k1', keys)).toEqual({ cap: MAX_PER_KEY })
  expect(sessionEntry(k6)).toBeUndefined()

  expect(await takeKey($6, SID, 'k1', keys, MAX_PER_KEY, true)).toBe(true) // force: the entry stays whatever the count
  expect(sessionEntry(k6)).toMatchObject({ key: 'k1' })
})

// --- the manual only flag ---

test('MO4 the toggle writes and clears the flag: the personal store, the shared file, and a bad label cannot be flagged', async () => {
  const p = worldOf()
  const $p = await fresh(p)
  await toggleManual($p, 'k1')
  expect(p.store.get('keys/manual/k1')).toBe(true)
  await refreshKeys($p)
  expect((await rowsOf($p)).find(r => r.label === 'k1')?.isManual).toBe(true)
  expect((await rowsOf($p)).find(r => r.label === 'k4')?.isManual).toBeFalsy()
  await toggleManual($p, 'k1')
  expect(p.store.has('keys/manual/k1')).toBe(false)

  const s = worldOf()
  useShared(s)
  s.files.set(`${SHARED_DIR}/keys.json`, JSON.stringify([...KEYS_TWO, { label: 'my key', account: '', token: 'tok-bad' }]))
  const $s = await fresh(s)
  const file = `${SHARED_DIR}/state/manual.k1.json`
  await toggleManual($s, 'k1')
  expect(JSON.parse(s.files.get(file) ?? 'null')).toEqual({ manual: true })
  expect([...s.store.keys()].filter(k => k.startsWith('keys/manual'))).toEqual([]) // the shared folder keeps it in a file
  await toggleManual($s, 'k1')
  expect(s.files.has(file)).toBe(false)
  await toggleManual($s, 'my key')
  expect([...s.files.keys()].filter(k => k.includes('manual.'))).toEqual([])
  await refreshKeys($s)
  expect((await rowsOf($s)).find(r => r.label === 'my key')).toMatchObject({ isDim: true })
})
const KEYS_TWO = [{ label: 'k1', account: 'a@x', token: 'tok-one' }, { label: 'k4', account: 'b@x', token: 'tok-four' }]

// keys-fixtures world: three keys. k1 and k2 hold 3 sessions each; k3 is empty and flagged.
let world: KeysWorld
const tokens = (w: KeysWorld) => w.sent.filter(s => !s.isProbe).map(s => s.token)
const send = async ($: Parameters<typeof fakeOf>[0]) => {
  const w = world
  const r = (await keysFetch(fakeOf($, w), { url: MODEL_URL, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init))) as { value?: { status: number }; deny?: string }
  await spin()
  return r
}
const fresh3 = (w: KeysWorld): void => {
  for (const k of ['k1', 'k2', 'k3']) w.store.set(`keys/reading/${k}`, { at: w.now, fiveHour: { used: 10 }, sevenDay: { used: 10 } })
}

test('MO5 auto mode with the only key with room flagged: the request takes an unflagged key (the tier is 6), never the flagged one', async ($, on) => {
  const w = (world = keysWorld(on))
  fresh3(w)
  for (const [i, k] of ['k1', 'k1', 'k1', 'k2', 'k2', 'k2'].entries()) entry(w, `o${i}`, k, 300 + i)
  w.store.set('keys/manual/k3', true)
  mode(w, null, true)
  const r = await send($)
  expect(r.deny).toBeUndefined()
  expect(tokens(w)).toHaveLength(1)
  expect(['tok-one', 'tok-two']).toContain(tokens(w)[0]) // never tok-three
})

// --- the automatic paths of a key login ---

test('MO6 moveTarget (limit move, 5% move, relogin all) and hasKeyWithRoom skip a flagged key', async () => {
  const w = worldOf()
  reading(w, 'k1', 10) // k1 has room and plenty left
  outReading(w, 'k4', 'tok-four')
  const $ = await fresh(w)
  expect(await hasKeyWithRoom($)).toBe(true) // the control: k1 is taken as usual while unflagged
  expect(await moveTarget($, '', false)).toMatchObject({ label: 'k1' })
  w.store.delete(`keys/session/${SID}`)
  flag(w, 'k1')
  expect(await moveTarget($, '', false)).toHaveProperty('none') // the limit move
  expect(await moveTarget($, '', true)).toHaveProperty('none') // the 5% move
  expect(await moveTarget($, '', true, ROOM_PER_KEY)).toHaveProperty('none') // relogin all
  expect(sessionEntry(w)).toBeUndefined() // no place was taken on the flagged key
  expect(await hasKeyWithRoom($)).toBe(false) // the low-limit notice does not point to it
})

test('MO6b with the only free key flagged: keyLoginTarget and the limit retry find no target and never take it; the cap tier is 6', async ($, on) => {
  const w = worldOf()
  reading(w, 'k1', 10)
  outReading(w, 'k4', 'tok-four')
  flag(w, 'k1')
  w.store.set(`keys/mode/${SID}`, { pick: null, auto: true })
  const $l = await fresh(w)
  expect(await keyLoginTarget($l)).toBeUndefined()
  expect(sessionEntry(w)).toBeUndefined()

  const k = (world = keysWorld(on, { api: token => (token === 'tok-one' ? { status: 429, headers: LIMIT } : { status: 200 }) }))
  fresh3(k)
  k.store.set('keys/reading/k3', { at: k.now, out: { reason: 'rate_limit', until: k.now + 3_600_000, tokenHash: tokenHash('tok-three') } })
  k.store.set('keys/manual/k2', true)
  entry(k, 'sess-1', 'k1', 100, '5000') // this session is on k1
  mode(k, null, true)
  const r = await send($)
  expect(r.value?.status).toBe(429) // no key left to retry with: the limit answer goes back
  expect(tokens(k)).toEqual(['tok-one']) // k2 (flagged) was never tried

  const keys = KEYS
  const choice = { keys: autoKeys(keys, new Set(['k3'])), readings: {}, counts: { k1: 3, k2: 3 }, now: 1, exclude: new Set<string>() }
  expect(capOf(choice)).toBe(MAX_PER_KEY) // k3 has room but is flagged: not counted
  expect(capOf({ ...choice, keys })).toBe(ROOM_PER_KEY)
})

// --- by hand ---

test('MO7 the relogin button and the in-place press of a key still take a flagged key', async ($, on) => {
  const r = worldOf()
  flag(r, 'k1')
  const $r = await fresh(r)
  await refreshKeys($r)
  expect(reloginReason((await currentRestart($r)).run, 'k1', (await rowsOf($r)).find(x => x.label === 'k1'))).toBeUndefined()
  await pressRelogin($r, 'k1')
  expect(r.commands).toEqual(['exit'])
  expect(markerOf(r)).toMatchObject({ login: 'k1' })

  const w = keysWorld(on)
  fresh3(w)
  w.store.set('keys/manual/k2', true)
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  await ui.press({ key: 'keys-k2' })
  await spin()
  expect(w.store.get('keys/mode/sess-1')).toMatchObject({ pick: 'k2' })
  expect((w.store.get('keys/session/sess-1') as { key?: string } | undefined)?.key).toBe('k2')
  await ui.unmount()
})

// --- colours ---

test('MO8 row colours: an out row is grey, a full row uses FULL_COLOR, an ok row neither; a manual only button sits on the right', async ($, on) => {
  const w = keysWorld(on)
  fresh3(w)
  w.store.set('keys/reading/k1', { at: w.now, out: { reason: 'rate_limit', until: w.now + 3_600_000, tokenHash: tokenHash('tok-one') } })
  for (const [i, k] of ['k2', 'k2', 'k2'].entries()) entry(w, `o${i}`, k, 300 + i) // k2 is full; k3 has room, so the cap is 3
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'login' })
  await spin()
  await ui.redraw()
  const rowText = async (label: string) => (await ui.findAll({ type: 'Text' })).find(t => t.text?.includes(` ${label} · `) && t.text.includes('/3'))
  const out = await rowText('k1')
  const full = await rowText('k2')
  const ok = await rowText('k3')
  expect(out?.props.dimColor).toBe(true)
  expect(out?.props.color).toBeUndefined()
  expect(full?.props.color).toBe(FULL_COLOR)
  expect(ok?.props.dimColor).toBeFalsy()
  expect(ok?.props.color).toBeUndefined()
  const manual = (await ui.findAll({ type: 'Button' })).filter(b => String(b.key).startsWith('manual-'))
  expect(manual.map(b => b.props.label)).toEqual(['manual only', 'manual only', 'manual only'])
  await ui.press({ key: 'manual-k3' })
  await spin()
  expect(w.store.get('keys/manual/k3')).toBe(true)
  await ui.unmount()
})

// --- review fixes (the plan's change line of 2026-12-05) ---

const personal = { kind: 'personal', dir: '/home/u/.config/claude-tokens' } as const
const spinMany = async (): Promise<void> => {
  for (let i = 0; i < 600; i += 1) await Promise.resolve()
}
const KEYS_THREE = [...KEYS_TWO, { label: 'k5', account: 'c@x', token: 'tok-five' }]
const asLogin = (w: World): void => {
  w.env.set('AGENT_MODELS_RUN', RUN) // the first process took (and removed) the starter's variables
  w.env.set('AGENT_MODELS_RUN_PID', '777')
  w.env.set('AGENT_MODELS_RESUMED', SID)
  w.env.set('AGENT_MODELS_LOGIN_KEY', 'k1')
  w.env.set('CLAUDE_CODE_OAUTH_TOKEN', 'x')
}

test('MO9 a forced place survives the restart: the new process adopts the entry (its pid), the count stays 4 and the session does not move', async () => {
  const w = worldOf()
  fill(w, 'k1')
  reading(w, 'k4', 10)
  const $old = await fresh(w)
  await pressRelogin($old, 'k1')
  expect(sessionEntry(w)).toMatchObject({ key: 'k1', pid: 777 }) // handed to the starter
  asLogin(w)
  const $ = await fresh(w) // the new process, logged in with k1
  await spinMany()
  expect(sessionEntry(w)).toMatchObject({ key: 'k1', pid: 4242 })
  expect(await liveCounts($, personal, 'another')).toEqual({ k1: 4 })
})

test('MO9b on the lease path the adopted entry is renewed by the tick: after 5 minutes the count is still 4', async () => {
  const w = worldOf()
  w.env.set('USER', 'ann')
  useShared(w)
  const renew = () => [1, 2, 3].forEach(i => w.files.set(`${SHARED_DIR}/state/session.bob.s${i}.json`, JSON.stringify({ pid: 5000 + i, pidStart: 'x', key: 'k1', at: w.now, user: 'bob', host: 'h2' })))
  renew()
  reading(w, 'k4', 10)
  const $old = await fresh(w)
  await pressRelogin($old, 'k1')
  asLogin(w)
  const $ = await fresh(w)
  await spinMany()
  const mine = () => JSON.parse(w.files.get(`${SHARED_DIR}/state/session.ann.${SID}.json`) ?? '{}') as { pid?: number; key?: string; at?: number }
  expect(mine()).toMatchObject({ key: 'k1', pid: 4242 })
  for (let minute = 0; minute < 5; minute += 1) {
    w.now += 60_000
    renew() // the others renew theirs
    for (let t = 0; t < 30; t += 1) await keysTick($)
  }
  expect(w.now - (mine().at ?? 0)).toBeLessThan(LEASE_MS)
  expect(await liveCounts($, await folderOf($), 'another')).toEqual({ k1: 4 })
})

test('MO9c a request in auto keeps the adopted key over the cap instead of moving to another key', async () => {
  const w = worldOf()
  fill(w, 'k1')
  reading(w, 'k1', 10)
  reading(w, 'k4', 10)
  w.store.set(`keys/session/${SID}`, { pid: 777, pidStart: STARTER_START, key: 'k1', at: w.now }) // the starter's entry after a relogin
  w.store.set(`keys/mode/${SID}`, { pick: null, auto: true })
  const $ = await fresh(w)
  const r = (await keysFetch($, { url: MODEL_URL, init: engineRequest }, async () => ({ value: { status: 200, headers: {} } }))) as { deny?: string }
  expect(r.deny).toBeUndefined()
  expect(sessionEntry(w)).toMatchObject({ key: 'k1', pid: 4242 })
})

test('MO10 a flag that cannot be read keeps its key out of the automatic choice (fail closed); a missing flag is not flagged', async ($, on) => {
  const w = (world = keysWorld(on, { failGet: k => (k === 'keys/manual/k3' ? 'EIO: i/o error' : undefined) }))
  fresh3(w)
  for (const [i, k] of ['k1', 'k1', 'k1', 'k2', 'k2', 'k2'].entries()) entry(w, `o${i}`, k, 300 + i)
  mode(w, null, true)
  const r = await send($)
  expect(r.deny).toBeUndefined()
  expect(tokens(w)).toHaveLength(1)
  expect(tokens(w)[0]).not.toBe('tok-three') // k3 is the emptiest, but its flag could not be read

  const s = worldOf()
  useShared(s)
  const $s = await fresh(s)
  const shared = await folderOf($s)
  expect(await getManual($s, shared, 'k1')).toBe(false) // no file: not flagged
  const read = $s.fs.read.bind($s.fs) as (path: string) => Promise<string>
  ;($s.fs as { read: unknown }).read = async (path: string) => (path.includes('manual.k1') ? Promise.reject(new Error('EIO: i/o error')) : read(path))
  await expect(getManual($s, shared, 'k1')).rejects.toThrow(/EIO/) // an error is not "not flagged"
})

test('MO11 reacquiring the current key in auto counts the cap over the automatic keys: an empty flagged key keeps the tier at 6', async () => {
  const w = worldOf()
  w.files.set(KEYS_FILE, JSON.stringify(KEYS_THREE))
  for (const k of ['k1', 'k4', 'k5']) reading(w, k, 10)
  fill(w, 'k1', 3, 900)
  fill(w, 'k4', 6, 920) // every automatic key is full: the tier is 6
  flag(w, 'k5') // empty, but never taken automatically
  w.store.set(`keys/mode/${SID}`, { pick: 'k1', auto: true }) // this session holds no entry yet
  const $ = await fresh(w)
  const r = (await keysFetch($, { url: MODEL_URL, init: engineRequest }, async () => ({ value: { status: 200, headers: {} } }))) as { deny?: string }
  expect(r.deny).toBeUndefined()
  expect(sessionEntry(w)).toMatchObject({ key: 'k1' }) // kept: 3 < 6
})

test('MO12 the limit retry does not follow a parallel request onto a flagged key', async () => {
  const w = worldOf()
  w.files.set(KEYS_FILE, JSON.stringify(KEYS_THREE))
  for (const k of ['k1', 'k4', 'k5']) reading(w, k, 10)
  flag(w, 'k5')
  w.store.set(`keys/mode/${SID}`, { pick: null, auto: true })
  w.store.set(`keys/session/${SID}`, { pid: 4242, pidStart: '4242s', key: 'k1', at: w.now })
  const $ = await fresh(w)
  const sent: string[] = []
  const r = (await keysFetch($, { url: MODEL_URL, init: engineRequest }, async x => {
    sent.push(String((x as { init?: { headers?: Record<string, string> } }).init?.headers?.authorization ?? '').replace('Bearer ', ''))
    if (sent.length === 1) {
      w.store.set(`keys/session/${SID}`, { pid: 4242, pidStart: '4242s', key: 'k5', at: w.now }) // a parallel request moved the session onto the flagged key
      return { value: { status: 429, headers: LIMIT } }
    }
    return { value: { status: 200, headers: {} } }
  })) as { value?: { status: number } }
  expect(r.value?.status).toBe(200)
  expect(sent).toEqual(['tok-one', 'tok-four']) // never tok-five
})

test('MO9d a key login that has no entry to adopt (a relogin from a session with no turn: a new session id) is counted over the cap too', async () => {
  const w = worldOf()
  fill(w, 'k1')
  reading(w, 'k4', 10)
  asLogin(w)
  const $ = await fresh(w)
  await spinMany()
  expect(sessionEntry(w)).toMatchObject({ key: 'k1', pid: 4242 })
  expect(await liveCounts($, personal, 'another')).toEqual({ k1: 4 })
})

test('MO13 only {"manual":true} is a flag: any other shape of the file, or of the store value, throws (the key is then kept out), and a missing one is not a flag', async () => {
  const s = worldOf()
  useShared(s)
  const $s = await fresh(s)
  const shared = await folderOf($s)
  const file = `${SHARED_DIR}/state/manual.k1.json`
  s.files.set(file, '{"manual":true}')
  expect(await getManual($s, shared, 'k1')).toBe(true)
  for (const text of ['{}', '{"manual":"true"}', '{"manual":false}', '{"manual":true,"x":1}', '[]', 'null', 'true', '', '{"manual":']) {
    s.files.set(file, text)
    await expect(getManual($s, shared, 'k1')).rejects.toThrow()
  }
  s.files.delete(file)
  expect(await getManual($s, shared, 'k1')).toBe(false)

  const p = worldOf()
  const $p = await fresh(p)
  expect(await getManual($p, personal, 'k1')).toBe(false) // absent
  p.store.set('keys/manual/k1', true)
  expect(await getManual($p, personal, 'k1')).toBe(true)
  for (const value of ['yes', false, 1, 'true', {}, null]) {
    p.store.set('keys/manual/k1', value)
    await expect(getManual($p, personal, 'k1')).rejects.toThrow()
  }
  // an odd value keeps the key out of an automatic choice, and the toggle can clear it
  p.store.set('keys/manual/k1', 'yes')
  reading(p, 'k1', 10)
  outReading(p, 'k4', 'tok-four')
  expect(await moveTarget($p, '', false)).toHaveProperty('none')
  await toggleManual($p, 'k1')
  expect(p.store.has('keys/manual/k1')).toBe(false)
})

test('MO14 the list reads the flags together, not one key after another', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  let open = 0
  let most = 0
  const get = $.store.get.bind($.store)
  ;($.store as { get: unknown }).get = async (key: string) => {
    if (!key.startsWith('keys/manual/')) return get(key)
    open += 1
    most = Math.max(most, open)
    for (let i = 0; i < 20; i += 1) await Promise.resolve()
    open -= 1
    return get(key)
  }
  await refreshKeys($)
  expect(most).toBe(2) // both keys of the file at once
})
