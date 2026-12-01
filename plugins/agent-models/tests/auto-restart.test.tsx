// A1-A8 (1.13.3, todo/PLAN_agent_models_1_13_3.md): the automatic restart with a fake `$` (the test kit's engine `$` has no
// store, fs, session, process or prompt nouns, so the fake is cast to EngineInterface as in restart.test.tsx).
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import {
  AUTO_BLIND_NOTE, AUTO_FOR_KEY, AUTO_KEY, AUTO_OFF_NOTE, AUTO_ON_NOTE, autoLabel, autoSoonText, autoStuckText, autoTick, busyReason, isEngineShell, noteStop,
  noteToolCall, noteTurnEnd, noteTurnStart, parseChildren, pressAuto, resetAuto, setAutoInteractive,
} from '../hooks/auto-restart'
import { currentRestart, detectStarter, restartTick, setRestartBusy } from '../hooks/restart'

const HOME = '/home/u'
const RUNTIME = '/run/user/1000'
const RUN = '0123456789abcdef'
const PREV = 'aaaabbbbccccdddd'
const MARKER = `${RUNTIME}/agent-models/restart/${RUN}.json`
const NEEDS = 'restart ↑ 2.1.333'
const WHAT = 'Claude Code 2.1.333'
const LOADED = '2.1.332/1.13.0'
const SNAPSHOT_SHELL = '/bin/bash -c source /home/u/.claude/shell-snapshots/snapshot-bash-17-x.sh 2>/dev/null || true && eval sleep 999'
const MCP = '/home/u/.local/bin/creds-mcp'

type World = {
  env: Map<string, string>
  files: Map<string, string>
  store: Map<string, unknown>
  state: Map<string, { value: unknown; version: number }>
  toasts: string[]
  commands: string[]
  agents: { status: string; teammateId?: string }[] | Error
  info: unknown
  ps: string | Error
  links: string[] // readlink answers in turn; the last one stays
  draft: string
  now: number
  exitRefused?: string
}

const worldOf = (extra: Partial<World> = {}): World => ({
  env: new Map([['HOME', HOME], ['XDG_RUNTIME_DIR', RUNTIME], ['AGENT_MODELS_RUN', RUN], ['AGENT_MODELS_RUN_PID', '777']]),
  files: new Map([
    ['/proc/4242/stat', '4242 (claude) S 777 4242 4242 0 -1 4194560 0 0 0 0'],
    ['/plugin/.claude-plugin/plugin.json', JSON.stringify({ version: '1.13.0' })],
    [`${HOME}/.claude/plugins/installed_plugins.json`, JSON.stringify({ plugins: { 'agent-models@dew-flow-mods': [{ version: '1.13.0' }] } })],
  ]),
  store: new Map(),
  state: new Map(),
  toasts: [],
  commands: [],
  agents: [{ status: 'completed' }],
  info: { state: { status: 'idle' } },
  ps: `  ${'901'}   4000 ${MCP}\n`,
  links: [`${HOME}/.local/share/claude/versions/2.1.333\n`],
  draft: '',
  now: 10_000_000,
  ...extra,
})

