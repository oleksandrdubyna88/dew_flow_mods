// MO1-MO8, MO6b (1.17.0, todo/PLAN_agent_models_1_17_0.md): relogin over the cap, the per-key `manual only` flag that no automatic choice
// passes, and the row colours (out grey, full grey-blue). Two worlds: relogin-fixtures (the starter, two keys k1 and k4, the restart)
// and keys-fixtures (three keys, the http.fetch hook, the band the list is drawn in).
import { expect, test } from 'claude-code/testing'

import { hasKeyWithRoom, keyLoginTarget, keysFetch, moveTarget, takeKey } from '../hooks/keys'
import { refreshKeys, toggleManual } from '../hooks/keys-list'
import { autoKeys, capOf, MAX_PER_KEY, ROOM_PER_KEY, tokenHash } from '../hooks/keys-rules'
import { liveCounts } from '../hooks/keys-store'
import { FULL_COLOR } from '../hooks/prompts'
import { pressRelogin, reloginReason } from '../hooks/relogin'
import { currentRestart } from '../hooks/restart'
import type { KeyRowView } from '../types'
import { apiAnswer, engineRequest, entry, keysWorld, KEYS, LIMIT, mode, MODEL_URL, modOf as fakeOf, spin } from './keys-fixtures'
import type { KeysWorld } from './keys-fixtures'
import { fresh, markerOf, reading, SHARED_DIR, SID, sessionEntry, useShared, worldOf } from './relogin-fixtures'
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
const fill = (w: World, label: string, n = 3): void => {
  for (let i = 1; i <= n; i += 1) {
    const pid = 900 + i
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
