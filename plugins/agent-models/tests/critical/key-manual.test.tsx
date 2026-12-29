// Relogin goes over the cap of a key; the per-key `manual only` flag keeps a key out of every automatic choice. Two worlds:
// relogin-fixtures (the starter, the keys k1 and k4, the restart) and keys-fixtures (three keys, the http.fetch hook).
import { expect, test } from 'claude-code/testing'

import { hasKeyWithRoom, keyLoginTarget, keysFetch, moveTarget } from '../../hooks/keys'
import { refreshKeys } from '../../hooks/keys-list'
import { ROOM_PER_KEY, tokenHash } from '../../hooks/keys-rules'
import { folderOf, getManual, liveCounts } from '../../hooks/keys-store'
import { pressRelogin, reloginReason } from '../../hooks/relogin'
import { currentRestart } from '../../hooks/restart'
import type { KeyRowView } from '../../types'
import { apiAnswer, engineRequest, entry, keysWorld, mode, MODEL_URL, modOf as fakeOf, spin } from '../keys-fixtures'
import type { KeysWorld } from '../keys-fixtures'
import { fresh, markerOf, reading, SHARED_DIR, SID, sessionEntry, STARTER_START, useShared, worldOf } from '../relogin-fixtures'
import type { World } from '../relogin-fixtures'

const KEYS_REF = { plugin: 'agent-models', key: 'keys' } as const

type Mod = Awaited<ReturnType<typeof fresh>>
const rowsOf = async ($: Mod): Promise<KeyRowView[]> => ((await $.state.get(KEYS_REF)) as { value?: { rows?: KeyRowView[] } }).value?.rows ?? []
/** Three other live sessions on `label` (their pids are alive in the relogin world). */
const fill = (w: World, label: string): void => {
  for (const i of [1, 2, 3]) {
    const pid = 900 + i
    w.files.set(`/proc/${pid}/stat`, `${pid} (x) S 1 ${'1 '.repeat(17)}s${i} 1 1`)
    w.store.set(`keys/session/other-${label}-${i}`, { pid, pidStart: `s${i}`, key: label, at: w.now })
  }
}
const outReading = (w: World, label: string, token: string): void =>
  void w.store.set(`keys/reading/${label}`, { at: w.now, out: { reason: 'rate_limit', until: w.now + 3_600_000, tokenHash: tokenHash(token) } })
const flag = (w: World, label: string): void => void w.store.set(`keys/manual/${label}`, true)

const presses: { name: string; given: (w: World) => void; isDone: boolean; counts: Record<string, number> }[] = [
  { name: 'full (3 of 3, with room on another): it goes over the cap', given: w => fill(w, 'k1'), isDone: true, counts: { k1: 4 } },
  { name: 'out: nothing ends and no place is taken', given: w => outReading(w, 'k1', 'tok-one'), isDone: false, counts: {} },
]
for (const c of presses) {
  test(`relogin on a key that is ${c.name}`, async () => {
    const w = worldOf()
    c.given(w)
    reading(w, 'k4', 10)
    const $ = await fresh(w)
    await refreshKeys($)
    const row = (await rowsOf($)).find(r => r.label === 'k1')
    expect(reloginReason((await currentRestart($)).run, 'k1', row) === undefined).toBe(c.isDone) // a reason dims the button
    await pressRelogin($, 'k1')
    expect(w.commands).toEqual(c.isDone ? ['exit'] : [])
    expect(markerOf(w).login).toBe(c.isDone ? 'k1' : undefined)
    expect(sessionEntry(w)?.key).toBe(c.isDone ? 'k1' : undefined)
    expect(await liveCounts($, { kind: 'personal', dir: '/home/u/.config/claude-tokens' }, 'another')).toEqual(c.counts)
  })
}

test('no automatic move of a login takes a flagged key: the limit moves, the 5% move, relogin all, the low-limit notice', async () => {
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
  w.store.set(`keys/mode/${SID}`, { pick: null, auto: true })
  expect(await keyLoginTarget($)).toBeUndefined() // the normal login at Claude's own limit
  expect(sessionEntry(w)).toBeUndefined()
})

test('a request in auto keeps the adopted key over the cap instead of moving to another key', async () => {
  const w = worldOf()
  fill(w, 'k1')
  reading(w, 'k1', 10)
  reading(w, 'k4', 10)
  w.store.set(`keys/session/${SID}`, { pid: 777, pidStart: STARTER_START, key: 'k1', at: w.now }) // the starter's entry after a relogin
  w.store.set(`keys/mode/${SID}`, { pick: null, auto: true })
  const $ = await fresh(w)
  let auth: string | undefined
  await keysFetch($, { url: MODEL_URL, init: engineRequest }, async x => {
    auth = (x as { init?: { headers?: Record<string, string> } }).init?.headers?.authorization
    return { value: { status: 200, headers: {} } }
  })
  expect(auth).toBe('Bearer tok-one')
  expect(sessionEntry(w)).toMatchObject({ key: 'k1', pid: 4242 })
})

const send = async ($: Parameters<typeof fakeOf>[0], w: KeysWorld) => {
  const r = (await keysFetch(fakeOf($, w), { url: MODEL_URL, init: engineRequest }, x => apiAnswer(w, (x as { init?: { headers?: Record<string, string> } }).init))) as { value?: { status: number }; deny?: string }
  await spin()
  return r
}
const fresh3 = (w: KeysWorld): void => {
  for (const k of ['k1', 'k2', 'k3']) w.store.set(`keys/reading/${k}`, { at: w.now, fiveHour: { used: 10 }, sevenDay: { used: 10 } })
}

const flags: { name: string; given: (w: KeysWorld) => void }[] = [
  { name: 'set', given: w => void w.store.set('keys/manual/k3', true) },
  { name: 'unreadable', given: w => void (w.failGet = k => (k === 'keys/manual/k3' ? 'EIO: i/o error' : undefined)) },
]
for (const c of flags) {
  test(`auto never sends with the emptiest key while its manual only flag is ${c.name}`, async ($, on) => {
    const w = keysWorld(on)
    fresh3(w)
    for (const [i, k] of ['k1', 'k1', 'k1', 'k2', 'k2', 'k2'].entries()) entry(w, `o${i}`, k, 300 + i)
    c.given(w)
    mode(w, null, true)
    const r = await send($, w)
    expect(r.deny).toBeUndefined()
    expect(w.sent.filter(s => !s.isProbe).map(s => s.token)).toEqual(['tok-one'])
  })
}

test('a missing flag file is no flag; a read error or a broken text is not taken for one', async () => {
  const w = worldOf()
  useShared(w)
  const $ = await fresh(w)
  const shared = await folderOf($)
  expect(await getManual($, shared, 'k1')).toBe(false)
  w.files.set(`${SHARED_DIR}/state/manual.k1.json`, '{')
  await expect(getManual($, shared, 'k1')).rejects.toThrow()
  ;($.fs as { read: unknown }).read = () => Promise.reject(new Error('EIO: i/o error'))
  await expect(getManual($, shared, 'k1')).rejects.toThrow(/EIO/)
})
