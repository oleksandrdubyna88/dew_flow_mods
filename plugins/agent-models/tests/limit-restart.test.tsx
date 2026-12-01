// L1-L3 (1.15.1, research/PLAN_agent_models_1_15_1.md, design L): Claude's own limit of the normal login stops a prompt before any model
// request; a session on keys with the starter restarts on a key as its login and goes on by itself. A fake `$` (the test kit's
// engine `$` has no store, fs, session, process or prompt nouns, so the fake is cast to EngineInterface as in restart.test.tsx).
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { LIMIT_KEY_NONE, LIMIT_MOVE_NOTE, LIMIT_NO_STARTER, LIMIT_RESTART_NOTE, LIMIT_WAITS_NOTE, LOW_MOVE_NOTE, autoTick, isLimitStopSignal, lastLimitEntry, limitStop, noteStop, noteToolUse, noteTurnEnd, noteTurnStart, resetAuto, scanLimit } from '../hooks/auto-restart'
import { keysTick, noteKeysTurn, resetKeysProcess, startKeysTurn } from '../hooks/keys'
import { resetKeysStore } from '../hooks/keys-store'
import { PS_UTF8, resetPlatform } from '../hooks/platform'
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
  platform: string
  winKids: { pid: string; age: number; args: string; name: string }[]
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
  platform: 'linux',
  winKids: [],
  ...extra,
})

const modOf = (w: World): EngineInterface => {
  const state = new Map<string, { value: unknown; version: number }>()
  const fake = {
    plugin: { root: '/plugin' },
    session: { id: async () => 'sess-l', root: async () => '/work/repo', turns: async () => 3, info: async () => ({ platform: w.platform, state: { status: 'idle' }, transcriptPath: '/t.jsonl' }) },
    process: {
      hookEnv: async () => ({ CLAUDE_PID: '4242' }),
      run: async (argv: string[]) =>
        argv[0] === 'ps'
          ? { exitCode: w.ps === '' ? 1 : 0, stdout: w.ps, stderr: '' }
          : /powershell/i.test(argv[0] ?? '')
            ? { exitCode: 0, stdout: JSON.stringify({ me: '1', kids: w.winKids, parent: '777', start: 's-1' }), stderr: '' } // Windows: the process check and the children
            : Promise.reject(new Error(`unexpected ${argv[0]}`)),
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

test('L3 after a limit move to a key: the variables leave, "restored on key" is told, the continue prompt is sent once; at that key\'s limit it moves on to another key', async () => {
  const w = worldOf()
  w.env.set('AGENT_MODELS_RESUMED', 'sess-l')
  w.env.set('AGENT_MODELS_LOGIN_KEY', 'k4')
  w.env.set('AGENT_MODELS_GO_ON', '1')
  const $ = await fresh(w)
  expect(w.env.has('AGENT_MODELS_LOGIN_KEY')).toBe(false)
  expect(w.env.has('AGENT_MODELS_GO_ON')).toBe(false)
  expect((await currentRestart($)).run).toMatchObject({ run: RUN, loginKey: 'k4' })
  expect(w.toasts.some(t => /restored in repo on key k4$/.test(t))).toBe(true)
  await new Promise<void>(r => void Promise.resolve().then(() => r()))
  expect(w.submits).toEqual([CONTINUE_TEXT])
  await limitStop($, false, w.now + 3_600_000)
  expect(w.commands).toEqual(['exit']) // R2: the picked key k4 is never chosen again
  expect(JSON.parse(w.files.get(MARKER) ?? '{}')).toMatchObject({ login: 'k1', goOn: true })
  expect(w.toasts).toContain(LIMIT_MOVE_NOTE('k4', 'k1'))
  expect((w.store.get('keys/reading/k4') as { out?: { until?: number } } | undefined)?.out?.until).toBe(w.now + 3_600_000) // R1: out until the transcript's reset
})

test('R1 a key login at its limit with no other key: no key left is told and nothing ends; with no reset known the key is out for an hour', async () => {
  const w = worldOf()
  w.files.set(KEYS_FILE, JSON.stringify([{ label: 'k4', account: 'b@x', token: 'tok-four' }]))
  w.env.set('AGENT_MODELS_RESUMED', 'sess-l')
  w.env.set('AGENT_MODELS_LOGIN_KEY', 'k4')
  const $ = await fresh(w)
  await limitStop($)
  expect(w.commands).toEqual([])
  expect(w.toasts.some(x => x.startsWith(`agent-models: ${LIMIT_KEY_NONE('k4', '')}`.slice(0, 40)))).toBe(true)
  expect((w.store.get('keys/reading/k4') as { out?: { until?: number } } | undefined)?.out?.until).toBe(w.now + 3_600_000)
})

test('R2 a restart on a key with no goOn (a version or 5% restart): restored on key, no continue prompt; the session holds the key (S1)', async () => {
  const w = worldOf()
  w.env.set('AGENT_MODELS_RESUMED', 'sess-l')
  w.env.set('AGENT_MODELS_LOGIN_KEY', 'k4')
  const $ = await fresh(w)
  for (let i = 0; i < 50; i += 1) await Promise.resolve()
  expect(w.submits).toEqual([])
  expect(w.toasts.some(x => /on key k4$/.test(x))).toBe(true)
  expect(w.store.get('keys/session/sess-l')).toMatchObject({ key: 'k4' })
  w.store.delete('keys/session/sess-l') // a lapse: the tick takes it again
  for (let i = 0; i < 30; i += 1) await keysTick($)
  expect(w.store.get('keys/session/sess-l')).toMatchObject({ key: 'k4' })
})

test('L4 the signal: rate_limit, the last answer not the keys\' own 429, and the text naming a usage limit', () => {
  expect(isLimitStopSignal('rate_limit', 'none', "You've hit your 5-hour limit · resets 11:40am (UTC)")).toBe(true)
  expect(isLimitStopSignal('rate_limit', 200, 'Usage limit reached')).toBe(true) // mid-turn: the last answer was a 200
  expect(isLimitStopSignal('rate_limit', 429, "You've hit your 5-hour limit")).toBe(false) // the keys' own 429: the keys handle it
  expect(isLimitStopSignal('rate_limit', 'none', 'the model is turned off for your organization')).toBe(false) // another rate_limit
  expect(isLimitStopSignal('overloaded', 'none', 'usage limit')).toBe(false)
})

test('L5 a background-type tool since the last list holds a limit restart until the next Stop', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  await noteStop($, { background_tasks: [], session_crons: [] })
  noteToolUse('CronCreate', {}, w.now)
  await limitStop($)
  expect(w.commands).toEqual([])
  await noteStop($, { background_tasks: [], session_crons: [] })
  await limitStop($, true) // the waiting one goes now
  expect(w.commands).toEqual(['exit'])
})

const limitLine = (at: number, extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), isApiErrorMessage: true, error: 'rate_limit', apiError: 'usage_limit_reached', quotaLimits: { resetsAt: 20_000, rateLimitType: 'five_hour' }, ...extra })

