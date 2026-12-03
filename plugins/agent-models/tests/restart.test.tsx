// B1-B3, C1 (1.13.0, research/PLAN_agent_models_1_13_0.md): the restart button with a fake `$` (the test kit's engine `$` has no fs,
// session or env-write nouns, so the fake is cast to EngineInterface as in keys-fixtures.tsx), and its draw in the real band.
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import {
  restoredNote, AFTER_SETUP, AFTER_TURN, MARKETPLACE_BIN, NO_MARKETPLACE, NO_STARTER, WINDOWS_ROW, agentsRunning, pressCopy, pressSetup, shellWord, currentRestart, detectStarter, isNewer, parentPid, pressRestart, restartTick,
  setRestartBusy, setRestartInteractive,
} from '../hooks/restart'
import { mountBand, wakeWorld } from './wake-fixtures'

const HOME = '/home/u'
const RUNTIME = '/run/user/1000'
const RUN = '0123456789abcdef'

type World = {
  env: Map<string, string>
  files: Map<string, string>
  writes: { path: string; text: string }[]
  toasts: string[]
  commands: string[]
  agents: { status: string }[] | Error
  failWrite?: (path: string, text: string) => boolean
  link: string | Error
  now: number
  exitRefused?: string
}

const stat = (ppid: number) => `4242 (claude (x) y) S ${ppid} 4242 4242 0 -1 4194560 0 0 0 0`

const worldOf = (extra: Partial<World> = {}): World => ({
  env: new Map([['HOME', HOME], ['XDG_RUNTIME_DIR', RUNTIME], ['AGENT_MODELS_RUN', RUN], ['AGENT_MODELS_RUN_PID', '777']]),
  files: new Map([
    ['/proc/4242/stat', stat(777)],
    ['/plugin/.claude-plugin/plugin.json', JSON.stringify({ version: '1.13.0' })],
    [`${HOME}/.claude/plugins/installed_plugins.json`, JSON.stringify({ plugins: { 'agent-models@dew-flow-mods': [{ version: '1.13.0' }] } })],
  ]),
  writes: [],
  toasts: [],
  commands: [],
  agents: [],
  link: `${HOME}/.local/share/claude/versions/2.1.332\n`,
  now: 1_000_000,
  ...extra,
})

