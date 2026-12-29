// The shared keys folder with a fake `$` per OS user over one file system. A shared write is the `sh` line of keys-store.ts: the fake
// applies it as `sh` would (the text, mode 660).
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { keysFetch, keysTick, resetKeysProcess } from '../../hooks/keys'
import { FOLDER_KEY, LEASE_MS, SHARED_DIR, SHARED_WRITE, STATE_DIR, folderOf, liveCounts, resetKeysStore, switchFolder, syncFolder } from '../../hooks/keys-store'
import { KEYS, MODEL_URL, engineRequest } from '../keys-fixtures'

const SHARED_KEYS = `${SHARED_DIR}/keys.json`
const MACHINE = '0123abcd'
const NS = 'pid:[4026531836]'
const stat = (start: string) => `100 (claude code) S 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 ${start} 20 21`

type Disk = { files: Map<string, { text: string; mtimeMs: number; mode: string }>; now: number; sent: string[]; runs: string[][]; failWrite?: boolean | 'timeout' }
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

const asked: { name: string; keys?: null; given?: (d: Disk, u: User) => void; kind: 'shared' | 'personal' }[] = [
  { name: 'usable', kind: 'shared' },
  { name: 'the person chose the personal one', given: (_, u) => void u.store.set(FOLDER_KEY, 'personal'), kind: 'personal' },
  { name: 'no keys.json in it', keys: null, kind: 'personal' },
  { name: 'its state folder takes no write', given: d => void (d.failWrite = true), kind: 'personal' },
  { name: 'the test write timed out (it can pass the next time)', given: d => void (d.failWrite = 'timeout'), kind: 'shared' },
]
for (const c of asked) {
  test(`the keys folder is the ${c.kind} one: ${c.name}`, async () => {
    const d = diskOf(c.keys)
    const ann = userOf('ann', 101, 's-ann')
    c.given?.(d, ann)
    expect(await folderOf(as(d, ann))).toMatchObject({ kind: c.kind, dir: c.kind === 'shared' ? SHARED_DIR : '/home/ann/.config/claude-tokens' })
  })
}

const synced: { name: string; given?: (d: Disk, u: User) => void; kind: 'shared' | 'personal' }[] = [
  { name: 'set up by its owner', kind: 'shared' },
  { name: 'the person chose the personal one', given: (_, u) => void u.store.set(FOLDER_KEY, 'personal'), kind: 'personal' },
  { name: 'not set up', given: d => void d.files.delete(`${STATE_DIR}/`), kind: 'personal' },
]
for (const c of synced) {
  test(`/keys-sync, before the first keys.json, fills the ${c.kind} folder: ${c.name}`, async () => {
    const d = diskOf(null)
    const ann = userOf('ann', 101, 's-ann')
    c.given?.(d, ann)
    expect((await syncFolder(as(d, ann))).kind).toBe(c.kind)
  })
}

test('a press on the folder button goes from the chosen personal folder back to the shared one', async () => {
  const d = diskOf()
  const ann = userOf('ann', 101, 's-ann')
  ann.store.set(FOLDER_KEY, 'personal')
  expect((await switchFolder(as(d, ann))).kind).toBe('shared')
  expect((await folderOf(as(d, ann))).kind).toBe('shared') // the next process stays there
})

test('a live session: this user and host by /proc; another user by its at only (a hidden pid is never removed); the lease renews; a paused session takes its key again', async () => {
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
