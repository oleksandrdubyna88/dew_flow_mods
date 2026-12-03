// A1-A8 (1.13.3, research/PLAN_agent_models_1_13_3.md): the automatic restart with a fake `$` (the test kit's engine `$` has no
// store, fs, session, process or prompt nouns, so the fake is cast to EngineInterface as in restart.test.tsx).
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import {
  AUTO_BLIND_NOTE, AUTO_KEY, AUTO_OFF_NOTE, AUTO_ON_NOTE, NO_LIST, autoFailedText, autoForKey, autoHeldText, autoLabel, autoSoonText, autoStuckText, autoTick, busyReason,
  isEngineShell, noteStop, noteToolCall, noteTurnEnd, noteTurnStart, parseChildren, pressAuto, resetAuto, setAutoInteractive,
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
  psCode?: number
  psErr?: string
  links: string[] // readlink answers in turn; the last one stays
  draft: string
  now: number
  exitRefused?: string
  storeReadFails?: (key: string) => boolean
  writeFails?: (path: string) => boolean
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
        if (argv[0] === 'ps') return w.ps instanceof Error ? Promise.reject(w.ps) : { exitCode: w.psCode ?? (w.ps === '' ? 1 : 0), stdout: w.ps, stderr: w.psErr ?? '' }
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
      get: async (key: string) => (w.storeReadFails?.(key) === true ? Promise.reject(new Error('store down')) : w.store.get(key)),
      set: async (key: string, value: unknown) => void w.store.set(key, value),
    },
    fs: {
      read: async (path: string) => {
        const text = w.files.get(path)
        return text === undefined ? Promise.reject(new Error('ENOENT')) : text
      },
      write: async (path: string, text: string) => {
        if (w.writeFails?.(path) === true) throw new Error('EROFS')
        w.files.set(path, text)
      },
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

/** A world with the starter (`prev`: restarted after that run), auto on, an empty Stop list, the last turn ended 3 minutes ago, a newer Claude linked. */
const quietWorld = async (extra: Partial<World> = {}, prev?: string) => {
  resetAuto()
  setRestartBusy(false)
  const w = worldOf(extra)
  if (prev !== undefined) w.env.set('AGENT_MODELS_PREV_RUN', prev)
  w.store.set(AUTO_KEY, true)
  const $ = modOf(w)
  await detectStarter($)
  await noteStop($, { background_tasks: [], session_crons: [] })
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
  expect(w.store.get(autoForKey(RUN))).toEqual({ needs: NEEDS, loaded: LOADED, at: w.now })
  expect((await currentRestart($)).view.auto).toBe(true)
})

