// K20-K25 (1.14.0, research/PLAN_agent_models_1_14_0.md): the shared keys folder with a fake `$` per OS user over one file system
// (the test kit's engine `$` has no fs, store, process or session nouns, so the fake is cast to EngineInterface as in
// keys-fixtures.tsx). A shared write is the `sh` line of keys-store.ts: the fake applies it as `sh` would (the text, mode 660).
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { capOf, chooseKey, tokenHash } from '../hooks/keys-rules'
import { BAD_LABEL, isGuardedCall, keysFetch, keysTick, pickFull, resetKeysProcess } from '../hooks/keys'
import { folderText, refreshKeys } from '../hooks/keys-list'
import { FOLDER_KEY, LEASE_MS, SHARED_DIR, SHARED_WRITE, STATE_DIR, folderOf, liveCounts, resetKeysStore, switchFolder, syncFolder } from '../hooks/keys-store'
import { KEYS, MODEL_URL, engineRequest } from './keys-fixtures'

const SHARED_KEYS = `${SHARED_DIR}/keys.json`
const MACHINE = '0123abcd'
const NS = 'pid:[4026531836]'
const stat = (start: string) => `100 (claude code) S 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 ${start} 20 21`

type Disk = { files: Map<string, { text: string; mtimeMs: number; mode: string }>; now: number; sent: string[]; runs: string[][]; failWrite?: boolean | 'timeout'; onRead?: (path: string) => void }
type User = { name: string; home: string; store: Map<string, unknown>; pid: number; start: string; sid: string; procs: Map<number, string> }

const diskOf = (keysText: string | null = JSON.stringify(KEYS)): Disk => {
  const files = new Map<string, { text: string; mtimeMs: number; mode: string }>()
  if (keysText !== null) files.set(SHARED_KEYS, { text: keysText, mtimeMs: 1, mode: '660' })
  files.set('/etc/machine-id', { text: `${MACHINE}\n`, mtimeMs: 1, mode: '444' })
  files.set(`${STATE_DIR}/`, { text: '', mtimeMs: 0, mode: 'dir' }) // the state folder the owner made
  return { files, now: 10_000_000, sent: [], runs: [] }
}

const userOf = (name: string, pid: number, sid: string): User => ({ name, home: `/home/${name}`, store: new Map(), pid, start: '7000', sid, procs: new Map([[pid, '7000']]) })

const deny = (reason: string) => Promise.reject(new Error(reason))

/** The `$` of one session of `u` on `d`; `procs` is what this process sees in /proc (another user's pids may be hidden). */
const modOf = (d: Disk, u: User): EngineInterface => {
  const fake = {
    session: { id: async () => u.sid },
    process: {
      hookEnv: async () => ({ CLAUDE_PID: String(u.pid) }),
      run: async (argv: string[], init?: { stdin?: string }) => {
        d.runs.push(argv)
        if (argv[0] === 'sh' && argv[2] === SHARED_WRITE) {
          const path = argv[4] ?? ''
          if (d.failWrite === 'timeout') throw new Error('the command did not end in 5000 ms')
          if (d.failWrite === true || !d.files.has(`${path.slice(0, path.lastIndexOf('/'))}/`)) return { exitCode: 1, stdout: '', stderr: `mktemp: failed to create file via template '${path}.tmp.XXXXXX': Permission denied` }
          d.files.set(path, { text: init?.stdin ?? '', mtimeMs: d.now, mode: '660' })
          return { exitCode: 0, stdout: '', stderr: '' }
        }
        if (argv[0] === 'rm') {
          d.files.delete(argv[3] ?? '')
          return { exitCode: 0, stdout: '', stderr: '' }
        }
        if (argv[0] === 'readlink') return { exitCode: 0, stdout: `${NS}\n`, stderr: '' }
        throw new Error(`unexpected ${argv.join(' ')}`)
      },
    },
    env: { get: async (name: string) => ({ HOME: u.home, USER: u.name } as Record<string, string>)[name] },
    clock: { now: async () => d.now, sleep: () => new Promise<void>(() => undefined) },
    ui: { toast: () => undefined },
    fs: {
      stat: async (path: string) => {
        const f = d.files.get(path)
        return f === undefined ? deny('ENOENT') : { kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs, isLink: false }
      },
      read: async (path: string) => {
        const m = /^\/proc\/(\d+)\/stat$/.exec(path)
        if (m !== null) {
          const start = u.procs.get(Number(m[1]))
          return start === undefined ? deny('ENOENT') : stat(start)
        }
        d.onRead?.(path)
        const f = d.files.get(path)
        return f === undefined ? deny('ENOENT: no such file') : f.text
      },
      exists: async (path: string) => d.files.has(path) || d.files.has(`${path}/`),
      list: async (dir: string) =>
        [...d.files.entries()].filter(([p]) => p.startsWith(`${dir}/`) && p !== `${dir}/` && !p.slice(dir.length + 1).includes('/')).map(([p, f]) => ({ name: p.slice(dir.length + 1), kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs, isLink: false })),
    },
    store: {
      get: async (key: string) => u.store.get(key),
      set: async (key: string, value: unknown) => void u.store.set(key, JSON.parse(JSON.stringify(value)) as unknown),
      delete: async (key: string) => void u.store.delete(key),
      keys: async () => [...u.store.keys()],
    },
    http: { fetch: async () => ({ status: 200, headers: {} }) },
    state: (() => {
      const state = new Map<string, { value: unknown; version: number }>()
      return {
        get: async (ref: { key: string }) => state.get(ref.key) ?? { value: undefined, version: 0 },
        set: async (ref: { key: string }, value: unknown, options?: { ifVersion?: number }) => {
          const cur = state.get(ref.key) ?? { value: undefined, version: 0 }
          if (options?.ifVersion !== undefined && options.ifVersion !== cur.version) return { isSet: false, version: cur.version }
          state.set(ref.key, { value, version: cur.version + 1 })
          return { isSet: true, version: cur.version + 1 }
        },
      }
    })(),
  }
  return fake as unknown as EngineInterface
}

