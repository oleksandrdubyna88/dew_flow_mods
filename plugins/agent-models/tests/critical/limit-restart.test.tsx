// Claude's own limit of a login stops a prompt before any model request: a session on keys with the starter restarts on a key as its
// login and goes on by itself. Most tests call the steps on a fake `$`; two raise the engine's events, so the plugin's own hooks run.
import { expect, mock, test } from 'claude-code/testing'
import type { EngineInterface, On } from 'claude-code'

import { LIMIT_MOVE_NOTE, autoTick, isLimitStopSignal, lastLimitEntry, limitStop, noteStop, noteToolUse, noteTurnEnd, resetAuto } from '../../hooks/auto-restart'
import { LIMIT_KEYS_UNREAD, LIMIT_NOT_ON_KEYS, noteKeysTurn, resetKeysProcess, startKeysTurn } from '../../hooks/keys'
import { resetKeysStore } from '../../hooks/keys-store'
import { PS_UTF8, resetPlatform } from '../../hooks/platform'
import { CONTINUE_TEXT, currentRestart, detectStarter, setRestartBusy } from '../../hooks/restart'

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

/** The world under the plugin's registered hooks: the calls of the real `$` end in `w`. Returns the clock, which also drives the plugin's 2 s tick. */
const engineOver = (on: On, w: World) => {
  const clock = mock.clock(on, { now: w.now })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-l' }))
  on('session.root', () => ({ value: '/work/repo' }))
  on('session.turns', () => ({ value: 3 }))
  on('session.info', () => ({ value: { platform: w.platform, state: { status: 'idle' }, transcriptPath: '/t.jsonl' } as never }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PID: '4242' } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })) // `ps` ends 1: no child
  on('env.get', (_, e) => ({ value: w.env.get(e.name) }))
  on('env.set', () => ({ deny: 'the variables stay' })) // the plugin removes the starter's variables with it, and goes on without
  on('fs.stat', (_, e) => (w.files.has(e.path) ? { value: { kind: 'file', size: (w.files.get(e.path) as string).length, mtimeMs: 1, isLink: false } } : { deny: 'ENOENT' }))
  on('fs.read', (_, e) => (w.files.has(e.path) ? { value: w.files.get(e.path) as string } : { deny: 'ENOENT: no such file' }))
  on('fs.write', (_, e) => {
    w.files.set(e.path, e.text)
    return { value: undefined }
  })
  mock.store(on, Object.fromEntries(w.store))
  on('agent.list', () => ({ value: [] }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('ui.toast', () => ({ value: undefined }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('classic.StopFailure', () => ({}))
  on('command.run', (_, e) => {
    w.commands.push(e.command)
    return { text: '' }
  })
  return clock
}

test('a usage limit the engine reports as StopFailure: the marker names the key and its file (no token), then exit', async ($, on) => {
  const w = worldOf()
  const clock = engineOver(on, w)
  await $.session.start({ cwd: '/work/repo', surface: 'terminal', isInteractive: true })
  await clock.settle() // the starter is detected beside the start
  await $.classic.StopFailure({ error: 'rate_limit', last_assistant_message: "You've hit your 5-hour limit" })
  await clock.settle()
  expect(w.commands).toEqual(['exit'])
  const marker = JSON.parse(w.files.get(MARKER) ?? '{}') as Record<string, unknown>
  expect(marker).toMatchObject({ sessionId: 'sess-l', login: 'k4', keysFile: KEYS_FILE })
  expect(JSON.stringify(marker)).not.toContain('tok-')
})

const BACKGROUND = '  950 30 /bin/bash -c source /home/u/.claude/shell-snapshots/snapshot-bash-1.sh && sleep 999\n'
const limitStops: { name: string; world?: Partial<World>; before?: ($: EngineInterface, w: World) => unknown; isRestarted: boolean }[] = [
  { name: 'a background command runs', world: { ps: BACKGROUND }, isRestarted: false },
  { name: "a background task is in the engine's last Stop list", before: $ => noteStop($, { background_tasks: [{ id: 'b1' }], session_crons: [] }), isRestarted: false },
  { name: 'a cron was made and no Stop list came', before: (_, w) => noteToolUse('CronCreate', {}, w.now), isRestarted: false },
  {
    name: 'an MCP call and a wake-up whose time is past hold nothing',
    before: (_, w) => {
      noteToolUse('mcp__jira__get', {}, w.now)
      noteToolUse('ScheduleWakeup', { delaySeconds: 60 }, w.now - 200_000)
    },
    isRestarted: true,
  },
  { name: 'Claude was not started by the starter', world: { env: new Map([['HOME', HOME], ['XDG_RUNTIME_DIR', '/run/user/1000']]) }, isRestarted: false },
]
for (const c of limitStops) {
  test(`a limit stop ${c.isRestarted ? 'restarts' : 'ends nothing'}: ${c.name}`, async () => {
    const w = worldOf(c.world)
    const $ = await fresh(w)
    await c.before?.($, w)
    await limitStop($)
    expect(w.commands).toEqual(c.isRestarted ? ['exit'] : [])
  })
}

const ONE_KEY = JSON.stringify([{ label: 'k1', account: 'a@x', token: 'tok-one' }])
const NORMAL_CHOSEN = new Map<string, unknown>([['keys/mode/sess-l', { pick: null, auto: false }]])
const NOT_JSON = LIMIT_KEYS_UNREAD('the keys file is not JSON')
const noMoves: { name: string; store: Map<string, unknown>; file?: string; said: string[] }[] = [
  { name: 'the normal login was chosen', store: NORMAL_CHOSEN, file: ONE_KEY, said: [LIMIT_NOT_ON_KEYS] },
  { name: 'nothing was chosen and there is one key', store: new Map(), file: ONE_KEY, said: [LIMIT_NOT_ON_KEYS] },
  { name: 'the normal login was chosen and the file holds no key', store: NORMAL_CHOSEN, file: '[]', said: [] },
  { name: 'nothing was chosen and there is no keys file', store: new Map(), said: [] },
  { name: 'nothing was chosen and the keys file is damaged', store: new Map(), file: '{', said: [NOT_JSON] },
  { name: 'a key was chosen and the keys file is damaged', store: new Map([['keys/mode/sess-l', { pick: 'k4', auto: false }]]), file: '{', said: [NOT_JSON] },
]
for (const c of noMoves) {
  test(`a limit stop that no key can end is told (or not) while work still runs, and nothing restarts after it: ${c.name}`, async () => {
    const w = worldOf({ ps: BACKGROUND })
    const $ = await fresh(w)
    await limitStop($) // a limit stop of a session on keys waits for the work ...
    w.toasts.length = 0
    w.store = new Map(c.store)
    if (c.file === undefined) w.files.delete(KEYS_FILE)
    else w.files.set(KEYS_FILE, c.file)
    resetKeysProcess() // the file is read again
    const said = () => w.toasts.map(t => t.replace(/^agent-models: /, ''))
    await limitStop($)
    expect(said()).toEqual(c.said)
    w.ps = ''
    await limitStop($, true) // ... and nothing waits any more
    expect(w.commands).toEqual([])
    expect(said()).toEqual(c.said)
    expect([...w.store.keys()].filter(k => k.startsWith('keys/lease'))).toEqual([])
  })
}

test('a background-type tool since the last list holds a limit restart until the next Stop', async () => {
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

test('after a limit move to a key: the variables leave, "restored on key" is told, the continue prompt is sent once; at that key\'s limit it moves on to another key', async () => {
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
  expect(w.commands).toEqual(['exit']) // never k4, the picked key, again
  expect(JSON.parse(w.files.get(MARKER) ?? '{}')).toMatchObject({ login: 'k1', goOn: true })
  expect(w.toasts).toContain(LIMIT_MOVE_NOTE('k4', 'k1'))
  expect((w.store.get('keys/reading/k4') as { out?: { until?: number } } | undefined)?.out?.until).toBe(w.now + 3_600_000) // out until the transcript's reset
})

test('a key login at its limit with no other key: nothing ends; with no reset known the key is out for an hour', async () => {
  const w = worldOf()
  w.files.set(KEYS_FILE, JSON.stringify([{ label: 'k4', account: 'b@x', token: 'tok-four' }]))
  w.env.set('AGENT_MODELS_RESUMED', 'sess-l')
  w.env.set('AGENT_MODELS_LOGIN_KEY', 'k4')
  const $ = await fresh(w)
  await limitStop($)
  expect(w.commands).toEqual([])
  expect((w.store.get('keys/reading/k4') as { out?: { until?: number } } | undefined)?.out?.until).toBe(w.now + 3_600_000)
})

test('a restart on a key that no limit caused (a version or 5% restart) sends no continue prompt, and the session holds the key', async () => {
  const w = worldOf()
  w.env.set('AGENT_MODELS_RESUMED', 'sess-l')
  w.env.set('AGENT_MODELS_LOGIN_KEY', 'k4')
  const $ = await fresh(w)
  for (let i = 0; i < 50; i += 1) await Promise.resolve()
  expect(w.submits).toEqual([])
  expect(w.store.get('keys/session/sess-l')).toMatchObject({ key: 'k4' })
})

test('the limit signal: rate_limit, the last answer not the keys\' own 429, and the text naming a usage limit', () => {
  expect(isLimitStopSignal('rate_limit', 'none', "You've hit your 5-hour limit · resets 11:40am (UTC)")).toBe(true)
  expect(isLimitStopSignal('rate_limit', 200, 'Usage limit reached')).toBe(true) // mid-turn: the last answer was a 200
  expect(isLimitStopSignal('rate_limit', 429, "You've hit your 5-hour limit")).toBe(false) // the keys' own 429: the keys handle it
  expect(isLimitStopSignal('rate_limit', 'none', 'the model is turned off for your organization')).toBe(false) // another rate_limit
  expect(isLimitStopSignal('overloaded', 'none', 'usage limit')).toBe(false)
})

const limitLine = (at: number, extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), isApiErrorMessage: true, error: 'rate_limit', apiError: 'usage_limit_reached', quotaLimits: { resetsAt: 20_000, rateLimitType: 'five_hour' }, ...extra })

test('the transcript\'s limit entry: the last assistant entry of the turn with usage_limit_reached; another entry, a sidechain or an older turn is not', () => {
  const now = 10_000_000
  expect(lastLimitEntry([JSON.stringify({ type: 'user', timestamp: new Date(now).toISOString() }), limitLine(now)].join('\n'), now)).toEqual({ resetsAt: 20_000_000 })
  expect(lastLimitEntry(limitLine(now, { quotaLimits: undefined }), now)).toEqual({})
  expect(lastLimitEntry(JSON.stringify({ type: 'assistant', timestamp: new Date(now).toISOString(), message: { content: [] } }), now)).toBeNull()
  expect(lastLimitEntry(limitLine(now - 60_000), now)).toBeUndefined() // an earlier turn's
  expect(lastLimitEntry(limitLine(now, { isSidechain: true }), now)).toBeUndefined()
  expect(lastLimitEntry('{"type":"assi', now)).toBeUndefined()
})

test('a turn a limit ended with no StopFailure: its limit entry reaches the transcript after the turn\'s end, and the next tick restarts on the key', async ($, on) => {
  const w = worldOf()
  const clock = engineOver(on, w)
  await $.session.start({ cwd: '/work/repo', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'go on', turnId: 't1' })
  await clock.settle()
  const toolUse = JSON.stringify({ type: 'assistant', timestamp: new Date(w.now).toISOString(), message: { content: [{ type: 'tool_use' }] } })
  w.files.set('/t.jsonl', toolUse + '\n') // the turn's earlier entry is still the last one
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'error' })
  await clock.settle()
  expect(w.commands).toEqual([])
  w.files.set('/t.jsonl', [toolUse, JSON.stringify({ type: 'user', timestamp: new Date(w.now).toISOString() }), limitLine(w.now)].join('\n') + '\n')
  await clock.advance(2000)
  expect(w.commands).toEqual(['exit'])
  expect(JSON.parse(w.files.get(MARKER) ?? '{}')).toMatchObject({ login: 'k4', goOn: true })
})

const lowWorld = (isAuto: boolean) => {
  const w = worldOf()
  w.env.set('AGENT_MODELS_LOGIN_KEY', 'k4')
  w.store.set('keys/mode/sess-l', { pick: null, auto: isAuto })
  w.store.set('keys/reading/k4', { at: w.now, fiveHour: { used: 97 } })
  w.store.set('keys/reading/k1', { at: w.now, fiveHour: { used: 10 } })
  return w
}

test('a hidden key login under 5% left moves to a key with 5% or more when quiet, only with auto on, with no continue prompt', async () => {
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
    } else expect(w.commands).toEqual([])
  }
})

const toWindows = (w: World) => {
  w.platform = 'windows'
  w.env.set('LOCALAPPDATA', 'C:\\Users\\u\\AppData\\Local')
  resetPlatform()
}
const WIN_MARKER = `C:/Users/u/AppData/Local/agent-models/restart/${RUN}.json`

test('on Windows the normal login at its limit restarts on a key; the mod\'s own PowerShell child is no background work, a person\'s is', async () => {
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
