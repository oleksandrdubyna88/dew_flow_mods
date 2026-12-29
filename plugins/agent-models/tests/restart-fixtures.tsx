import type { EngineInterface } from 'claude-code'

import { restartTick } from '../hooks/restart'

// The world under the restart button: a fake `$` (the test kit's engine `$` has no fs, session or env-write nouns) of a Claude (pid 4242)
// started by the starter (pid 777). Not a test file.

export const HOME = '/home/u'
export const RUNTIME = '/run/user/1000'
export const RUN = '0123456789abcdef'
export const MARKER = `${RUNTIME}/agent-models/restart/${RUN}.json`

export type World = {
  env: Map<string, string>
  files: Map<string, string>
  writes: { path: string; text: string }[]
  toasts: string[]
  commands: string[]
  agents: { status: string }[] | Error
  link: string | Error // what `readlink` answers for the launcher link
  now: number
}

/** A `/proc/<pid>/stat` text with spaces and parentheses in the process name. */
export const stat = (ppid: number): string => `4242 (claude (x) y) S ${ppid} 4242 4242 0 -1 4194560 0 0 0 0`

export const worldOf = (extra: Partial<World> = {}): World => ({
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

export const modOf = (w: World): EngineInterface => {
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
    command: { run: async ({ command }: { command: string }) => void w.commands.push(command) },
    fs: {
      read: async (path: string) => {
        const text = w.files.get(path)
        return text === undefined ? Promise.reject(new Error('ENOENT')) : text
      },
      write: async (path: string, text: string) => {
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

/** One minute: the check of the installed versions runs once. */
export const tickMinute = async ($: EngineInterface): Promise<void> => {
  for (let i = 0; i < 30; i += 1) await restartTick($)
}