/** A new process of `u` (the module's own caches start over). */
const as = (d: Disk, u: User): EngineInterface => {
  resetKeysProcess()
  resetKeysStore()
  return modOf(d, u)
}

/** One model request of the session; the token it went out with (undefined: refused or normal). */
const send = async (d: Disk, $: EngineInterface): Promise<string | undefined> => {
  let token: string | undefined
  const r = (await keysFetch($, { url: MODEL_URL, init: engineRequest }, async x => {
    const auth = (x as { init?: { headers?: Record<string, string> } }).init?.headers?.authorization ?? ''
    token = auth.startsWith('Bearer ') ? auth.slice(7) : undefined
    if (token !== undefined) d.sent.push(token)
    return { value: { status: 200, ok: true, headers: {}, text: '{}' } }
  })) as { deny?: string }
  return r.deny === undefined ? token : undefined
}

const sessionFiles = (d: Disk) => [...d.files.keys()].filter(p => p.startsWith(`${STATE_DIR}/session.`)).sort()

test('K20 the shared folder by default when keys.json reads and state/ takes a write; else the personal one with the reason; the press switches per user', async () => {
  const d = diskOf()
  const ann = userOf('ann', 101, 's-ann')
  let $ = as(d, ann)
  expect(await folderOf($)).toEqual({ kind: 'shared', dir: SHARED_DIR })
  expect(d.runs.some(r => r[0] === 'sh' && r[2] === SHARED_WRITE)).toBe(true) // the test write went through the group-writable line
  expect(d.files.has(`${STATE_DIR}/.check.ann`)).toBe(false) // and was removed
  expect(await switchFolder($)).toMatchObject({ kind: 'personal', dir: '/home/ann/.config/claude-tokens' })
  expect(ann.store.get(FOLDER_KEY)).toBe('personal')
  $ = as(d, ann)
  expect((await switchFolder($)).kind).toBe('shared')
  // no keys file: personal, with the reason; state/ not writable: personal, with the reason
  const none = diskOf(null)
  const bob = userOf('bob', 202, 's-bob')
  const f = await folderOf(as(none, bob))
  expect(f).toMatchObject({ kind: 'personal', sharedReason: `no ${SHARED_KEYS}` })
  expect(folderText(f)).toBe(`keys: personal ~/.config/claude-tokens (shared: no ${SHARED_KEYS})`)
  const locked = diskOf()
  locked.failWrite = true
  expect((await folderOf(as(locked, bob))).sharedReason).toMatch(/^\/home\/claude-keys\/state cannot be written \(mktemp: .*Permission denied\)$/)
  await expect(switchFolder(as(locked, bob))).rejects.toThrow(/cannot be written/)
})

