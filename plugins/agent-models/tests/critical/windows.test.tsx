// Restart, automatic restart and keys on native Windows, with a fake `$` (the test kit's engine `$` has no session, process, fs, env or
// store nouns). The fake answers the fixed PowerShell scripts by their text and reads the pid from the environment, as PowerShell would.
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { busyReason, noteStop, noteTurnEnd, resetAuto } from '../../hooks/auto-restart'
import { isGuardedCall, resetKeysProcess } from '../../hooks/keys'
import { WIN_ACL, WIN_WRITE, folderOf, resetKeysStore, writeShared } from '../../hooks/keys-store'
import { PS_UTF8, resetPlatform } from '../../hooks/platform'
import { WIN_CHILDREN, WIN_PROCESS } from '../../hooks/procs'
import { detectStarter, pressCopy, pressRestart, pressSetup, setRestartBusy } from '../../hooks/restart'

const PS = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const RUN = '0123456789abcdef'

type Proc = { parent: string; start: string; args?: string; name?: string }
type World = {
  procs: Map<string, Proc>
  files: Map<string, string>
  env: Map<string, string>
  store: Map<string, unknown>
  acl: { owner: string; broad: string[] }
  failPs?: boolean
  commands: string[]
  info: unknown
  now: number
}

const worldOf = (extra: Partial<World> = {}): World => ({
  procs: new Map([['4242', { parent: '777', start: '639316426283034520', name: 'claude.exe' }], ['777', { parent: '1', start: '639316426283000000', name: 'powershell.exe' }]]),
  files: new Map(),
  env: new Map([['USERPROFILE', 'C:\\Users\\ann'], ['HOME', '/c/Users/ann'], ['USERNAME', 'ann'], ['USERDOMAIN', 'PC'], ['LOCALAPPDATA', 'C:\\Users\\ann\\AppData\\Local'], ['ProgramData', 'C:\\ProgramData'], ['SystemRoot', 'C:\\Windows'], ['AGENT_MODELS_RUN', RUN], ['AGENT_MODELS_RUN_PID', '777']]),
  store: new Map(),
  acl: { owner: 'S-1-5-32-544', broad: [] },
  commands: [],
  info: { platform: 'windows', state: { status: 'idle' } },
  now: 10_000_000,
  ...extra,
})

const done = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' })
const json = (v: unknown) => done(`${JSON.stringify(v)}\r\n`)

/** What PowerShell answers to one of the mod's fixed scripts. */
const powershell = (w: World, script: string, env: Record<string, string>, stdin: string) => {
  if (w.failPs === true) throw new Error('the command did not end in 15000 ms')
  const pid = env.AM_PID ?? ''
  const proc = w.procs.get(pid)
  if (script === WIN_PROCESS) return json(proc === undefined ? { gone: true } : { parent: proc.parent, start: proc.start })
  if (script === WIN_CHILDREN) {
    const children = [...w.procs.entries()].filter(([, p]) => p.parent === pid).map(([k, p]) => ({ pid: k, age: 5, args: p.args ?? null, name: p.name ?? null }))
    return json({ me: '9999', kids: [...children, { pid: '9999', age: 0, args: 'powershell.exe -NoProfile', name: 'powershell.exe' }] })
  }
  if (script === WIN_ACL) return json([{ path: 'C:\\ProgramData\\claude-keys', isFile: false, owner: w.acl.owner, bad: w.acl.broad }, { path: 'C:\\ProgramData\\claude-keys\\keys.json', isFile: true, owner: 'S-1-5-21-1-2-3-1001', bad: [] }])
  if (script === WIN_WRITE) {
    w.files.set((env.AM_PATH ?? '').replace(/\\/g, '/'), stdin)
    return done()
  }
  throw new Error(`unexpected script ${script.slice(0, 40)}`)
}

const modOf = (w: World): EngineInterface => {
  const state = new Map<string, { value: unknown; version: number }>()
  const fake = {
    plugin: { root: 'C:/plugin' },
    session: {
      id: async () => 'sess-w', root: async () => 'C:\\work\\repo', turns: async () => 2,
      info: async () => (w.info instanceof Error ? Promise.reject(w.info) : w.info),
      machine: async () => Promise.reject(new Error('not bound')),
    },
    process: {
      hookEnv: async () => ({ CLAUDE_PID: '4242' }),
      run: async (argv: string[], init?: { env?: Record<string, string>; stdin?: string }) => {
        if (argv[0] !== PS) throw new Error(`unexpected ${argv.join(' ')}`)
        return powershell(w, (argv.at(-1) ?? '').replace(PS_UTF8, ''), init?.env ?? {}, init?.stdin ?? '')
      },
    },
    env: {
      get: async (name: string) => w.env.get(name),
      set: async (name: string, value: string | undefined) => void (value === undefined ? w.env.delete(name) : w.env.set(name, value)),
    },
    clock: { now: async () => w.now, sleep: async () => undefined },
    ui: { toast: () => undefined },
    agent: { list: async () => [] },
    prompt: { read: async () => ({ text: '', cursor: 0 }) },
    command: { run: async ({ command }: { command: string }) => void w.commands.push(command) },
    store: { get: async (k: string) => w.store.get(k), set: async (k: string, v: unknown) => void w.store.set(k, v), delete: async (k: string) => void w.store.delete(k), keys: async () => [...w.store.keys()] },
    fs: {
      read: async (path: string) => w.files.get(path) ?? Promise.reject(new Error('ENOENT: no such file')),
      write: async (path: string, text: string) => void w.files.set(path, text),
      exists: async (path: string) => w.files.has(path) || [...w.files.keys()].some(k => k.startsWith(`${path}/`)),
      stat: async (path: string) => {
        const text = w.files.get(path)
        return text === undefined ? Promise.reject(new Error('ENOENT')) : { kind: 'file', size: text.length, mtimeMs: 0, isLink: false }
      },
    },
    state: {
      get: async (ref: { key: string }) => state.get(ref.key) ?? { value: undefined, version: 0 },
      set: async (ref: { key: string }, value: unknown) => {
        const version = (state.get(ref.key)?.version ?? 0) + 1
        state.set(ref.key, { value, version })
        return { isSet: true, version }
      },
    },
  }
  return fake as unknown as EngineInterface
}

