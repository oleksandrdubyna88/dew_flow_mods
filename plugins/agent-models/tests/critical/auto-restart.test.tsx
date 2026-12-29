// The automatic restart: with auto on, a quiet session whose Claude or mod is no longer the newest restarts by itself. A fake `$` (the
// test kit's engine `$` has no store, fs, session, process or prompt nouns, so the fake is cast to EngineInterface).
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import {
  AUTO_KEY, NO_LIST, autoForKey, autoSoonText, autoStuckText, autoTick, busyReason, noteStop, noteToolCall, noteTurnEnd, noteTurnStart, pressAuto, resetAuto, setAutoInteractive,
} from '../../hooks/auto-restart'
import { detectStarter, restartTick, setRestartBusy } from '../../hooks/restart'
import { KEYS_FILE } from '../relogin-fixtures'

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
const EMPTY_STOP = { background_tasks: [], session_crons: [] }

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
  links: string[] // readlink answers in turn; the last one stays
  draft: string
  now: number
  exitRefused?: string
  storeReadFails?: (key: string) => boolean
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
  ps: `  901   4000 ${MCP}\n`,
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
        if (argv[0] === 'ps') return w.ps instanceof Error ? Promise.reject(w.ps) : { exitCode: w.psCode ?? (w.ps === '' ? 1 : 0), stdout: w.ps, stderr: '' }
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
  await noteStop($, EMPTY_STOP)
  noteTurnEnd(w.now - 180_000)
  return { w, $ }
}

const soonCount = (w: World) => w.toasts.filter(t => t === autoSoonText(WHAT)).length

const offs: [string, (w: World, $: EngineInterface) => Promise<void> | void][] = [
  ['no choice was made', w => void w.store.delete(AUTO_KEY)],
  ['the person turned it off after the restart was announced', async (w, $) => {
    await minute(w, $)
    expect(soonCount(w)).toBe(1)
    await pressAuto($)
  }],
  ['a -p run', () => setAutoInteractive(false)],
]
for (const [name, turnOff] of offs) {
  test(`with auto off a newer version ends nothing: ${name}`, async () => {
    const { w, $ } = await quietWorld()
    try {
      await turnOff(w, $)
      await minute(w, $)
      await minute(w, $)
    } finally {
      setAutoInteractive(true)
    }
    expect(w.commands).toEqual([])
    expect(w.files.has(MARKER)).toBe(false)
  })
}

const logins: { name: string; env: [string, string][]; login?: string; keysFile?: string }[] = [
  { name: 'the normal login', env: [] },
  { name: 'a key login keeps its key', env: [['AGENT_MODELS_LOGIN_KEY', 'k4'], ['AGENT_MODELS_RESUMED', 'sess-a'], ['CLAUDE_CODE_OAUTH_TOKEN', 'x']], login: 'k4', keysFile: KEYS_FILE },
]
for (const c of logins) {
  test(`with auto on a quiet session is told first and restarts a minute later: ${c.name}`, async () => {
    const { w, $ } = await quietWorld({ env: new Map([...worldOf().env, ...c.env]) })
    await minute(w, $)
    expect(soonCount(w)).toBe(1)
    expect(w.commands).toEqual([])
    await minute(w, $)
    expect(w.commands).toEqual(['exit'])
    const marker = JSON.parse(w.files.get(MARKER) ?? '{}') as Record<string, unknown>
    expect(marker).toMatchObject({ sessionId: 'sess-a', cwd: '/work/repo', turns: 3 })
    expect({ login: marker.login, keysFile: marker.keysFile, goOn: marker.goOn }).toEqual({ login: c.login, keysFile: c.keysFile })
    expect(w.store.get(autoForKey(RUN)), 'the record the next process checks').toEqual({ needs: NEEDS, loaded: LOADED, at: w.now })
  })
}

