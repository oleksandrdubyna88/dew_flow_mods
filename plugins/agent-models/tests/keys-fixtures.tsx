import type { EngineInterface, On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

// The world under the long-lived keys (1.11.0, hooks/keys.tsx): the shared store, the keys file, the session id, the pid and
// /proc, the clock, and the API that answers a model request by its Authorization header. Not a test file: it adds no test child.

export const HOME = '/h'
export const KEYS_PATH = `${HOME}/.config/claude-tokens/keys.json`
export const MODEL_URL = 'https://api.anthropic.com/v1/messages?beta=true'
export const KEYS = [
  { label: 'k1', account: 'one@example.com', token: 'tok-one' },
  { label: 'k2', account: 'two@example.com', token: 'tok-two' },
  { label: 'k3', account: 'three@example.com', token: 'tok-three' },
]

export type Api = { status: number; headers?: Record<string, string> } | Promise<{ status: number; headers?: Record<string, string> }>
export type KeysWorld = {
  store: Map<string, unknown>
  keysText: string | undefined // undefined: no keys file
  keysMtime: number
  sid: string
  pid: number
  procs: Map<number, string> // pid -> start time; a pid not here is dead
  now: number
  api: (token: string, isProbe: boolean) => Api // by the Bearer token; isProbe: the mod's own request
  sent: { token: string; isProbe: boolean }[] // the Bearer of every request that reached the API
  toasts: string[]
  failGet?: (key: string) => string | undefined // a store.get refused with this reason
  ownUnheld?: boolean // 1.15.6: the engine refuses `$.fs` on this process's own /proc entry (Claude Code 2.1.334); `cat` reads it
  cats?: string[][] // the argv of every `cat` the mod ran
}

/** Headers of a key's reading: utilization as 0..1, resets as epoch seconds. */
export const reading = (fiveHour: number, sevenDay: number, extra: Record<string, string> = {}): Record<string, string> => ({
  'anthropic-ratelimit-unified-5h-utilization': String(fiveHour),
  'anthropic-ratelimit-unified-5h-reset': '2000000000',
  'anthropic-ratelimit-unified-7d-utilization': String(sevenDay),
  'anthropic-ratelimit-unified-7d-reset': '2000600000',
  'anthropic-ratelimit-unified-status': 'allowed',
  ...extra,
})
export const LIMIT = {
  'anthropic-ratelimit-unified-status': 'rejected',
  'anthropic-ratelimit-unified-representative-claim': 'seven_day',
  'anthropic-ratelimit-unified-7d-reset': '2000600000',
  'anthropic-ratelimit-unified-7d-utilization': '1',
}

export const UNHELD = (path: string) => `agent-models: $.fs.read(${path}) failed: UNHELD` // the 2.1.334 engine's message

const stat = (start: string) => `100 (claude code) S 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 ${start} 20 21` // field 22 is the start time

let worlds = 0
export const keysWorld = (on: On, o: Partial<KeysWorld> = {}): KeysWorld => {
  const w: KeysWorld = {
    store: new Map(),
    keysText: JSON.stringify(KEYS),
    keysMtime: (worlds += 1), // each world its own file time: the mod caches the keys file by it
    sid: 'sess-1',
    pid: 100,
    procs: new Map([[100, '5000']]),
    now: 1_900_000_000_000,
    api: () => ({ status: 200, headers: reading(0.1, 0.2) }),
    sent: [],
    toasts: [],
    ...o,
  }
  on('agent.list', () => ({ value: [] }))
  on('session.id', () => ({ value: w.sid }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PID: String(w.pid) } })) // the engine puts no HOME there
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? HOME : undefined }))
  on('clock.now', () => ({ value: w.now }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('fs.stat', (_, e) => (e.path === KEYS_PATH && w.keysText !== undefined ? { value: { kind: 'file', size: w.keysText.length, mtimeMs: w.keysMtime, isLink: false } } : { deny: 'ENOENT' }))
  on('fs.read', (_, e) => {
    if (e.path === KEYS_PATH && w.keysText !== undefined) return { value: w.keysText }
    if (w.ownUnheld === true && e.path === `/proc/${w.pid}/stat`) return { deny: UNHELD(e.path) }
    const m = /^\/proc\/(\d+)\/stat$/.exec(e.path)
    const start = m === null ? undefined : w.procs.get(Number(m[1]))
    if (start === 'EACCES') return { deny: 'EACCES: permission denied' } // a read error that is not a missing process
    return start === undefined ? { deny: 'ENOENT' } : { value: stat(start) }
  })
  on('store.get', (_, e) => {
    const refused = w.failGet?.(e.key)
    return refused === undefined ? { value: w.store.get(e.key) } : { deny: refused }
  })
  on('store.set', (_, e) => {
    w.store.set(e.key, JSON.parse(JSON.stringify(e.value)) as unknown)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    w.store.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...w.store.keys()] }))
  on('http.fetch', async (_, e) => apiAnswer(w, e.init))
  return w
}

type Init = { headers?: Record<string, string>; body?: unknown } | undefined