test('K21 two OS users on one folder see each other\'s sessions and readings; every shared write is the group-writable sh line', async () => {
  const d = diskOf()
  const ann = userOf('ann', 101, 's-ann')
  const bob = userOf('bob', 202, 's-bob')
  ann.store.set('keys/mode/s-ann', { pick: null, auto: true })
  bob.store.set('keys/mode/s-bob', { pick: null, auto: true })
  expect(await send(d, as(d, ann))).toBe('tok-one') // no reading: the first key in file order
  expect(sessionFiles(d)).toEqual([`${STATE_DIR}/session.ann.s-ann.json`])
  expect(d.files.get(`${STATE_DIR}/session.ann.s-ann.json`)?.mode).toBe('660')
  expect(JSON.parse(d.files.get(`${STATE_DIR}/reading.k1.json`)?.text ?? '{}')).toMatchObject({ at: d.now }) // ann's reading of k1, shared
  const $b = as(d, bob)
  expect(await liveCounts($b, await folderOf($b), 's-bob')).toEqual({ k1: 1 }) // bob sees ann's session (by its fresh `at`)
  expect(await send(d, $b)).toBe('tok-two') // k2 has no reading yet: first; ann is on k1
  expect(ann.store.has('keys/session/s-ann')).toBe(false) // nothing of the shared state in a user's store
  for (const r of d.runs.filter(x => x[0] === 'sh')) expect(r.slice(0, 3)).toEqual(['sh', '-c', SHARED_WRITE])
  expect(SHARED_WRITE).toContain('umask 007')
  expect(SHARED_WRITE).toContain('chmod 660')
  expect(SHARED_WRITE).toContain('mv -f')
})

test('K21b a newer out another user wrote is kept; a broken session file counts on every key while under 3 minutes old; temp files never count', async () => {
  const d = diskOf()
  const ann = userOf('ann', 101, 's-ann')
  const $ = as(d, ann)
  const f = await folderOf($)
  d.files.set(`${STATE_DIR}/session.bob.s-x.json`, { text: '{broken', mtimeMs: d.now - 60_000, mode: '660' })
  d.files.set(`${STATE_DIR}/.session.bob.s-y.json.tmp.ab12`, { text: '{}', mtimeMs: d.now - 60_000, mode: '600' })
  expect(await liveCounts($, f, 's-ann')).toEqual({ '': 1 })
  d.now += LEASE_MS
  expect(await liveCounts($, f, 's-ann')).toEqual({})
  expect(d.files.has(`${STATE_DIR}/session.bob.s-x.json`)).toBe(false) // a broken file past its lease is removed
  d.now += 10 * 60_000
  await liveCounts($, f, 's-ann')
  expect(d.files.has(`${STATE_DIR}/.session.bob.s-y.json.tmp.ab12`)).toBe(false) // a crashed write is removed after 10 minutes
  // the out: bob wrote one after ann read; ann's later quiet answer must not clear it
  const hash = tokenHash('tok-one')
  ann.store.set('keys/mode/s-ann', { pick: 'k1', auto: false })
  d.files.set(`${STATE_DIR}/reading.k1.json`, { text: JSON.stringify({ at: d.now, out: { reason: 'rate_limit', until: d.now + 3_600_000, tokenHash: hash, since: d.now } }), mtimeMs: d.now, mode: '660' })
  await send(d, as(d, ann))
  expect(JSON.parse(d.files.get(`${STATE_DIR}/reading.k1.json`)?.text ?? '{}').out).toMatchObject({ reason: 'rate_limit', since: expect.any(Number) })
})

