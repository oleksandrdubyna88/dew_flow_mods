// L1-L3 (1.15.1, todo/PLAN_agent_models_1_15_1.md, design L): Claude's own limit of the normal login stops a prompt before any model
// request; a session on keys with the starter restarts on a key as its login and goes on by itself. A fake `$` (the test kit's
// engine `$` has no store, fs, session, process or prompt nouns, so the fake is cast to EngineInterface as in restart.test.tsx).
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { LIMIT_NO_STARTER, LIMIT_ON_KEY, LIMIT_RESTART_NOTE, LIMIT_WAITS_NOTE, PROMPT_KEY, isLimitDrop, isLimitStopSignal, limitStop, noteStop, resetAuto } from '../hooks/auto-restart'
import { resetKeysProcess } from '../hooks/keys'
import { resetKeysStore } from '../hooks/keys-store'
import { resetPlatform } from '../hooks/platform'
import { CONTINUE_TEXT, currentRestart, detectStarter, setRestartBusy } from '../hooks/restart'

const HOME = '/home/u'
const RUN = '0123456789abcdef'
const KEYS_FILE = `${HOME}/.config/claude-tokens/keys.json`
const MARKER = `/run/user/1000/agent-models/restart/${RUN}.json`
const stat = (ppid: number) => `4242 (claude) S ${ppid} 4242 4242 0 -1 4194560 0 0 0 0 0 0 0 0 0 0 0 7000 20 21`

type World = {
  env: Map<string, string>
  files: Map<string, string>
  store: Map<string, unknown>
  toasts: string[]
  commands: string[]
  submits: string[]
  ps: string
  now: number
}

const worldOf = (extra: Partial<World> = {}): World => ({
  env: new Map([['HOME', HOME], ['XDG_RUNTIME_DIR', '/run/user/1000'], ['AGENT_MODELS_RUN', RUN], ['AGENT_MODELS_RUN_PID', '777']]),
  files: new Map([
    ['/proc/4242/stat', stat(777)],
    [KEYS_FILE, JSON.stringify([{ label: 'k1', account: 'a@x', token: 'tok-one' }, { label: 'k4', account: 'b@x', token: 'tok-four' }])],
  ]),
  store: new Map([['keys/mode/sess-l', { pick: 'k4', auto: false }]]),
  toasts: [],
  commands: [],
  submits: [],
  ps: '',
  now: 10_000_000,
  ...extra,
})