/** A new process on Windows. */
const fresh = (w: World): EngineInterface => {
  resetPlatform()
  resetKeysStore()
  resetKeysProcess()
  resetAuto()
  return modOf(w)
}

const NOT_BOUND = new Error('not bound')
const platforms: { name: string; info?: unknown; env?: [string, string | undefined] }[] = [
  { name: 'the engine says Windows (its word counts over the environment)', env: ['OS', 'Linux'] },
  { name: 'the engine cannot say it, the environment does', info: NOT_BOUND, env: ['OS', 'Windows_NT'] },
  { name: 'only the drive letter of the mod folder says it', info: NOT_BOUND },
  { name: 'LOCALAPPDATA is not set (USERPROFILE is used, never the HOME of Git Bash)', env: ['LOCALAPPDATA', undefined] },
]
for (const c of platforms) {
  test(`on Windows a press writes the marker where the starter looks for it, then ends Claude: ${c.name}`, async () => {
    const w = worldOf(c.info === undefined ? {} : { info: c.info })
    if (c.env?.[1] !== undefined) w.env.set(c.env[0], c.env[1])
    else if (c.env !== undefined) w.env.delete(c.env[0])
    const $ = fresh(w)
    await detectStarter($)
    await pressRestart($)
    expect(w.commands).toEqual(['exit'])
    expect([...w.files.keys()]).toEqual([`C:/Users/ann/AppData/Local/agent-models/restart/${RUN}.json`])
    expect(JSON.parse([...w.files.values()][0] ?? '{}')).toMatchObject({ sessionId: 'sess-w', cwd: 'C:\\work\\repo', turns: 2 })
  })
}

const children: { name: string; child?: { args: string; name: string }; failPs?: boolean; reason: string | undefined }[] = [
  { name: 'only the check itself runs', reason: undefined },
  { name: 'an MCP server runs (cmd.exe)', child: { args: 'cmd /c npx -y some-mcp', name: 'cmd.exe' }, reason: undefined },
  { name: 'a PowerShell command runs', child: { args: 'powershell.exe -Command Start-Sleep 999', name: 'powershell.exe' }, reason: 'a background command runs' },
  { name: 'a bash command runs', child: { args: 'C:\\Git\\bin\\bash.exe -c sleep 999', name: 'bash.exe' }, reason: 'a background command runs' },
  { name: 'the children cannot be read', failPs: true, reason: 'the background commands are not known' },
]
for (const c of children) {
  test(`on Windows the automatic restart ${c.reason === undefined ? 'may run' : 'is held'} when ${c.name}`, async () => {
    const w = worldOf()
    if (c.child !== undefined) w.procs.set('6000', { parent: '4242', start: '1', ...c.child })
    const $ = fresh(w)
    setRestartBusy(false)
    await noteStop($, { background_tasks: [], session_crons: [] })
    noteTurnEnd(w.now - 180_000)
    w.failPs = c.failPs
    expect(await busyReason($, w.now)).toBe(c.reason)
  })
}

const SHARED = 'C:/ProgramData/claude-keys'
const sharedWorld = (acl?: World['acl']): World => {
  const w = worldOf(acl === undefined ? {} : { acl })
  w.files.set(`${SHARED}/keys.json`, '[]')
  w.files.set(`${SHARED}/state/.keep`, '')
  return w
}

test('on Windows the shared folder is used, and written through PowerShell, when nobody else can open it', async () => {
  const w = sharedWorld()
  const $ = fresh(w)
  expect(await folderOf($)).toEqual({ kind: 'shared', dir: SHARED })
  await writeShared($, `${SHARED}/state/reading.k1.json`, '{"at":1}')
  expect(w.files.get(`${SHARED}/state/reading.k1.json`)).toBe('{"at":1}')
})