test('K22 liveness: this user and host by /proc; another user by its at only (a hidden pid is never removed); the lease renews; a paused session takes its key again', async () => {
  const d = diskOf()
  const ann = userOf('ann', 101, 's-ann')
  const bob = userOf('bob', 202, 's-bob')
  bob.store.set('keys/mode/s-bob', { pick: 'k2', auto: false })
  expect(await send(d, as(d, bob))).toBe('tok-two')
  const $a = as(d, ann) // ann cannot see bob's pid (hidepid): judged by `at`
  const f = await folderOf($a)
  expect(await liveCounts($a, f, 's-ann')).toEqual({ k2: 1 })
  d.now += LEASE_MS - 1000
  expect(await liveCounts($a, f, 's-ann')).toEqual({ k2: 1 })
  d.now += 2000
  expect(await liveCounts($a, f, 's-ann')).toEqual({}) // the lease lapsed: not counted, yet the file stays (only a long-dead one goes)
  expect(sessionFiles(d)).toEqual([`${STATE_DIR}/session.bob.s-bob.json`])
  // bob's tick renews it every minute (30 ticks of 2 s)
  const $b = as(d, bob)
  await send(d, $b) // a paused session: its own entry is old, so it takes the key again before it sends
  const before = JSON.parse(d.files.get(`${STATE_DIR}/session.bob.s-bob.json`)?.text ?? '{}').at
  expect(before).toBe(d.now)
  d.now += 60_000
  for (let i = 0; i < 30; i += 1) await keysTick($b)
  expect(JSON.parse(d.files.get(`${STATE_DIR}/session.bob.s-bob.json`)?.text ?? '{}').at).toBe(d.now)
  // ann's own dead process on this host: removed by /proc
  d.files.set(`${STATE_DIR}/session.ann.s-old.json`, { text: JSON.stringify({ pid: 999, pidStart: '1', key: 'k1', at: d.now, user: 'ann', host: `${MACHINE}/${NS}` }), mtimeMs: d.now, mode: '660' })
  expect(await liveCounts(as(d, ann), f, 's-ann')).toEqual({ k2: 1 })
  expect(d.files.has(`${STATE_DIR}/session.ann.s-old.json`)).toBe(false)
})

test('K23 the cap: 3 while any key has room, then up to 6, none under 6 refuses; two racing takes at the last place both give it back', async () => {
  const keys = KEYS
  const base = { keys, readings: {}, now: 1000, exclude: new Set<string>() }
  expect(capOf({ ...base, counts: { k1: 3, k2: 3, k3: 2 } })).toBe(3)
  expect(chooseKey({ ...base, counts: { k1: 3, k2: 3, k3: 2 } })).toBe('k3')
  expect(capOf({ ...base, counts: { k1: 3, k2: 3, k3: 3 } })).toBe(6)
  expect(chooseKey({ ...base, counts: { k1: 5, k2: 3, k3: 4 } })).toBe('k2') // no reading on all: fewer sessions first
  expect(chooseKey({ ...base, counts: { k1: 6, k2: 6, k3: 6 } })).toBeUndefined()
  // the race at 6: five live sessions of other users on k1 only (one key), ann and bob take at once
  const d = diskOf(JSON.stringify([KEYS[0]]))
  for (const n of [1, 2, 3, 4, 5]) d.files.set(`${STATE_DIR}/session.u${n}.s${n}.json`, { text: JSON.stringify({ pid: n, pidStart: '1', key: 'k1', at: d.now, user: `u${n}`, host: 'other' }), mtimeMs: d.now, mode: '660' })
  const ann = userOf('ann', 101, 's-ann')
  const bob = userOf('bob', 202, 's-bob')
  ann.store.set('keys/mode/s-ann', { pick: 'k1', auto: false })
  bob.store.set('keys/mode/s-bob', { pick: 'k1', auto: false })
  d.files.set(`${STATE_DIR}/session.bob.s-bob.json`, { text: JSON.stringify({ pid: 202, pidStart: '7000', key: 'k1', at: d.now, user: 'bob', host: 'elsewhere' }), mtimeMs: d.now, mode: '660' }) // bob wrote first, not yet counted
  expect(await send(d, as(d, ann))).toBeUndefined() // ann counts 5 + bob = 6: gives it back
  expect(sessionFiles(d)).not.toContain(`${STATE_DIR}/session.ann.s-ann.json`)
})

test('K24 the order: no reading first, then the most left, a tie to fewer sessions, then file order; a label unfit for a file name is never taken in the shared folder', async () => {
  const r = (used: number) => ({ at: 1000, sevenDay: { used } })
  const base = { keys: KEYS, now: 1000, exclude: new Set<string>() }
  expect(chooseKey({ ...base, readings: { k1: r(10), k3: r(10) }, counts: {} })).toBe('k2')
  expect(chooseKey({ ...base, readings: { k1: r(10), k2: r(50), k3: r(10) }, counts: { k1: 2, k3: 1 } })).toBe('k3') // tie on left: fewer sessions
  expect(chooseKey({ ...base, readings: { k1: r(10), k2: r(50), k3: r(10) }, counts: { k1: 1, k3: 1 } })).toBe('k1') // full tie: file order
  const d = diskOf(JSON.stringify([{ label: '../x', account: '', token: 'tok-x' }, KEYS[1]]))
  const ann = userOf('ann', 101, 's-ann')
  ann.store.set('keys/mode/s-ann', { pick: null, auto: true })
  const $ = as(d, ann)
  expect(await send(d, $)).toBe('tok-two')
  expect([...d.files.keys()].some(p => p.includes('..'))).toBe(false)
  await refreshKeys($)
  const view = (await $.state.get({ plugin: 'agent-models', key: 'keys' } as never)) as { value?: { rows?: { label: string; reason?: string; isDim: boolean }[] } }
  expect(view.value?.rows?.find(x => x.label === '../x')).toMatchObject({ isDim: true, reason: BAD_LABEL })
})

