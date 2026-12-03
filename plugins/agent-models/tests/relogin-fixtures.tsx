import type { EngineInterface } from 'claude-code'

import { resetAuto, markProcessStart, setAutoInteractive } from '../hooks/auto-restart'
import { resetKeysProcess } from '../hooks/keys'
import { resetKeysStore, SHARED_WRITE } from '../hooks/keys-store'
import { resetPlatform } from '../hooks/platform'
import { detectStarter, setRestartBusy, setRestartInteractive } from '../hooks/restart'

// The world under relogin (1.16.0, research/PLAN_agent_models_1_16_0.md): a fake `$` over a small file system and store, with the
// starter (pid 777) as this Claude's parent, two keys, the usage endpoint and the model endpoint. Not a test file: it adds no test child.

export const HOME = '/home/u'
export const RUN = '0123456789abcdef'
export const SID = 'sess-l'
export const OLD_RUN = '1111111111111111' // the run id of the launch before (AGENT_MODELS_PREV_RUN of a restart)
export const KEYS_FILE = `${HOME}/.config/claude-tokens/keys.json`
export const SHARED_DIR = '/home/claude-keys'
export const MARKER = `/run/user/1000/agent-models/restart/${RUN}.json`
export const STARTER_START = '5555'
export const ACCOUNT = 'o@org.example'

/** A `/proc/<pid>/stat` text: the parent and the start time (field 22), a name with a space in it. */
export const statOf = (pid: number, ppid: number, start: string): string => `${pid} (claude code) S ${ppid} ${'1 '.repeat(17)}${start} 20 21`

export type World = {
  env: Map<string, string>
  files: Map<string, string>
  store: Map<string, unknown>
  toasts: string[]
  commands: string[]
  atExit: unknown[] // the session's entry at the moment of each exit
  ps: string
  now: number
  agents: { status: string }[]
  promptTexts: string[] // the answers of prompt.read, one per call (then empty)
  refuseExit: boolean
  failWrite: (path: string) => boolean
  limitsFetches: number
  limitsLeft: { fiveHour: number; week: number }
  turns: number
  statSizes?: Record<string, number> // a size `fs.stat` reports for a path, whatever its text
  onPrompt?: () => void // called at each read of the prompt box (the last check of a restart path)
}

const KEYS = [{ label: 'k1', account: 'a@x', token: 'tok-one' }, { label: 'k4', account: 'b@x', token: 'tok-four' }]

export const worldOf = (extra: Partial<World> = {}): World => ({
  env: new Map([['HOME', HOME], ['XDG_RUNTIME_DIR', '/run/user/1000'], ['AGENT_MODELS_RUN', RUN], ['AGENT_MODELS_RUN_PID', '777']]),
  files: new Map([
    ['/proc/4242/stat', statOf(4242, 777, '4242s')],
    ['/proc/777/stat', statOf(777, 1, STARTER_START)],
    [KEYS_FILE, JSON.stringify(KEYS)],
  ]),
  store: new Map<string, unknown>([['keys/mode/sess-l', { pick: null, auto: false }]]),
  toasts: [],
  commands: [],
  atExit: [],
  ps: '',
  now: 10_000_000,
  agents: [],
  promptTexts: [],
  refuseExit: false,
  failWrite: () => false,
  limitsFetches: 0,
  limitsLeft: { fiveHour: 80, week: 80 },
  turns: 3,
  ...extra,
})

/** The shared folder in use: its keys file, so the folder check passes (the writes go through the fake `sh`). */
export const useShared = (w: World): void => {
  w.files.set(`${SHARED_DIR}/keys.json`, JSON.stringify(KEYS))
}

/** A reading of a key: `used` percent of the 5-hour window, taken now. */
export const reading = (w: World, label: string, used: number): void => {
  w.store.set(`keys/reading/${label}`, { at: w.now, fiveHour: { used } })
}

const answerOf = (url: string, w: World) => {
  if (url.endsWith('/api/oauth/usage')) {
    w.limitsFetches += 1
    const body = { five_hour: { utilization: 100 - w.limitsLeft.fiveHour, resets_at: '2030-01-01T00:00:00Z' }, seven_day: { utilization: 100 - w.limitsLeft.week, resets_at: '2030-01-02T00:00:00Z' } }
    return { status: 200, ok: true, headers: {}, text: JSON.stringify(body) }
  }
  return { status: 200, ok: true, headers: { 'anthropic-ratelimit-unified-5h-utilization': '0.1' }, text: '{}' }
}