const TASKS = { isOpen: false, items: [], nextId: 1, key: null, draft: '', isSending: false }
const blockers: [string, string, (w: World, $: EngineInterface) => Promise<void> | void][] = [
  ['a turn runs', 'a turn runs', () => setRestartBusy(true)],
  ['the last turn ended under 2 minutes before each check', 'the last turn ended under 2 minutes ago', w => noteTurnEnd(w.now + 60_000)],
  ['a background task in the Stop list', 'background work runs', async (_w, $) => noteStop($, { background_tasks: [{ id: 'b1' }], session_crons: [] })],
  ['a cron in the Stop list', 'a wake-up or cron is scheduled', async (_w, $) => noteStop($, { background_tasks: [], session_crons: [{ id: 'c1' }] })],
  ['a Stop without its lists', NO_LIST, async (_w, $) => noteStop($, {})],
  ['a turn started after the last Stop', NO_LIST, async (_w, $) => noteTurnStart($)],
  ['no Stop list at all', NO_LIST, w => void w.state.delete('restartWork')],
  ['the state is busy', 'the session is busy', w => void (w.info = { state: { status: 'busy' } })],
  ['the state is absent', 'the session is not known', w => void (w.info = {})],
  ['an agent runs', 'an agent runs', w => void (w.agents = [{ status: 'running' }])],
  ['a teammate waits for a message', 'an agent runs', w => void (w.agents = [{ status: 'idle', teammateId: 'a@team' }])],
  ['an idle subagent (a message wakes it)', 'an agent runs', w => void (w.agents = [{ status: 'idle' }])],
  ['the agent list is refused', 'the agents are not known', w => void (w.agents = new Error('no'))],
  ['an engine shell child', 'a background command runs', w => void (w.ps = `  901 4000 ${MCP}\n  950 30 ${SNAPSHOT_SHELL}\n`)],
  ['ps failed', 'the background commands are not known', w => void (w.ps = new Error('ENOENT'))],
  ['ps ended 1 with an error', 'the background commands are not known', w => Object.assign(w, { ps: '', psCode: 1, psErr: 'ps: bad option' })],
  ['ps was killed', 'the background commands are not known', w => Object.assign(w, { ps: '', psCode: 137 })],
  ['the wake is due in 5 minutes', 'the wake is due soon', w => void w.state.set('wake', { value: { nextAt: w.now + 60_000 + 300_000, minute: 0 }, version: 1 })],
  ['the tasks view is open', 'the tasks view holds typed text', w => void w.state.set('tasks', { value: { ...TASKS, isOpen: true }, version: 1 })],
  ['a closed tasks view keeps a typed note', 'the tasks view holds typed text', w => void w.state.set('tasks', { value: { ...TASKS, draft: 'buy milk' }, version: 1 })],
  ['a draft in the prompt box', 'the prompt box holds a draft', w => void (w.draft = 'half a thought')],
]