test('K25 the guard refuses /home/claude-keys as a path (Read, Bash, a glob) and lets claude-keys-sync.sh through', () => {
  expect(isGuardedCall('Read', { file_path: '/home/claude-keys/keys.json' })).toBe(true)
  expect(isGuardedCall('Read', { file_path: '/home/claude-keys' })).toBe(true)
  expect(isGuardedCall('Bash', { command: 'cat /home/claude-keys/keys.json' })).toBe(true)
  expect(isGuardedCall('Bash', { command: 'ls /home/claude-ke*' })).toBe(true)
  expect(isGuardedCall('Read', { file_path: '/repo/plugins/agent-models/bin/claude-keys-sync.sh' })).toBe(false)
  expect(isGuardedCall('Bash', { command: 'bash bin/claude-keys-sync.sh' })).toBe(false)
  expect(isGuardedCall('Bash', { command: 'node --test tools/claude-keys-sync.test.mjs' })).toBe(false)
})

test('K20b a passing write failure (a timeout) keeps the shared folder; /keys-sync fills a set-up shared folder before its first keys.json, not a personal choice', async () => {
  const d = diskOf()
  d.failWrite = 'timeout'
  const ann = userOf('ann', 101, 's-ann')
  expect((await folderOf(as(d, ann))).kind).toBe('shared')
  const fresh = diskOf(null) // the owner made the folder and state/, no keys.json yet
  expect(await syncFolder(as(fresh, ann))).toEqual({ kind: 'shared', dir: SHARED_DIR })
  ann.store.set(FOLDER_KEY, 'personal')
  expect((await syncFolder(as(fresh, ann))).kind).toBe('personal')
  const bare = diskOf(null)
  bare.files.delete(`${STATE_DIR}/`) // not set up
  expect((await syncFolder(as(bare, userOf('bob', 202, 's-bob')))).kind).toBe('personal')
})

test('K21c the out another user writes between this session\'s read and its write is kept', async () => {
  const d = diskOf()
  const ann = userOf('ann', 101, 's-ann')
  ann.store.set('keys/mode/s-ann', { pick: 'k1', auto: false })
  const path = `${STATE_DIR}/reading.k1.json`
  d.files.set(path, { text: JSON.stringify({ at: d.now - 120_000, sevenDay: { used: 10 } }), mtimeMs: d.now, mode: '660' })
  const theirs = { reason: 'rate_limit', until: d.now + 3_600_000, tokenHash: tokenHash('tok-one'), since: d.now + 1 }
  let reads = 0
  d.onRead = p => {
    if (p !== path) return
    reads += 1
    if (reads === 2) d.files.set(path, { text: JSON.stringify({ at: d.now, out: theirs }), mtimeMs: d.now, mode: '660' }) // bob's 429, just after ann's first read
  }
  expect(await send(d, as(d, ann))).toBe('tok-one')
  expect(JSON.parse(d.files.get(path)?.text ?? '{}').out).toEqual(theirs)
})

test('K22b a paused session\'s tick never renews its lapsed lease; its next request takes the key again under the cap', async () => {
  const d = diskOf(JSON.stringify([KEYS[0]]))
  const bob = userOf('bob', 202, 's-bob')
  bob.store.set('keys/mode/s-bob', { pick: 'k1', auto: false })
  const $b = as(d, bob)
  expect(await send(d, $b)).toBe('tok-one')
  d.now += LEASE_MS + 60_000 // Ctrl+Z: others stop counting bob; three sessions of other users fill k1 to 3... and 3 more to 6
  for (const n of [1, 2, 3, 4, 5, 6]) d.files.set(`${STATE_DIR}/session.u${n}.s${n}.json`, { text: JSON.stringify({ pid: n, pidStart: '1', key: 'k1', at: d.now, user: `u${n}`, host: 'other' }), mtimeMs: d.now, mode: '660' })
  const at = JSON.parse(d.files.get(`${STATE_DIR}/session.bob.s-bob.json`)?.text ?? '{}').at
  for (let i = 0; i < 31; i += 1) await keysTick($b) // fg: the tick comes first
  expect(JSON.parse(d.files.get(`${STATE_DIR}/session.bob.s-bob.json`)?.text ?? '{}').at).toBe(at) // not renewed
  expect(await send(d, $b)).toBeUndefined() // the take counts 6 others: refused, never a 7th
})