const modOf = (w: World): EngineInterface => {
  const fake = {
    plugin: { root: '/plugin' },
    session: {
      id: async () => 'sess-a', root: async () => '/work/repo', turns: async () => 3, version: async () => ({ version: '2.1.332' }),
      info: async () => (w.info instanceof Error ? Promise.reject(w.info) : w.info),
    },
    process: {
      hookEnv: async () => ({ CLAUDE_PID: '4242' }),
      run: async (argv: string[]) => {
        if (argv[0] === 'readlink') return { exitCode: 0, stdout: w.links.length > 1 ? w.links.shift()! : w.links[0], stderr: '' }
        if (argv[0] === 'ps') return w.ps instanceof Error ? Promise.reject(w.ps) : { exitCode: w.ps === '' ? 1 : 0, stdout: w.ps, stderr: '' }
        throw new Error(`unexpected ${argv.join(' ')}`)
      },
    },
    env: {
      get: async (name: string) => w.env.get(name),
      set: async (name: string, value: string | undefined) => void (value === undefined ? w.env.delete(name) : w.env.set(name, value)),
    },
    clock: { now: async () => w.now, sleep: async () => undefined },
    ui: { toast: (text: string) => void w.toasts.push(text) },
    agent: { list: async () => (w.agents instanceof Error ? Promise.reject(w.agents) : w.agents) },
    prompt: { read: async () => ({ text: w.draft, cursor: w.draft.length }) },
    command: {
      run: async ({ command }: { command: string }) => {
        if (w.exitRefused !== undefined) throw new Error(w.exitRefused)
        w.commands.push(command)
      },
    },
    store: {
      get: async (key: string) => w.store.get(key),
      set: async (key: string, value: unknown) => void w.store.set(key, value),
    },
    fs: {
      read: async (path: string) => {
        const text = w.files.get(path)
        return text === undefined ? Promise.reject(new Error('ENOENT')) : text
      },
      write: async (path: string, text: string) => void w.files.set(path, text),
    },
    state: {
      get: async (ref: { key: string }) => w.state.get(ref.key) ?? { value: undefined, version: 0 },
      set: async (ref: { key: string }, value: unknown, options?: { ifVersion?: number }) => {
        const cur = w.state.get(ref.key) ?? { value: undefined, version: 0 }
        if (options?.ifVersion !== undefined && options.ifVersion !== cur.version) return { isSet: false, version: cur.version }
        w.state.set(ref.key, { value, version: cur.version + 1 })
        return { isSet: true, version: cur.version + 1 }
      },
    },
  }
  return fake as unknown as EngineInterface
}

/** One minute: 30 ticks of 2 s, each as register.tsx runs it (the check, then the auto restart). */
const minute = async (w: World, $: EngineInterface) => {
  w.now += 60_000
  for (let i = 0; i < 30; i += 1) await autoTick($, await restartTick($))
}

/** A world with the starter, auto on, the last turn ended 3 minutes ago, a newer Claude linked. */
const quietWorld = async (extra: Partial<World> = {}) => {
  resetAuto()
  setRestartBusy(false)
  const w = worldOf(extra)
  w.store.set(AUTO_KEY, true)
  const $ = modOf(w)
  await detectStarter($)
  noteTurnEnd(w.now - 180_000)
  return { w, $ }
}

const soonCount = (w: World) => w.toasts.filter(t => t === autoSoonText(WHAT)).length

test('A1 auto off: a newer version and a quiet session tell nothing and end nothing', async () => {
  const { w, $ } = await quietWorld()
  w.store.delete(AUTO_KEY)
  await minute(w, $)
  await minute(w, $)
  expect(soonCount(w)).toBe(0)
  expect(w.commands).toEqual([])
  expect((await currentRestart($)).view.auto).toBe(false)
})

test('A2 auto on and quiet: the first check tells, the second writes the marker, keeps the record and runs exit', async () => {
  const { w, $ } = await quietWorld()
  await minute(w, $)
  expect(soonCount(w)).toBe(1)
  expect(w.commands).toEqual([])
  await minute(w, $)
  expect(w.commands).toEqual(['exit'])
  expect(JSON.parse(w.files.get(MARKER)!)).toMatchObject({ sessionId: 'sess-a', cwd: '/work/repo', turns: 3 })
  expect(w.store.get(AUTO_FOR_KEY)).toEqual({ run: RUN, needs: NEEDS, loaded: LOADED })
  expect((await currentRestart($)).view.auto).toBe(true)
})