test('T1 the transcript\'s limit entry: the last assistant entry of the turn with usage_limit_reached; another entry, a sidechain or an older turn is not', () => {
  const now = 10_000_000
  expect(lastLimitEntry([JSON.stringify({ type: 'user', timestamp: new Date(now).toISOString() }), limitLine(now)].join('\n'), now)).toEqual({ resetsAt: 20_000_000 })
  expect(lastLimitEntry(limitLine(now, { quotaLimits: undefined }), now)).toEqual({})
  expect(lastLimitEntry(JSON.stringify({ type: 'assistant', timestamp: new Date(now).toISOString(), message: { content: [] } }), now)).toBeNull()
  expect(lastLimitEntry(limitLine(now - 60_000), now)).toBeUndefined() // an earlier turn's
  expect(lastLimitEntry(limitLine(now, { isSidechain: true }), now)).toBeUndefined()
  expect(lastLimitEntry('{"type":"assi', now)).toBeUndefined()
})

test('T2 a main turn that did not answer and whose transcript holds the limit entry restarts on a key (no StopFailure needed)', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  await noteTurnStart($)
  w.files.set('/t.jsonl', limitLine(w.now) + '\n')
  await scanLimit($)
  expect(w.commands).toEqual(['exit'])
  expect(JSON.parse(w.files.get(MARKER) ?? '{}')).toMatchObject({ login: 'k4', goOn: true })
})

test('O1 no Stop list in this process (the guard): a cron made holds the limit restart; an MCP call alone does not', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  noteToolUse('mcp__jira__get', {}, w.now)
  noteToolUse('CronCreate', {}, w.now)
  await limitStop($)
  expect(w.commands).toEqual([])
  expect(w.toasts).toContain(`agent-models: ${LIMIT_WAITS_NOTE('a cron was made in this session (it may fire)')}`)
  const v = worldOf()
  const $v = await fresh(v)
  noteToolUse('mcp__jira__get', {}, v.now)
  noteToolUse('ScheduleWakeup', { delaySeconds: 60 }, v.now - 200_000) // its time is past
  await limitStop($v)
  expect(v.commands).toEqual(['exit'])
})