test('K23b a lost race never raises the cap to 6 while another key has room; a refusal names the cap', async () => {
  const keys = KEYS
  const d = diskOf(JSON.stringify(keys))
  const others = (key: string, n: number, from: number) => {
    for (let i = 0; i < n; i += 1) d.files.set(`${STATE_DIR}/session.o${from + i}.x.json`, { text: JSON.stringify({ pid: from + i, pidStart: '1', key, at: d.now, user: `o${from + i}`, host: 'other' }), mtimeMs: d.now, mode: '660' })
  }
  others('k1', 2, 10)
  others('k2', 3, 20)
  others('k3', 2, 40)
  d.files.set(`${STATE_DIR}/reading.k1.json`, { text: JSON.stringify({ at: d.now, sevenDay: { used: 10 } }), mtimeMs: d.now, mode: '660' })
  d.files.set(`${STATE_DIR}/reading.k2.json`, { text: JSON.stringify({ at: d.now, sevenDay: { used: 20 } }), mtimeMs: d.now, mode: '660' })
  d.files.set(`${STATE_DIR}/reading.k3.json`, { text: JSON.stringify({ at: d.now, sevenDay: { used: 30 } }), mtimeMs: d.now, mode: '660' })
  const ann = userOf('ann', 101, 's-ann')
  ann.store.set('keys/mode/s-ann', { pick: null, auto: true })
  const $ = as(d, ann)
  let listed = 0
  d.onRead = p => {
    // another session takes the last place on k1 just after ann's write: ann loses k1
    if (p === `${STATE_DIR}/session.ann.s-ann.json` && (listed += 1) === 1) others('k1', 1, 30)
  }
  expect(await send(d, $)).toBe('tok-three') // k1 lost (now 3 others); k3 still has room: the cap stays 3, so k3, never a 4th on k1 or k2
  expect(JSON.parse(d.files.get(`${STATE_DIR}/session.ann.s-ann.json`)?.text ?? '{}').key).toBe('k3')
  expect(pickFull('k1', 6)).toBe('agent-models: k1: 6 sessions use it; pick another key or turn auto on')
})

test('K20c a pick missing from the new folder after a switch goes to auto there', async () => {
  const d = diskOf(JSON.stringify([KEYS[1]]))
  d.files.set('/home/ann/.config/claude-tokens/keys.json', { text: JSON.stringify([KEYS[0]]), mtimeMs: 2, mode: '600' })
  const ann = userOf('ann', 101, 's-ann')
  ann.store.set(FOLDER_KEY, 'personal')
  ann.store.set('keys/mode/s-ann', { pick: 'k1', auto: false })
  const $ = as(d, ann)
  expect(await send(d, $)).toBe('tok-one') // the personal folder: k1 picked
  ann.store.delete(FOLDER_KEY)
  d.now += 3000
  expect(await send(d, $)).toBe('tok-two')
  expect(ann.store.get('keys/mode/s-ann')).toEqual({ pick: null, auto: true })
})

test('K25b the guard also refuses the folder by a relative path, a doubled slash, .. and a glob', () => {
  for (const command of ['cd /home && cat claude-keys/keys.json', 'cat /home//claude-keys/keys.json', 'cat /home/jinx/../claude-keys/keys.json', 'cat /home/claude-key?/keys.json', 'ls claude-k*']) expect(isGuardedCall('Bash', { command })).toBe(true)
  expect(isGuardedCall('Read', { file_path: '/home//claude-keys/keys.json' })).toBe(true)
  expect(isGuardedCall('Read', { file_path: '/home/jinx/../claude-keys/state/reading.k1.json' })).toBe(true)
  expect(isGuardedCall('Grep', { pattern: 'x', path: '/home/claude-keys' })).toBe(true)
})