const blockers: [string, (w: World, $: EngineInterface) => Promise<void> | void][] = [
  ['a turn runs', () => setRestartBusy(true)],
  ['the last turn ended under 2 minutes before each check', w => noteTurnEnd(w.now + 60_000)], // at the first check, so 0 and 1 minute
  ['a background task in the Stop list', async (_w, $) => noteStop($, { background_tasks: [{ id: 'b1' }], session_crons: [] }, true)],
  ['a cron in the Stop list', async (_w, $) => noteStop($, { background_tasks: [], session_crons: [{ id: 'c1' }] }, true)],
  ['a turn started after the last Stop', async (w, $) => {
    await noteStop($, {}, true)
    w.now += 1
    await noteTurnStart($)
  }],
  ['the state is busy', w => void (w.info = { state: { status: 'busy' } })],
  ['the state is absent', w => void (w.info = {})],
  ['an agent runs', w => void (w.agents = [{ status: 'running' }])],
  ['a teammate waits for a message', w => void (w.agents = [{ status: 'idle', teammateId: 'a@team' }])],
  ['the agent list is refused', w => void (w.agents = new Error('no'))],
  ['an engine shell child', w => void (w.ps = `  901 4000 ${MCP}\n  950 30 ${SNAPSHOT_SHELL}\n`)],
  ['ps failed', w => void (w.ps = new Error('ENOENT'))],
  ['the wake is due in 5 minutes', w => void w.state.set('wake', { value: { nextAt: w.now + 60_000 + 300_000, minute: 0 }, version: 1 })],
  ['the tasks view is open', w => void w.state.set('tasks', { value: { isOpen: true, items: [], nextId: 1, key: null, draft: '', isSending: false }, version: 1 })],
  ['a draft in the prompt box', w => void (w.draft = 'half a thought')],
]

for (const [name, block] of blockers) {
  test(`A3 one blocker holds it: ${name}`, async () => {
    const { w, $ } = await quietWorld()
    await block(w, $)
    try {
      await minute(w, $)
      await minute(w, $)
    } finally {
      setRestartBusy(false)
    }
    expect(soonCount(w)).toBe(0)
    expect(w.commands).toEqual([])
  })
}

test('A3e a turn with no Stop list after it tells once that auto waits; the next answered turn lets it go on', async () => {
  const { w, $ } = await quietWorld()
  await noteStop($, {}, true)
  w.now += 1
  await noteTurnStart($)
  await minute(w, $)
  await minute(w, $)
  expect(w.toasts.filter(t => t === AUTO_BLIND_NOTE)).toHaveLength(1)
  expect(w.commands).toEqual([])
  await noteStop($, {}, true)
  await minute(w, $)
  await minute(w, $)
  expect(w.commands).toEqual(['exit'])
})

test('A3b no turn yet in this process: quiet only 2 minutes after the first check', async () => {
  resetAuto()
  const w = worldOf()
  w.store.set(AUTO_KEY, true)
  const $ = modOf(w)
  await detectStarter($)
  await minute(w, $) // the first check starts the quiet time
  await minute(w, $)
  expect(soonCount(w)).toBe(0)
  await minute(w, $)
  expect(soonCount(w)).toBe(1)
})

test('A3c a blocker at the second check starts the count again', async () => {
  const { w, $ } = await quietWorld()
  await minute(w, $)
  w.draft = 'x'
  await minute(w, $)
  expect(w.commands).toEqual([])
  w.draft = ''
  await minute(w, $)
  expect(soonCount(w)).toBe(2) // told again
  expect(w.commands).toEqual([])
  await minute(w, $)
  expect(w.commands).toEqual(['exit'])
})

test('A3d a pid a Bash call left running holds it until it ends; an exec keeps the pid', async () => {
  const { w, $ } = await quietWorld()
  w.ps = `  901 4000 ${MCP}\n  955 1 my-long-job --exec-ed\n`
  await noteToolCall($, 'Bash', w.now - 2_000)
  expect(await busyReason($, w.now)).toBe('a background command runs')
  w.ps = `  901 4000 ${MCP}\n`
  expect(await busyReason($, w.now)).toBeUndefined()
})

test('A4 the recheck before the exit: the newer version gone, or auto turned off, ends nothing', async () => {
  const { w, $ } = await quietWorld()
  await minute(w, $)
  w.links = [`${HOME}/.local/share/claude/versions/2.1.333\n`, `${HOME}/.local/share/claude/versions/2.1.332\n`] // the check sees it, the recheck not
  await minute(w, $)
  expect(w.commands).toEqual([])
  const q = await quietWorld()
  await minute(q.w, q.$)
  q.w.store.set(AUTO_KEY, false)
  await minute(q.w, q.$)
  expect(q.w.commands).toEqual([])
})