const modOf = (w: World): EngineInterface => {
  const state = new Map<string, { value: unknown; version: number }>()
  const fake = {
    plugin: { root: '/plugin' },
    session: { id: async () => 'sess-r', cwd: async () => '/work/repo/sub', root: async () => '/work/repo', turns: async () => 3, version: async () => ({ version: '2.1.332' }) },
    process: {
      hookEnv: async () => ({ CLAUDE_PID: '4242' }),
      run: async () => (w.link instanceof Error ? Promise.reject(w.link) : { exitCode: 0, stdout: w.link, stderr: '' }),
    },
    env: {
      get: async (name: string) => w.env.get(name),
      set: async (name: string, value: string | undefined) => void (value === undefined ? w.env.delete(name) : w.env.set(name, value)),
    },
    clock: { now: async () => w.now, sleep: async () => undefined },
    ui: { toast: (text: string) => void w.toasts.push(text) },
    agent: { list: async () => (w.agents instanceof Error ? Promise.reject(w.agents) : w.agents) },
    command: {
      run: async ({ command }: { command: string }) => {
        if (w.exitRefused !== undefined) throw new Error(w.exitRefused)
        w.commands.push(command)
      },
    },
    fs: {
      read: async (path: string) => {
        const text = w.files.get(path)
        return text === undefined ? Promise.reject(new Error('ENOENT')) : text
      },
      write: async (path: string, text: string) => {
        if (w.failWrite?.(path, text) === true) throw new Error('EIO')
        w.writes.push({ path, text })
        w.files.set(path, text)
      },
    },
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

const MARKER = `${RUNTIME}/agent-models/restart/${RUN}.json`
const tickMinute = async ($: EngineInterface) => {
  for (let i = 0; i < 30; i += 1) await restartTick($)
}

test('B0 parentPid reads field 4 after a name with spaces and parentheses; isNewer compares by numbers', () => {
  expect(parentPid(stat(777))).toBe('777')
  expect(isNewer('2.1.333', '2.1.332')).toBe(true)
  expect(isNewer('2.1.40', '2.1.332')).toBe(false)
  expect(isNewer('2.10.0', '2.9.9')).toBe(true)
  expect(isNewer(undefined, '1.0.0')).toBe(false)
  expect(isNewer('x', '1.0.0')).toBe(false)
})

test('B1 started by the starter: the run id is kept, both variables leave; a press writes the marker (the root, not a shell cd) and runs exit', async () => {
  const w = worldOf()
  const $ = modOf(w)
  await detectStarter($)
  expect((await currentRestart($)).run).toEqual({ run: RUN, runPid: '777' })
  expect(w.env.has('AGENT_MODELS_RUN')).toBe(false)
  expect(w.env.has('AGENT_MODELS_RUN_PID')).toBe(false)
  await pressRestart($)
  expect(w.commands).toEqual(['exit'])
  expect(w.writes.at(-1)?.path).toBe(MARKER)
  expect(JSON.parse(w.writes.at(-1)!.text)).toEqual({ sessionId: 'sess-r', cwd: '/work/repo', pid: 4242, at: w.now, turns: 3 })
})

test('B2 a refused exit empties the marker and says why', async () => {
  const w = worldOf({ exitRefused: 'a dialog is open' })
  const $ = modOf(w)
  await detectStarter($)
  await pressRestart($)
  expect(w.files.get(MARKER)).toBe('{}')
  expect(w.toasts.at(-1)).toContain('a dialog is open')
})

test('B2b a running turn defers; running agents need a second press within 10 s', async () => {
  const w = worldOf({ agents: [{ status: 'running' }, { status: 'completed' }, { status: 'waiting' }] })
  const $ = modOf(w)
  await detectStarter($)
  setRestartBusy(true)
  try {
    await pressRestart($)
    expect(w.toasts.at(-1)).toBe(AFTER_TURN)
  } finally {
    setRestartBusy(false)
  }
  await pressRestart($)
  expect(w.toasts.at(-1)).toBe(agentsRunning(2))
  expect(w.commands).toEqual([])
  w.now += 11_000 // too late: asks again
  await pressRestart($)
  expect(w.commands).toEqual([])
  w.now += 3_000
  await pressRestart($)
  expect(w.commands).toEqual(['exit'])
})

test('B3 a wrong parent pid, or no variables: no run id, the variables still leave, a press says how to start', async () => {
  const w = worldOf()
  w.files.set('/proc/4242/stat', stat(1))
  const $ = modOf(w)
  await detectStarter($)
  expect((await currentRestart($)).run).toBeNull()
  expect(w.env.has('AGENT_MODELS_RUN')).toBe(false)
  await pressRestart($)
  expect(w.toasts.at(-1)).toBe(NO_STARTER)
  expect(w.writes).toEqual([])
})

test('B3b a -p run: a press does nothing', async () => {
  const w = worldOf()
  const $ = modOf(w)
  await detectStarter($)
  setRestartInteractive(false)
  try {
    await pressRestart($)
  } finally {
    setRestartInteractive(true)
  }
  expect(w.commands).toEqual([])
  expect(w.writes).toEqual([])
})

test('B3c in the band without a starter the button reads restart ▾ after the wake (1.13.1: it opens the set-up list)', async ($, on) => {
  await wakeWorld($, on)
  const ui = await mountBand($)
  const button = await ui.find({ type: 'Button', key: 'restart' })
  expect(button?.props.label).toBe('restart ▾')
  await ui.unmount()
})

test('C1 a newer linked Claude or a newer installed mod marks the button; an unreadable link marks nothing', async () => {
  const w = worldOf()
  const $ = modOf(w)
  await tickMinute($)
  expect((await currentRestart($)).view.needs).toBeUndefined()
  w.link = `${HOME}/.local/share/claude/versions/2.1.333\n`
  await tickMinute($)
  expect((await currentRestart($)).view.needs).toBe('restart ↑ 2.1.333')
  w.link = new Error('timeout')
  w.files.set(`${HOME}/.claude/plugins/installed_plugins.json`, JSON.stringify({ plugins: { 'agent-models@dew-flow-mods': [{ version: '1.13.1' }] } }))
  await tickMinute($)
  expect((await currentRestart($)).view.needs).toBe('restart ↑ mod 1.13.1')
  w.files.delete(`${HOME}/.claude/plugins/installed_plugins.json`)
  await tickMinute($)
  expect((await currentRestart($)).view.needs).toBeUndefined()
})

test('B2c a failed agent list is never taken as none: no marker, no exit, the reason', async () => {
  const w = worldOf({ agents: new Error('busy') })
  const $ = modOf(w)
  await detectStarter($)
  await pressRestart($)
  expect(w.commands).toEqual([])
  expect(w.writes).toEqual([])
  expect(w.toasts.at(-1)).toContain('busy')
})

test('B2d a refused exit whose marker cannot be emptied says that an exit now restarts', async () => {
  const w = worldOf({ exitRefused: 'queued', failWrite: (_p, text) => text === '{}' })
  const $ = modOf(w)
  await detectStarter($)
  await pressRestart($)
  expect(w.toasts.at(-1)).toContain('an exit now restarts')
})

test('B2e an empty XDG_RUNTIME_DIR counts as unset, as in the starter', async () => {
  const w = worldOf()
  w.env.set('XDG_RUNTIME_DIR', '')
  const $ = modOf(w)
  await detectStarter($)
  await pressRestart($)
  expect(w.writes.at(-1)?.path).toBe(`${HOME}/.cache/agent-models/restart/${RUN}.json`)
})

test('B3d a starter whose check cannot read /proc says that, not "needs claude-run"', async () => {
  const w = worldOf()
  w.files.delete('/proc/4242/stat')
  const $ = modOf(w)
  await detectStarter($)
  await pressRestart($)
  expect(w.toasts.at(-1)).toContain('the starter could not be checked')
})

test('P4 on Claude Code 2.1.334, which refuses the mod\'s $.fs read of its own /proc entry, the starter is still recognised', async () => {
  // 1.15.6 (todo/PLAN_agent_models_1_15_6.md): the parent pid of this process is read through `cat`.
  const w = worldOf()
  const base = modOf(w) as unknown as Record<string, Record<string, unknown>>
  const cats: string[][] = []
  const $ = {
    ...base,
    fs: {
      ...base.fs,
      read: async (path: string) => (path === '/proc/4242/stat' ? Promise.reject(new Error(`agent-models: $.fs.read(${path}) failed: UNHELD`)) : (base.fs?.read as (p: string) => Promise<string>)(path)),
    },
    process: {
      ...base.process,
      run: async (argv: string[]) => {
        if (argv[0] !== 'cat') return (base.process?.run as (a: string[]) => Promise<unknown>)(argv)
        cats.push(argv)
        const text = w.files.get(argv[1] ?? '')
        return text === undefined ? { exitCode: 1, stdout: '', stderr: `cat: ${argv[1]}: No such file or directory\n` } : { exitCode: 0, stdout: text, stderr: '' }
      },
    },
  } as unknown as EngineInterface
  await detectStarter($)
  expect(cats).toEqual([['cat', '/proc/4242/stat']])
  expect((await currentRestart($)).run).toEqual({ run: RUN, runPid: '777' })
  await pressRestart($)
  expect(w.toasts.join('\n')).not.toContain('the starter could not be checked')
  expect(w.writes.at(-1)?.path.endsWith(`/agent-models/restart/${RUN}.json`)).toBe(true) // the folder is the module's cached runtime dir
})

// 1.13.1: the set-up list (research/PLAN_agent_models_1_13_1.md)
test('U1 without the starter a press opens the set-up list (three rows); opening the login list closes it', async ($, on) => {
  await wakeWorld($, on)
  const ui = await mountBand($)
  await ui.press({ key: 'restart' })
  await ui.redraw()
  expect((await ui.find({ type: 'Button', key: 'restart' }))?.props.label).toBe('restart ▴')
  expect(await ui.find({ type: 'Button', key: 'restart-setup' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'restart-copy' })).toBeDefined()
  expect((await ui.findAll({ type: 'Text' })).some(t => t.text === WINDOWS_ROW)).toBe(true)
  await ui.press({ key: 'login' })
  await ui.redraw()
  expect(await ui.find({ type: 'Button', key: 'restart-setup' })).toBeUndefined()
  await ui.unmount()
})

const setupWorld = (extra: Partial<World> = {}) => {
  const w = worldOf(extra)
  const runs: string[][] = []
  const copies: string[] = []
  let answer: { exitCode: number; stdout: string; stderr: string } | Error = { exitCode: 0, stdout: 'added\n', stderr: '' }
  let copied: { isCopied: true } | { isCopied: false; reason: string } = { isCopied: true }
  const base = modOf(w) as unknown as Record<string, Record<string, unknown>>
  const $ = {
    ...base,
    process: { ...base.process, run: async (argv: string[]) => (runs.push(argv), answer instanceof Error ? Promise.reject(answer) : answer) },
    fs: { ...base.fs, exists: async (path: string) => w.files.has(path) },
    ui: { ...base.ui, copy: async ({ text }: { text: string }) => (copies.push(text), copied) },
  } as unknown as EngineInterface
  return { w, $, runs, copies, answer: (a: typeof answer) => void (answer = a), copied: (c: typeof copied) => void (copied = c) }
}

test('U2 set up runs this mod\'s setup script with the marketplace starter (a stable path); zsh names ~/.zshrc; no marketplace copy: refused', async () => {
  const s = setupWorld()
  s.w.files.set(`${HOME}/${MARKETPLACE_BIN}/claude-run.sh`, '#!')
  await pressSetup(s.$)
  expect(s.runs.at(-1)).toEqual(['bash', '/plugin/bin/claude-run-setup.sh', `${HOME}/.bashrc`, `${HOME}/${MARKETPLACE_BIN}/claude-run.sh`])
  expect(s.w.toasts.at(-1)).toBe(`added in ~/.bashrc — ${AFTER_SETUP}`)
  s.w.env.set('SHELL', '/usr/bin/zsh')
  s.answer({ exitCode: 0, stdout: 'already\n', stderr: '' })
  await pressSetup(s.$)
  expect(s.runs.at(-1)?.[2]).toBe(`${HOME}/.zshrc`)
  expect(s.w.toasts.at(-1)).toBe(`already set up in ~/.zshrc — ${AFTER_SETUP}`)
  s.w.files.delete(`${HOME}/${MARKETPLACE_BIN}/claude-run.sh`)
  const before = s.runs.length
  await pressSetup(s.$)
  await pressCopy(s.$)
  expect(s.runs.length).toBe(before)
  expect(s.copies).toEqual([])
  expect(s.w.toasts.slice(-2)).toEqual([NO_MARKETPLACE, NO_MARKETPLACE])
})

test('U2b zsh with ZDOTDIR writes $ZDOTDIR/.zshrc; CLAUDE_CONFIG_DIR moves the marketplace copy', async () => {
  const s = setupWorld()
  s.w.env.set('SHELL', '/bin/zsh')
  s.w.env.set('ZDOTDIR', '/cfg/zsh/')
  s.w.env.set('CLAUDE_CONFIG_DIR', '/cfg/claude')
  s.w.files.set('/cfg/claude/plugins/marketplaces/dew-flow-mods/plugins/agent-models/bin/claude-run.sh', '#!')
  await pressSetup(s.$)
  expect(s.runs.at(-1)).toEqual(['bash', '/plugin/bin/claude-run-setup.sh', '/cfg/zsh/.zshrc', '/cfg/claude/plugins/marketplaces/dew-flow-mods/plugins/agent-models/bin/claude-run.sh'])
  expect(s.w.toasts.at(-1)).toBe(`added in /cfg/zsh/.zshrc — ${AFTER_SETUP}`)
})

test('U3 copy puts the same call on the clipboard as one quoted line, with what to do; a refused copy says why', async () => {
  const s = setupWorld()
  s.w.env.set('HOME', "/home/o'neil")
  s.w.files.set(`/home/o'neil/${MARKETPLACE_BIN}/claude-run.sh`, '#!')
  await pressCopy(s.$)
  expect(s.copies.at(-1)).toBe(`bash '/plugin/bin/claude-run-setup.sh' '/home/o'\\''neil/.bashrc' '/home/o'\\''neil/${MARKETPLACE_BIN}/claude-run.sh'`)
  expect(s.w.toasts.at(-1)).toBe(`copied — paste into a terminal, press Enter, then ${AFTER_SETUP}`)
  s.copied({ isCopied: false, reason: 'no-clipboard' })
  await pressCopy(s.$)
  expect(s.w.toasts.at(-1)).toBe('restart: not copied (no-clipboard)')
})

test('U4 a failed setup says why (its first error line) and claims nothing', async () => {
  const s = setupWorld()
  s.w.files.set(`${HOME}/${MARKETPLACE_BIN}/claude-run.sh`, '#!')
  s.answer({ exitCode: 1, stdout: '', stderr: 'claude-run-setup: no starter at /x\nmore' })
  await pressSetup(s.$)
  expect(s.w.toasts.at(-1)).toBe('restart: set up failed: claude-run-setup: no starter at /x')
  s.answer(new Error('timeout'))
  await pressSetup(s.$)
  expect(s.w.toasts.at(-1)).toContain('set up failed: timeout')
  expect(shellWord("a'b")).toBe(`'a'\\''b'`)
})


// 1.13.2: the restored session and the installed version told at the top right
test("R1 a resumed launch tells the session was restored (short id, folder); without the starter check nothing; the variable leaves", async () => {
  const w = worldOf()
  w.env.set("AGENT_MODELS_RESUMED", "sess-r")
  const $ = modOf(w)
  await detectStarter($)
  expect(w.toasts).toContain(restoredNote("sess-r", "/work/repo"))
  expect(restoredNote("0123456789abcdef", "/work/repo/")).toBe("restart: session 01234567 restored in repo")
  expect(w.env.has("AGENT_MODELS_RESUMED")).toBe(false)
  const w2 = worldOf() // a wrong parent pid: no starter, no message
  w2.env.set("AGENT_MODELS_RESUMED", "sess-r")
  w2.files.set("/proc/4242/stat", stat(1))
  await detectStarter(modOf(w2))
  expect(w2.toasts.filter(t => t.includes("restored"))).toEqual([])
})

test("M2 a newer installed version is told once: restart to load it", async () => {
  const w = worldOf()
  const $ = modOf(w)
  await tickMinute($)
  w.link = `${HOME}/.local/share/claude/versions/2.1.334\n`
  await tickMinute($)
  await tickMinute($)
  expect(w.toasts.filter(t => t.includes("is installed"))).toEqual(["agent-models: Claude Code 2.1.334 is installed — press restart to load it"])
})

// 1.15.0 (the owner, 2026-12-01): with the starter, restart ▾ opens a list with `restart now` and the auto row
test('U6 with the starter restart ▾ opens restart now and the auto row; the auto row turns auto over', async ($, on) => {
  const env = new Map([['AGENT_MODELS_RUN', RUN], ['AGENT_MODELS_RUN_PID', '777'], ['HOME', HOME]])
  on('env.get', (_, e) => ({ value: env.get(e.name) }))
  on('env.set', (_, e, next) => {
    env.delete(e.name)
    return next(e)
  })
  on('process.hookEnv', () => ({ value: { CLAUDE_PID: '4242' } }))
  on('fs.read', (_, e) => (e.path === '/proc/4242/stat' ? { value: stat(777) } : { deny: 'ENOENT' }))
  await wakeWorld($, on)
  const ui = await mountBand($)
  for (let i = 0; i < 200 && env.has('AGENT_MODELS_RUN'); i += 1) await Promise.resolve() // the starter check at the start
  await ui.redraw()
  expect((await ui.find({ type: 'Button', key: 'restart' }))?.props.label).toBe('restart ▾')
  expect(await ui.find({ type: 'Button', key: 'restart-auto' })).toBeUndefined() // no separate auto button in the row
  await ui.press({ key: 'restart' })
  await ui.redraw()
  expect((await ui.find({ type: 'Button', key: 'restart-now' }))?.props.label).toBe('restart now')
  expect((await ui.find({ type: 'Button', key: 'restart-auto' }))?.props.label).toBe('  auto: off')
  expect(await ui.find({ type: 'Button', key: 'restart-setup' })).toBeUndefined()
  await ui.press({ key: 'restart-auto' })
  for (let i = 0; i < 200; i += 1) await Promise.resolve()
  await ui.redraw()
  expect((await ui.find({ type: 'Button', key: 'restart-auto' }))?.props.label).toBe('● auto: on')
  await ui.unmount()
})