/** The API: it answers by the Bearer token and records every request that reached it. */
export const apiAnswer = async (w: KeysWorld, init: Init) => {
  const auth = Object.entries(init?.headers ?? {}).find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? ''
  const token = auth.replace(/^Bearer /, '')
  const isProbe = typeof init?.body === 'string' && /"max_tokens":1[,}]/.test(init.body)
  w.sent.push({ token, isProbe })
  const a = await w.api(token, isProbe)
  return { value: { status: a.status, ok: a.status === 200, headers: a.headers ?? {}, text: '{}' } }
}

/**
 * The mod's `$` for a direct call of the hook body. The pinned kit's engine `$` has no `store`, `session`, `fs` or `http` nouns,
 * so the hook body runs on this small `$` over the same world: the calls `keysFetch` makes, and `state` for its atom (read and
 * update with `ifVersion`). The hook's own wiring in register.tsx is one line; the list and the account line are drawn through the
 * real band.
 */
export const modOf = (_$: Engine, w: KeysWorld): EngineInterface => {
  const deny = (reason: string) => Promise.reject(new Error(reason))
  const state = new Map<string, { value: unknown; version: number }>()
  const fake = {
    session: { id: async () => w.sid },
    process: {
      hookEnv: async () => ({ CLAUDE_PID: String(w.pid) }),
      run: async (argv: string[]) => {
        const m = argv[0] === 'cat' && argv.length === 2 ? /^\/proc\/(\d+)\/stat$/.exec(argv[1] ?? '') : null
        if (m === null) return deny(`no fake for ${argv.join(' ')}`)
        ;(w.cats ??= []).push(argv)
        const start = w.procs.get(Number(m[1]))
        return start === undefined ? { exitCode: 1, stdout: '', stderr: `cat: ${argv[1]}: No such file or directory\n` } : { exitCode: 0, stdout: stat(start), stderr: '' }
      },
    },
    env: { get: async (name: string) => (name === 'HOME' ? HOME : undefined) },
    clock: { now: async () => w.now, sleep: () => new Promise<void>(() => undefined) },
    ui: { toast: (text: string) => void w.toasts.push(text) },
    fs: {
      stat: async (path: string) => (path === KEYS_PATH && w.keysText !== undefined ? { kind: 'file', size: w.keysText.length, mtimeMs: w.keysMtime, isLink: false } : deny('ENOENT')),
      read: async (path: string) => {
        if (path === KEYS_PATH && w.keysText !== undefined) return w.keysText
        if (w.ownUnheld === true && path === `/proc/${w.pid}/stat`) return deny(UNHELD(path))
        const m = /^\/proc\/(\d+)\/stat$/.exec(path)
        const start = m === null ? undefined : w.procs.get(Number(m[1]))
        if (start === 'EACCES') return deny('EACCES: permission denied')
        return start === undefined ? deny('ENOENT') : stat(start)
      },
    },
    store: {
      get: async (key: string) => {
        const refused = w.failGet?.(key)
        return refused === undefined ? w.store.get(key) : deny(refused)
      },
      set: async (key: string, value: unknown) => void w.store.set(key, JSON.parse(JSON.stringify(value)) as unknown),
      delete: async (key: string) => void w.store.delete(key),
      keys: async () => [...w.store.keys()],
    },
    http: { fetch: async (_url: string, init: Init) => (await apiAnswer(w, init)).value },
    state: {
      get: async (ref: { key: string }) => state.get(ref.key) ?? { value: undefined, version: 0 },
      set: async (ref: { key: string }, value: unknown, options?: { ifVersion?: number }) => {
        const cur = state.get(ref.key) ?? { value: undefined, version: 0 }
        if (options?.ifVersion !== undefined && options.ifVersion !== cur.version) return { isSet: false, version: cur.version }
        state.set(ref.key, { value, version: cur.version + 1 })
        return { isSet: true, version: cur.version + 1 }
      },
    },
  }
  return fake as unknown as EngineInterface
}

/** An engine model request, with the base login's credential as the engine has it (redacted for hooks). */
export const engineRequest = { method: 'POST', headers: { authorization: '[redacted]', 'anthropic-beta': 'oauth-2025-04-20,other-beta', 'content-type': 'application/json' }, body: '{"model":"x","max_tokens":100}' }

export const mode = (w: KeysWorld, pick: string | null, auto: boolean, sid = w.sid) => w.store.set(`keys/mode/${sid}`, { pick, auto })
export const entry = (w: KeysWorld, sid: string, key: string, pid: number, start = '7000') => {
  w.procs.set(pid, start)
  w.store.set(`keys/session/${sid}`, { pid, pidStart: start, key, at: w.now })
}
export const outOf = (w: KeysWorld, label: string) => (w.store.get(`keys/reading/${label}`) as { out?: { reason: string; until?: number } } | undefined)?.out
export const used = (w: KeysWorld, label: string) => (w.store.get(`keys/reading/${label}`) as { sevenDay?: { used: number } } | undefined)?.sevenDay?.used
export const sessionKey = (w: KeysWorld, sid: string) => (w.store.get(`keys/session/${sid}`) as { key?: string } | undefined)?.key
export const spin = async () => {
  for (let i = 0; i < 300; i += 1) await Promise.resolve()
}