const modOf = (w: World): EngineInterface => {
  const state = new Map<string, { value: unknown; version: number }>()
  const fake = {
    plugin: { root: '/plugin' },
    session: { id: async () => 'sess-l', root: async () => '/work/repo', turns: async () => 3, info: async () => ({ platform: 'linux', state: { status: 'idle' } }) },
    process: {
      hookEnv: async () => ({ CLAUDE_PID: '4242' }),
      run: async (argv: string[]) => (argv[0] === 'ps' ? { exitCode: w.ps === '' ? 1 : 0, stdout: w.ps, stderr: '' } : Promise.reject(new Error(`unexpected ${argv[0]}`))),
    },
    env: { get: async (n: string) => w.env.get(n), set: async (n: string, v: string | undefined) => void (v === undefined ? w.env.delete(n) : w.env.set(n, v)) },
    clock: { now: async () => w.now, sleep: async () => undefined },
    ui: { toast: (text: string) => void w.toasts.push(text) },
    agent: { list: async () => [] },
    prompt: { read: async () => ({ text: '', cursor: 0 }), submit: async ({ text }: { text: string }) => void w.submits.push(text) },
    command: { run: async ({ command }: { command: string }) => void w.commands.push(command) },
    store: { get: async (k: string) => w.store.get(k), set: async (k: string, v: unknown) => void w.store.set(k, JSON.parse(JSON.stringify(v)) as unknown), delete: async (k: string) => void w.store.delete(k), keys: async () => [...w.store.keys()] },
    fs: {
      read: async (p: string) => (w.files.has(p) ? (w.files.get(p) as string) : Promise.reject(new Error('ENOENT: no such file'))),
      write: async (p: string, text: string) => void w.files.set(p, text),
      stat: async (p: string) => (w.files.has(p) ? { kind: 'file', size: 1, mtimeMs: 1, isLink: false } : Promise.reject(new Error('ENOENT'))),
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

const fresh = async (w: World) => {
  resetAuto()
  resetPlatform()
  resetKeysStore()
  resetKeysProcess()
  setRestartBusy(false)
  const $ = modOf(w)
  await detectStarter($)
  return $
}

test('L1 Claude\'s own limit on a key session with the starter: the marker names the key and its file (no token), then exit', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  await limitStop($)
  expect(w.commands).toEqual(['exit'])
  const marker = JSON.parse(w.files.get(MARKER) ?? '{}') as Record<string, unknown>
  expect(marker).toMatchObject({ sessionId: 'sess-l', login: 'k4', keysFile: KEYS_FILE })
  expect(JSON.stringify(marker)).not.toContain('tok-')
  expect(w.toasts).toContain(LIMIT_RESTART_NOTE('k4'))
})

test('L1b it waits while a background command runs (and says so once); no starter, a normal session: nothing ends', async () => {
  const w = worldOf({ ps: '  950 30 /bin/bash -c source /home/u/.claude/shell-snapshots/snapshot-bash-1.sh && sleep 999\n' })
  const $ = await fresh(w)
  await limitStop($)
  await limitStop($)
  expect(w.commands).toEqual([])
  expect(w.toasts.filter(t => t === `agent-models: ${LIMIT_WAITS_NOTE('a background command runs')}`)).toHaveLength(1)
  const none = worldOf()
  none.env.delete('AGENT_MODELS_RUN')
  const $n = await fresh(none)
  await limitStop($n)
  expect(none.commands).toEqual([])
  expect(none.toasts).toContain(`agent-models: ${LIMIT_NO_STARTER}`)
  const normal = worldOf({ store: new Map([['keys/mode/sess-l', { pick: null, auto: false }]]) }) // the normal login chosen (2 keys and no choice would be auto by default)
  const $o = await fresh(normal)
  await limitStop($o)
  expect(normal.commands).toEqual([])
})

test('L2 a background task in the engine\'s last list holds it too', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  await noteStop($, { background_tasks: [{ id: 'b1' }], session_crons: [] })
  await limitStop($)
  expect(w.commands).toEqual([])
})

test('L3 after the restart on a key: the variable leaves, "restored on key" is told, the continue prompt is sent once; never a second limit restart', async () => {
  const w = worldOf()
  w.env.set('AGENT_MODELS_RESUMED', 'sess-l')
  w.env.set('AGENT_MODELS_LOGIN_KEY', 'k4')
  const $ = await fresh(w)
  expect(w.env.has('AGENT_MODELS_LOGIN_KEY')).toBe(false)
  expect((await currentRestart($)).run).toMatchObject({ run: RUN, loginKey: 'k4' })
  expect(w.toasts.some(t => /restored in repo on key k4$/.test(t))).toBe(true)
  await new Promise<void>(r => void Promise.resolve().then(() => r()))
  expect(w.submits).toEqual([CONTINUE_TEXT])
  await limitStop($)
  expect(w.commands).toEqual([])
  expect(w.toasts).toContain(`agent-models: ${LIMIT_ON_KEY}`)
})

test('L4 the signals: rate_limit with no model request in the turn, or a limit drop; a keyed 429 (a request went out) is not one', () => {
  expect(isLimitStopSignal('rate_limit', false)).toBe(true)
  expect(isLimitStopSignal('rate_limit', true)).toBe(false) // the mod sent it: a key's own 429, handled by the keys
  expect(isLimitStopSignal('rate_limit', undefined)).toBe(false) // no turn heard
  expect(isLimitStopSignal('overloaded', false)).toBe(false)
  expect(isLimitDrop("You've hit your 5-hour limit")).toBe(true)
  expect(isLimitDrop('a hook refused it')).toBe(false)
  expect(isLimitDrop(undefined)).toBe(false)
})

test('L5 a prompt the limit dropped is kept and sent after the restart instead of the continue text', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  await limitStop($, 'build the report')
  expect(w.store.get(PROMPT_KEY + 'sess-l')).toBe('build the report')
  const back = worldOf({ store: new Map([...w.store]) })
  back.env.set('AGENT_MODELS_RESUMED', 'sess-l')
  back.env.set('AGENT_MODELS_LOGIN_KEY', 'k4')
  await fresh(back)
  for (let i = 0; i < 50; i += 1) await Promise.resolve()
  expect(back.submits).toEqual(['build the report'])
  expect(back.store.get(PROMPT_KEY + 'sess-l')).toBeNull()
})