const TASKS = { isOpen: false, items: [], nextId: 1, key: null, draft: '', isSending: false }
const blockers: [string, string, (w: World, $: EngineInterface) => Promise<void> | void][] = [
  ['a turn runs', 'a turn runs', () => setRestartBusy(true)],
  ['the last turn ended under 2 minutes before each check', 'the last turn ended under 2 minutes ago', w => noteTurnEnd(w.now + 60_000)],
  ['a background task in the Stop list', 'background work runs', async (_w, $) => noteStop($, { ...EMPTY_STOP, background_tasks: [{ id: 'b1' }] })],
  ['a cron in the Stop list', 'a wake-up or cron is scheduled', async (_w, $) => noteStop($, { ...EMPTY_STOP, session_crons: [{ id: 'c1' }] })],
  ['a Stop without its lists', NO_LIST, async (_w, $) => noteStop($, {})],
  ['a turn started after the last Stop', NO_LIST, async (_w, $) => noteTurnStart($)],
  ['no Stop list at all', NO_LIST, w => void w.state.delete('restartWork')],
  ['a Stop that could not be recorded (the older list says quiet)', NO_LIST, async (_w, $) => {
    const state = $.state as unknown as { set: unknown }
    const set = state.set
    state.set = () => Promise.reject(new Error('refused'))
    await noteStop($, EMPTY_STOP)
    state.set = set
  }],
  ['the state of the session is busy', 'the session is busy', w => void (w.info = { state: { status: 'busy' } })],
  ['the state of the session is absent', 'the session is not known', w => void (w.info = {})],
  ['an agent runs', 'an agent runs', w => void (w.agents = [{ status: 'running' }])],
  ['an idle agent (a message wakes it)', 'an agent runs', w => void (w.agents = [{ status: 'idle' }])],
  ['the agent list is refused', 'the agents are not known', w => void (w.agents = new Error('no'))],
  ['a background command', 'a background command runs', w => void (w.ps = `  901 4000 ${MCP}\n  950 30 ${SNAPSHOT_SHELL}\n`)],
  ['a background command behind a sandbox wrapper', 'a background command runs', w => void (w.ps = `  950 30 /usr/bin/bwrap --die-with-parent -- ${SNAPSHOT_SHELL}\n`)],
  ['ps cannot start', 'the background commands are not known', w => void (w.ps = new Error('ENOENT'))],
  ['ps was killed', 'the background commands are not known', w => Object.assign(w, { ps: '', psCode: 137 })],
  ['the wake is due in 5 minutes', 'the wake is due soon', w => void w.state.set('wake', { value: { nextAt: w.now + 60_000 + 300_000, minute: 0 }, version: 1 })],
  ['the tasks view is open', 'the tasks view holds typed text', w => void w.state.set('tasks', { value: { ...TASKS, isOpen: true }, version: 1 })],
  ['a closed tasks view keeps a typed note', 'the tasks view holds typed text', w => void w.state.set('tasks', { value: { ...TASKS, draft: 'buy milk' }, version: 1 })],
  ['a draft in the prompt box', 'the prompt box holds a draft', w => void (w.draft = 'half a thought')],
]
for (const [name, reason, block] of blockers) {
  test(`one thing that may be work holds the automatic restart: ${name}`, async () => {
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

const QUIET_PS = `  901 4000 ${MCP}\n`
const jobs: { name: string; during: string | Error; after: string; reason: string; release: (w: World, $: EngineInterface) => Promise<void> | void }[] = [
  { name: 'a process it left running, until that process ends', during: `${QUIET_PS}  955 1 my-long-job --exec-ed\n`, after: `${QUIET_PS}  955 9 my-long-job --exec-ed\n`, reason: 'a background command runs', release: w => void (w.ps = QUIET_PS) },
  { name: 'child processes that could not be read, until the engine lists the work again', during: new Error('ps gone'), after: QUIET_PS, reason: NO_LIST, release: (_w, $) => noteStop($, EMPTY_STOP) },
]
for (const c of jobs) {
  test(`after a Bash call the automatic restart is held by ${c.name}`, async () => {
    const { w, $ } = await quietWorld()
    w.ps = c.during
    await noteToolCall($, w.now - 2_000)
    w.ps = c.after
    expect(await busyReason($, w.now)).toBe(c.reason)
    await c.release(w, $)
    expect(await busyReason($, w.now)).toBeUndefined()
  })
}

const records: { name: string; fails?: boolean; told: number }[] = [
  { name: 'the last restart was for this version and did not load it', told: 1 },
  { name: 'the record of the last restart cannot be read', fails: true, told: 0 },
]
for (const c of records) {
  test(`no restart loop: ${c.name}`, async () => {
    const { w, $ } = await quietWorld({ storeReadFails: key => c.fails === true && key === autoForKey(PREV) }, PREV)
    w.store.set(autoForKey(PREV), { needs: NEEDS, loaded: LOADED, at: 1 })
    for (let i = 0; i < 3; i += 1) await minute(w, $)
    expect(w.commands).toEqual([])
    expect(w.toasts.filter(t => t === autoStuckText(WHAT))).toHaveLength(c.told)
  })
}

test('no restart loop: after a refused exit this process never tries again by itself, also after a hot reload', async () => {
  const { w, $ } = await quietWorld({ exitRefused: 'a dialog is open' })
  await minute(w, $)
  await minute(w, $)
  expect(w.files.get(MARKER), 'the starter takes an emptied marker for none').toBe('{}')
  w.exitRefused = undefined
  resetAuto() // the module's own variables start over; $.state stays
  noteTurnEnd(w.now - 180_000)
  await minute(w, $)
  await minute(w, $)
  expect(w.commands).toEqual([])
  expect(soonCount(w)).toBe(1)
})

test('text typed after the marker was written stops the restart, and the marker is emptied', async () => {
  const { w, $ } = await quietWorld()
  await minute(w, $)
  let reads = 0
  ;($ as unknown as { prompt: { read: () => Promise<{ text: string; cursor: number }> } }).prompt.read = async () => {
    reads += 1
    return { text: reads >= 2 ? 'typed just now' : '', cursor: 0 } // empty at the first check of this minute, a draft at the last
  }
  await minute(w, $)
  expect(reads).toBe(2)
  expect(w.commands).toEqual([])
  expect(w.files.get(MARKER)).toBe('{}')
})