const lowWorld = (isAuto: boolean) => {
  const w = worldOf()
  w.env.set('AGENT_MODELS_LOGIN_KEY', 'k4')
  w.store.set('keys/mode/sess-l', { pick: null, auto: isAuto })
  w.store.set('keys/reading/k4', { at: w.now, fiveHour: { used: 97 } })
  w.store.set('keys/reading/k1', { at: w.now, fiveHour: { used: 10 } })
  return w
}

test('F2 a hidden key login under 5% left moves to a key with 5% or more when quiet, only with auto on, with no continue prompt', async () => {
  for (const isAuto of [true, false]) {
    const w = lowWorld(isAuto)
    const $ = await fresh(w)
    startKeysTurn('t1')
    await noteKeysTurn($, { turnId: 't1', reason: 'answer', usage: {} }) // an answer with no request seen: the guard hides them
    noteTurnEnd(w.now - 200_000)
    for (let i = 0; i < 300; i += 1) await autoTick($, undefined)
    if (isAuto) {
      expect(w.commands).toEqual(['exit'])
      const marker = JSON.parse(w.files.get(MARKER) ?? '{}') as Record<string, unknown>
      expect(marker).toMatchObject({ login: 'k1' })
      expect(marker.goOn).toBeUndefined()
      expect(w.toasts).toContain(LOW_MOVE_NOTE('k4', 'k1'))
    } else expect(w.commands).toEqual([])
  }
})

test('T3 a limit in the middle of a turn: the turn\'s earlier entry is last at its end, the limit entry comes a tick later', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  await noteTurnStart($)
  const toolUse = JSON.stringify({ type: 'assistant', timestamp: new Date(w.now).toISOString(), message: { content: [{ type: 'tool_use' }] } })
  w.files.set('/t.jsonl', toolUse + '\n')
  await scanLimit($)
  expect(w.commands).toEqual([])
  w.files.set('/t.jsonl', [toolUse, JSON.stringify({ type: 'user', timestamp: new Date(w.now).toISOString() }), limitLine(w.now)].join('\n') + '\n')
  await autoTick($, undefined)
  expect(w.commands).toEqual(['exit'])
})

test('W2 on Windows a key login at its limit moves to another key too (the marker under LOCALAPPDATA)', async () => {
  const w = worldOf()
  w.env.set('AGENT_MODELS_RESUMED', 'sess-l')
  w.env.set('AGENT_MODELS_LOGIN_KEY', 'k4')
  const $ = await fresh(w) // the starter is found on the Linux path; then the session is a Windows one
  toWindows(w)
  await limitStop($, false, w.now + 3_600_000)
  expect(w.commands).toEqual(['exit'])
  expect(JSON.parse(w.files.get(WIN_MARKER) ?? '{}')).toMatchObject({ login: 'k1', goOn: true })
})

const toWindows = (w: World) => {
  w.platform = 'windows'
  w.env.set('LOCALAPPDATA', 'C:\\Users\\u\\AppData\\Local')
  resetPlatform()
}
const WIN_MARKER = `C:/Users/u/AppData/Local/agent-models/restart/${RUN}.json`

test('W1 on Windows the normal login at its limit restarts on a key; the mod\'s own PowerShell child is no background work, a person\'s is', async () => {
  const w = worldOf()
  const $ = await fresh(w)
  toWindows(w)
  w.winKids = [{ pid: '50', age: 1, args: `"C:\\Windows\\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "${PS_UTF8}Get-Acl x"`, name: 'powershell.exe' }]
  await limitStop($)
  expect(w.commands).toEqual(['exit'])
  expect(JSON.parse(w.files.get(WIN_MARKER) ?? '{}')).toMatchObject({ login: 'k4', goOn: true })
  const busy = worldOf()
  const $b = await fresh(busy)
  toWindows(busy)
  busy.winKids = [{ pid: '51', age: 1, args: `powershell.exe -Command "${PS_UTF8}Start-Sleep 999"`, name: 'powershell.exe' }] // a person's, with the same UTF-8 line
  await limitStop($b)
  expect(busy.commands).toEqual([])
})

test('W3 on Windows a hidden key login under 5% left moves when quiet (auto on)', async () => {
  const w = lowWorld(true)
  const $ = await fresh(w)
  toWindows(w)
  startKeysTurn('t1')
  await noteKeysTurn($, { turnId: 't1', reason: 'answer', usage: {} })
  noteTurnEnd(w.now - 200_000)
  for (let i = 0; i < 300; i += 1) await autoTick($, undefined)
  expect(w.commands).toEqual(['exit'])
  expect(JSON.parse(w.files.get(WIN_MARKER) ?? '{}')).toMatchObject({ login: 'k1' })
})