for (const c of [
  { name: 'every user of the machine may read it', acl: { owner: 'S-1-5-32-544', broad: ['S-1-5-32-545'] }, reason: /lets S-1-5-32-545 in/ },
  { name: 'another user made it', acl: { owner: 'S-1-5-21-1-2-3-1001', broad: [] }, reason: /not owned by Administrators/ },
]) {
  test(`on Windows a shared folder that others can open is not used: ${c.name}`, async () => {
    const folder = await folderOf(fresh(sharedWorld(c.acl)))
    expect(folder.kind).toBe('personal')
    expect(folder.sharedReason).toMatch(c.reason)
  })
}

test('on Windows no tool may read the keys: with backslashes, in any letter case, from a folder above them, through PowerShell', () => {
  const calls: [string, Record<string, string>, boolean][] = [
    ['Read', { file_path: 'C:\\Users\\ann\\.config\\claude-tokens\\keys.json' }, true],
    ['Read', { file_path: 'C:\\ProgramData\\Claude-Keys\\keys.json' }, true],
    ['PowerShell', { command: 'Get-Content C:\\ProgramData\\claude-keys\\keys.json' }, true],
    ['PowerShell', { command: 'Get-Content $env:USERPROFILE\\.config\\claude-tokens\\keys.json' }, true],
    ['Grep', { pattern: 'x', path: 'C:\\Users\\ann' }, true],
    ['Glob', { pattern: '*', path: 'C:\\ProgramData' }, true],
    ['Grep', { pattern: 'x', path: 'C:\\work\\repo' }, false],
  ]
  for (const [tool, input, isRefused] of calls) expect(isGuardedCall(tool, input), `${tool} ${JSON.stringify(input)}`).toBe(isRefused)
})

const PS7 = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'
const DOCS = 'C:\\Users\\ann\\Documents\\'
const setups: { name: string; has7: boolean; exits: Record<string, number>; said: RegExp; silent?: RegExp; dumb7?: boolean }[] = [
  { name: '5.1 forbids scripts, 7 does not', has7: true, exits: { [PS]: 4, [PS7]: 0 }, said: /Windows PowerShell: set up of .* failed: no scripts here; PowerShell 7: added in .* open a new PowerShell 7 window/ },
  { name: 'both refuse', has7: true, exits: { [PS]: 4, [PS7]: 3 }, said: /Windows PowerShell: set up .* failed.*; PowerShell 7: set up .* failed/, silent: /open a new/ },
  { name: '7 does not name its profile', has7: true, dumb7: true, exits: { [PS]: 0 }, said: /PowerShell 7: its profile path was not read: .*Windows PowerShell: added in .* open a new Windows PowerShell window/ },
  { name: 'only 5.1 is there', has7: false, exits: { [PS]: 0 }, said: /Windows PowerShell: added in .* open a new Windows PowerShell window/, silent: /PowerShell 7/ },
]
for (const c of setups) {
  test(`set up and its copied line treat each PowerShell by itself, with its own host: ${c.name}`, async () => {
    const w = worldOf()
    w.env.set('ProgramFiles', 'C:\\Program Files')
    const base = fresh(w) as unknown as Record<string, Record<string, unknown>>
    const ran: string[][] = []
    const told: string[] = []
    let copied = ''
    const $ = {
      ...base,
      process: {
        ...base.process,
        run: async (argv: string[]) => {
          const exe = argv[0] ?? ''
          if (c.dumb7 === true && exe === PS7) throw new Error('timeout')
          if (!argv.includes('-File')) return done(argv.some(a => a.includes('ExecutionPolicy')) && !argv.some(a => a.includes('$PROFILE')) ? 'RemoteSigned' : `${DOCS}${exe === PS7 ? 'PowerShell' : 'WindowsPowerShell'}\\profile.ps1`)
          ran.push(argv)
          return c.exits[exe] === 0 ? done('added\r\n') : { exitCode: c.exits[exe] ?? 1, stdout: '', stderr: 'no scripts here\r\n' }
        },
      },
      fs: { ...base.fs, exists: async (path: string) => (/pwsh\.exe$/.test(path) ? c.has7 : true) },
      ui: { toast: (text: string) => void told.push(text), copy: async ({ text }: { text: string }) => ((copied = text), { isCopied: true }) },
    } as unknown as EngineInterface
    await pressSetup($)
    const pairs = c.has7 && c.dumb7 !== true ? [[PS, `${DOCS}WindowsPowerShell\\profile.ps1`], [PS7, `${DOCS}PowerShell\\profile.ps1`]] : [[PS, `${DOCS}WindowsPowerShell\\profile.ps1`]]
    expect(ran.map(argv => [argv[0], argv[argv.indexOf('-File') + 2]])).toEqual(pairs)
    expect(told.at(-1)).toMatch(c.said)
    if (c.silent !== undefined) expect(told.at(-1)).not.toMatch(c.silent)
    await pressCopy($)
    if (c.dumb7 === true) expect(told.at(-1)).toMatch(/copied .* open a new Windows PowerShell window .*PowerShell 7: its profile path was not read/)
    const lines = copied.split('; ')
    expect(lines).toHaveLength(pairs.length)
    pairs.forEach(([exe, profile], i) => {
      expect(lines[i]?.startsWith(`& '${exe}' `)).toBe(true)
      expect(lines[i]).toContain(`'${profile}'`)
    })
  })
}