test('A6 the press turns the choice over for the OS user and tells; a -p run never restarts', async () => {
  const { w, $ } = await quietWorld()
  await pressAuto($)
  expect(w.store.get(AUTO_KEY)).toBe(false)
  expect(w.toasts.at(-1)).toBe(AUTO_OFF_NOTE)
  expect((await currentRestart($)).view.auto).toBe(false)
  await pressAuto($)
  expect(w.store.get(AUTO_KEY)).toBe(true)
  expect(w.toasts.at(-1)).toBe(AUTO_ON_NOTE)
  expect(autoLabel(true)).toBe('auto on')
  expect(autoLabel(undefined)).toBe('auto off')
  setAutoInteractive(false)
  try {
    await minute(w, $)
    await minute(w, $)
  } finally {
    setAutoInteractive(true)
  }
  expect(w.commands).toEqual([])
})

test('A7 the engine shell is found by its snapshot (also behind a wrapper); MCP servers and a plain bash are not; ps lines parse', () => {
  expect(isEngineShell(SNAPSHOT_SHELL)).toBe(true)
  expect(isEngineShell(`/usr/bin/bwrap --die-with-parent -- ${SNAPSHOT_SHELL}`)).toBe(true)
  expect(isEngineShell(MCP)).toBe(false)
  expect(isEngineShell('/home/u/.vscode-server/x/coai-mcp')).toBe(false)
  expect(isEngineShell('/bin/bash -c ls')).toBe(false)
  expect(parseChildren(`  901  4000 ${MCP}\n 950 30 a b  c\n\n`)).toEqual([{ pid: '901', age: 4000, args: MCP }, { pid: '950', age: 30, args: 'a b  c' }])
})

test('A8 the Stop list is kept in $.state: a hot reload (the module starts over) still sees the background work', async () => {
  const { w, $ } = await quietWorld()
  await noteStop($, { background_tasks: [{ id: 'b1' }] }, true)
  resetAuto() // the module's own variables start over; $.state stays
  noteTurnEnd(w.now - 180_000)
  expect(await busyReason($, w.now)).toBe('background work runs')
  await noteStop($, { background_tasks: [], session_crons: [] }, true)
  expect(await busyReason($, w.now)).toBeUndefined()
})

// Last: the starter's previous run id stays with the module (a process restarted by the starter).
test('A5 no loop: the restart that did not load the version never restarts for it again and tells once; a refused exit removes the record', async () => {
  const w0 = worldOf()
  w0.env.set('AGENT_MODELS_PREV_RUN', PREV)
  resetAuto()
  await detectStarter(modOf(w0))
  expect(w0.env.has('AGENT_MODELS_PREV_RUN')).toBe(false)
  const { w, $ } = await quietWorld()
  w.store.set(AUTO_FOR_KEY, { run: PREV, needs: NEEDS, loaded: LOADED })
  await minute(w, $)
  await minute(w, $)
  await minute(w, $)
  expect(w.commands).toEqual([])
  expect(w.toasts.filter(t => t === autoStuckText(WHAT))).toHaveLength(1)
  // another session's record (another run): it restarts
  const other = await quietWorld()
  other.w.store.set(AUTO_FOR_KEY, { run: 'ffffeeeeddddcccc', needs: NEEDS, loaded: LOADED })
  await minute(other.w, other.$)
  await minute(other.w, other.$)
  expect(other.w.commands).toEqual(['exit'])
  // a refused exit: the record leaves, no more automatic tries in this process
  const refused = await quietWorld({ exitRefused: 'a dialog is open' })
  await minute(refused.w, refused.$)
  await minute(refused.w, refused.$)
  expect(refused.w.store.get(AUTO_FOR_KEY)).toBeNull()
  expect(refused.w.files.get(MARKER)).toBe('{}')
  await minute(refused.w, refused.$)
  await minute(refused.w, refused.$)
  expect(soonCount(refused.w)).toBe(1)
})