for (const [name, reason, block] of blockers) {
  test(`A3 one blocker holds it: ${name}`, async () => {
    const { w, $ } = await quietWorld()
    w.now += 1
    await block(w, $)
    try {
      expect(await busyReason($, w.now + 60_000)).toBe(reason)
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
  w.now += 1
  await noteTurnStart($)
  await minute(w, $)
  await minute(w, $)
  expect(w.toasts.filter(t => t === AUTO_BLIND_NOTE)).toHaveLength(1)
  expect(w.commands).toEqual([])
  await noteStop($, { background_tasks: [], session_crons: [] })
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
  await noteStop($, { background_tasks: [], session_crons: [] })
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
  expect(w.toasts.at(-1)).toBe(autoHeldText('the prompt box holds a draft')) // a told countdown that is held says why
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
  await noteToolCall($, w.now - 2_000)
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
  expect(autoLabel(true)).toBe('auto: on')
  expect(autoLabel(undefined)).toBe('auto: off')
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

test('A8 a hot reload keeps the Stop list and the previous run ($.state); a failed record is never trusted', async () => {
  const { w, $ } = await quietWorld({}, PREV)
  await noteStop($, { background_tasks: [{ id: 'b1' }], session_crons: [] })
  resetAuto() // the module's own variables start over; $.state stays
  noteTurnEnd(w.now - 180_000)
  expect(await busyReason($, w.now)).toBe('background work runs')
  expect((await currentRestart($)).run).toEqual({ run: RUN, runPid: '777', prev: PREV })
  await noteStop($, { background_tasks: [], session_crons: [] })
  expect(await busyReason($, w.now)).toBeUndefined()
  const failing = modOf({ ...w, state: new Map() })
  ;(failing as unknown as { state: { set: () => Promise<never> } }).state.set = () => Promise.reject(new Error('refused'))
  await noteStop(failing, { background_tasks: [], session_crons: [] })
  expect(await busyReason($, w.now)).toBe(NO_LIST) // the older (quiet) list is not trusted after a failed record
})

test('A5 no loop: the restart that did not load the version never restarts for it again and tells once; each run has its own record', async () => {
  const { w, $ } = await quietWorld({}, PREV)
  w.store.set(autoForKey(PREV), { needs: NEEDS, loaded: LOADED, at: 1 })
  w.store.set(autoForKey('ffffeeeeddddcccc'), { needs: NEEDS, loaded: LOADED, at: 2 }) // another session's: it changes nothing here
  await minute(w, $)
  await minute(w, $)
  await minute(w, $)
  expect(w.commands).toEqual([])
  expect(w.toasts.filter(t => t === autoStuckText(WHAT))).toHaveLength(1)
  // another session (its prev has no record) restarts and writes its own record only
  const other = await quietWorld({}, '1111222233334444')
  other.w.store.set(autoForKey(PREV), { needs: NEEDS, loaded: LOADED, at: 1 })
  await minute(other.w, other.$)
  await minute(other.w, other.$)
  expect(other.w.commands).toEqual(['exit'])
  expect(other.w.store.get(autoForKey(RUN))).toEqual({ needs: NEEDS, loaded: LOADED, at: other.w.now })
  expect(other.w.store.get(autoForKey(PREV))).toEqual({ needs: NEEDS, loaded: LOADED, at: 1 })
  // a refused exit: no more automatic tries in this process, also after a hot reload
  const refused = await quietWorld({ exitRefused: 'a dialog is open' })
  await minute(refused.w, refused.$)
  await minute(refused.w, refused.$)
  expect(refused.w.files.get(MARKER)).toBe('{}')
  expect((await currentRestart(refused.$)).view.autoFailed).toBe(true)
  resetAuto()
  noteTurnEnd(refused.w.now - 180_000)
  await minute(refused.w, refused.$)
  await minute(refused.w, refused.$)
  expect(soonCount(refused.w)).toBe(1)
})

test('A5b a record that cannot be read holds it (never a second try on an unknown); a loaded version clears the previous record', async () => {
  const { w, $ } = await quietWorld({ storeReadFails: key => key === autoForKey(PREV) }, PREV)
  await minute(w, $)
  await minute(w, $)
  expect(soonCount(w)).toBe(0)
  expect(w.commands).toEqual([])
  w.storeReadFails = undefined
  w.store.set(autoForKey(PREV), { needs: NEEDS, loaded: LOADED, at: 1 })
  w.links = [`${HOME}/.local/share/claude/versions/2.1.332\n`] // nothing newer: this process runs the newest
  await minute(w, $)
  expect(w.store.get(autoForKey(PREV))).toBeNull()
})

test('A5c a failure after the countdown (the marker cannot be written) is told and stops the automatic tries', async () => {
  const { w, $ } = await quietWorld({ writeFails: path => path === MARKER })
  await minute(w, $)
  await minute(w, $)
  expect(w.commands).toEqual([])
  expect(w.toasts.at(-1)).toBe(autoFailedText('EROFS'))
  expect((await currentRestart($)).view.autoFailed).toBe(true)
})

test('A5d the marker is written before the last checks and emptied when they hold it', async () => {
  const { w, $ } = await quietWorld()
  await minute(w, $)
  let reads = 0
  ;($ as unknown as { prompt: { read: () => Promise<{ text: string; cursor: number }> } }).prompt.read = async () => {
    reads += 1
    return { text: reads >= 2 ? 'typed just now' : '', cursor: 0 } // empty at the first check of this minute, a draft at the last
  }
  await minute(w, $)
  expect(w.commands).toEqual([])
  expect(w.files.get(MARKER)).toBe('{}')
  expect(w.toasts.at(-1)).toBe(autoHeldText('the prompt box holds a draft'))
})

test('A3f a Bash call whose children cannot be read holds it until the engine lists the work again', async () => {
  const { w, $ } = await quietWorld()
  w.ps = new Error('ps gone')
  await noteToolCall($, w.now)
  w.ps = `  901 4000 ${MCP}\n`
  expect(await busyReason($, w.now)).toBe(NO_LIST)
  await noteStop($, { background_tasks: [], session_crons: [] })
  expect(await busyReason($, w.now)).toBeUndefined()
})

test('A9 the label comes from the store at the start (not a minute later)', async () => {
  resetAuto()
  const w = worldOf()
  w.store.set(AUTO_KEY, true)
  const $ = modOf(w)
  await detectStarter($)
  expect((await currentRestart($)).view.auto).toBe(true)
})