export const modOf = (w: World): EngineInterface => {
  const state = new Map<string, { value: unknown; version: number }>([['account', { value: { kind: 'signed-in', email: ACCOUNT, readAt: 1 }, version: 1 }]])
  const listing = (dir: string) => [...w.files.keys()].filter(p => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/')).map(p => ({ name: p.slice(dir.length + 1), mtimeMs: 1 }))
  const fake = {
    plugin: { root: '/plugin' },
    session: {
      id: async () => SID,
      root: async () => '/work/repo',
      turns: async () => w.turns,
      info: async () => ({ platform: 'linux', state: { status: 'idle' }, transcriptPath: '/t.jsonl' }),
      authorize: async () => ({ handle: 'h' }),
    },
    process: {
      hookEnv: async () => ({ CLAUDE_PID: '4242' }),
      run: async (argv: string[], init?: { stdin?: string }) => {
        if (argv[0] === 'ps') return { exitCode: w.ps === '' ? 1 : 0, stdout: w.ps, stderr: '' }
        if (argv[0] === 'sh' && argv[2] === SHARED_WRITE) {
          w.files.set(argv[4] ?? '', init?.stdin ?? '')
          return { exitCode: 0, stdout: '', stderr: '' }
        }
        if (argv[0] === 'rm') {
          w.files.delete(argv[3] ?? '')
          return { exitCode: 0, stdout: '', stderr: '' }
        }
        return Promise.reject(new Error(`unexpected ${argv[0]}`))
      },
    },
    env: { get: async (n: string) => w.env.get(n), set: async (n: string, v: string | undefined) => void (v === undefined ? w.env.delete(n) : w.env.set(n, v)) },
    clock: { now: async () => w.now, sleep: async () => undefined, after: () => ({ cancel: () => undefined }) },
    ui: { toast: (text: string) => void w.toasts.push(text) },
    agent: { list: async () => w.agents },
    prompt: {
      read: async () => {
        w.onPrompt?.()
        return { text: w.promptTexts.shift() ?? '', cursor: 0 }
      },
      submit: async () => undefined,
    },
    command: {
      run: async ({ command }: { command: string }) => {
        if (w.refuseExit) throw new Error('the exit was refused')
        w.commands.push(command)
        w.atExit.push(w.store.get(`keys/session/${SID}`))
      },
    },
    store: { get: async (k: string) => w.store.get(k), set: async (k: string, v: unknown) => void w.store.set(k, JSON.parse(JSON.stringify(v)) as unknown), delete: async (k: string) => void w.store.delete(k), keys: async () => [...w.store.keys()] },
    http: { fetch: async (url: string) => answerOf(url, w) },
    fs: {
      read: async (p: string, o?: { offset?: number; length?: number }) => {
        if (!w.files.has(p)) return Promise.reject(new Error('ENOENT: no such file'))
        const text = w.files.get(p) as string
        return o?.length === undefined ? text : text.slice(o.offset ?? 0, (o.offset ?? 0) + o.length)
      },
      write: async (p: string, text: string) => {
        if (w.failWrite(p)) throw new Error('the write was refused')
        w.files.set(p, text)
      },
      stat: async (p: string) => (w.files.has(p) ? { kind: 'file', size: w.statSizes?.[p] ?? (w.files.get(p) as string).length, mtimeMs: 1, isLink: false } : Promise.reject(new Error('ENOENT'))),
      exists: async (p: string) => w.files.has(p),
      list: async (dir: string) => listing(dir),
    },
    state: {
      get: async (ref: { key: string }) => state.get(ref.key) ?? { value: undefined, version: 0 },
      set: async (ref: { key: string }, value: unknown) => {
        const cur = state.get(ref.key) ?? { value: undefined, version: 0 }
        state.set(ref.key, { value, version: cur.version + 1 })
        return { isSet: true, version: cur.version + 1 }
      },
    },
  }
  return fake as unknown as EngineInterface
}

/** A new process over the world: every module's caches start over; the starter is detected; the process start is `w.now`. */
export const fresh = async (w: World): Promise<EngineInterface> => {
  resetAuto()
  resetPlatform()
  resetKeysStore()
  resetKeysProcess()
  setRestartBusy(false)
  setRestartInteractive(true)
  setAutoInteractive(true)
  const $ = modOf(w)
  markProcessStart(w.now)
  await detectStarter($)
  return $
}

/** The world of a session logged in with key k4 by the starter (a restart that came back on it). */
export const keyLoginWorld = (extra: Partial<World> = {}): World => {
  const w = worldOf(extra)
  w.env.set('AGENT_MODELS_RESUMED', SID)
  w.env.set('AGENT_MODELS_LOGIN_KEY', 'k4')
  w.env.set('CLAUDE_CODE_OAUTH_TOKEN', 'x') // the starter's own export of the key's token: its presence is no claude-as
  return w
}

export const sessionEntry = (w: World): { pid?: number; pidStart?: string; key?: string } | undefined => w.store.get(`keys/session/${SID}`) as { pid?: number; pidStart?: string; key?: string } | undefined
export const markerOf = (w: World): Record<string, unknown> => JSON.parse(w.files.get(MARKER) ?? '{}') as Record<string, unknown>
