// W1-W5 (1.15.0, research/PLAN_agent_models_1_15_0.md): the mod on native Windows with a fake `$` (the test kit's engine `$` has no
// session, process, fs, env or store nouns, so the fake is cast to EngineInterface as in restart.test.tsx). The fake answers the
// fixed PowerShell scripts by their text and reads the pid from the environment, as Windows PowerShell would.
import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { busyReason, noteStop, noteTurnEnd, resetAuto } from '../hooks/auto-restart'
import { isGuardedCall, resetKeysProcess } from '../hooks/keys'
import { WIN_ACL, WIN_REMOVE, WIN_WRITE, folderOf, liveCounts, resetKeysStore, sharedDirOf, writeShared } from '../hooks/keys-store'
import { PS_UTF8, homeOf, isWindows, powershellPath, resetPlatform, runtimeDir, userOf } from '../hooks/platform'
import { WIN_CHILDREN, WIN_PROCESS, childrenOf, processInfo } from '../hooks/procs'
import { POLICY_SCRIPT, blockingPolicy, currentRestart, detectStarter, installedNeeds, pressRestart, psSetupLine, psWord, setRestartBusy } from '../hooks/restart'

const PS = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const RUN = '0123456789abcdef'

type Proc = { parent: string; start: string; args?: string; name?: string }
type World = {
  procs: Map<string, Proc>
  files: Map<string, { text: string; size?: number; mtimeMs?: number }>
  env: Map<string, string>
  store: Map<string, unknown>
  runs: { argv: string[]; env?: Record<string, string>; stdin?: string }[]
  acl: { owner: string; broad: string[] }
  policy: string
  version: string
  failPs?: boolean
  toasts: string[]
  commands: string[]
  info: unknown
  now: number
}

const worldOf = (extra: Partial<World> = {}): World => ({
  procs: new Map([['4242', { parent: '777', start: '639316426283034520', name: 'claude.exe' }], ['777', { parent: '1', start: '639316426283000000', name: 'powershell.exe' }]]),
  files: new Map([
    ['C:/plugin/.claude-plugin/plugin.json', { text: JSON.stringify({ version: '1.15.0' }) }],
    ['C:/Users/ann/.local/bin/claude.exe', { text: 'MZ', size: 100, mtimeMs: 1 }],
  ]),
  env: new Map([['USERPROFILE', 'C:\\Users\\ann'], ['HOME', '/c/Users/ann'], ['USERNAME', 'ann'], ['USERDOMAIN', 'PC'], ['LOCALAPPDATA', 'C:\\Users\\ann\\AppData\\Local'], ['ProgramData', 'C:\\ProgramData'], ['SystemRoot', 'C:\\Windows'], ['AGENT_MODELS_RUN', RUN], ['AGENT_MODELS_RUN_PID', '777']]),
  store: new Map(),
  runs: [],
  acl: { owner: 'S-1-5-32-544', broad: [] },
  policy: 'RemoteSigned',
  version: '2.1.331',
  toasts: [],
  commands: [],
  info: { platform: 'windows', state: { status: 'idle' } },
  now: 10_000_000,
  ...extra,
})

const json = (v: unknown) => ({ exitCode: 0, stdout: `${JSON.stringify(v)}\r\n`, stderr: '' })

const modOf = (w: World): EngineInterface => {
  const fake = {
    plugin: { root: 'C:/plugin' },
    session: {
      id: async () => 'sess-w', root: async () => 'C:\\work\\repo', turns: async () => 2, version: async () => ({ version: '2.1.330' }),
      info: async () => w.info,
      machine: async () => ({ sysname: 'Windows_NT', release: '10.0', machine: 'x86_64', packageManagers: [], runtimes: [] }),
    },
    process: {
      hookEnv: async () => ({ CLAUDE_PID: '4242' }),
      run: async (argv: string[], init?: { env?: Record<string, string>; stdin?: string }) => {
        w.runs.push({ argv, ...(init?.env === undefined ? {} : { env: init.env }), ...(init?.stdin === undefined ? {} : { stdin: init.stdin }) })
        if (argv[0] === PS) {
          if (w.failPs === true) throw new Error('the command did not end in 15000 ms')
          const script = (argv.at(-1) ?? '').replace(PS_UTF8, '')
          const pid = init?.env?.AM_PID ?? ''
          if (script === WIN_PROCESS) {
            const p = w.procs.get(pid)
            return json(p === undefined ? { gone: true } : { parent: p.parent, start: p.start })
          }
          if (script === WIN_CHILDREN) {
            if (!w.procs.has(pid)) return json({ gone: true })
            const kids = [...w.procs.entries()].filter(([, p]) => p.parent === pid).map(([k, p]) => ({ pid: k, age: 5, args: p.args ?? null, name: p.name ?? null }))
            return json({ me: '9999', kids: [...kids, { pid: '9999', age: 0, args: 'powershell.exe -NoProfile', name: 'powershell.exe' }] })
          }
          if (script === WIN_ACL) return json([{ path: 'C:\\ProgramData\\claude-keys', isFile: false, owner: w.acl.owner, bad: w.acl.broad }, { path: 'C:\\ProgramData\\claude-keys\\keys.json', isFile: true, owner: 'S-1-5-21-1-2-3-1001', bad: [] }])
          if (script === WIN_WRITE) {
            w.files.set((init?.env?.AM_PATH ?? '').replace(/\\/g, '/'), { text: init?.stdin ?? '', mtimeMs: w.now })
            return { exitCode: 0, stdout: '', stderr: '' }
          }
          if (script === WIN_REMOVE) {
            w.files.delete((init?.env?.AM_PATH ?? '').replace(/\\/g, '/'))
            return { exitCode: 0, stdout: '', stderr: '' }
          }
          if (script === POLICY_SCRIPT) return { exitCode: 0, stdout: `${w.policy}\r\n`, stderr: '' }
          throw new Error(`unexpected script ${script.slice(0, 40)}`)
        }
        if (argv[0] === 'C:\\Users\\ann\\.local\\bin\\claude.exe' && argv[1] === '--version') return { exitCode: 0, stdout: `${w.version} (Claude Code)\n`, stderr: '' }
        throw new Error(`unexpected ${argv.join(' ')}`)
      },
    },
    env: {
      get: async (name: string) => w.env.get(name),
      set: async (name: string, value: string | undefined) => void (value === undefined ? w.env.delete(name) : w.env.set(name, value)),
    },
    clock: { now: async () => w.now, sleep: async () => undefined },
    ui: { toast: (text: string) => void w.toasts.push(text) },
    agent: { list: async () => [] },
    prompt: { read: async () => ({ text: '', cursor: 0 }) },
    command: { run: async ({ command }: { command: string }) => void w.commands.push(command) },
    store: { get: async (k: string) => w.store.get(k), set: async (k: string, v: unknown) => void w.store.set(k, v), delete: async (k: string) => void w.store.delete(k), keys: async () => [...w.store.keys()] },
    fs: {
      read: async (path: string) => {
        const f = w.files.get(path)
        return f === undefined ? Promise.reject(new Error('ENOENT: no such file')) : f.text
      },
      write: async (path: string, text: string) => void w.files.set(path, { text }),
      exists: async (path: string) => w.files.has(path) || [...w.files.keys()].some(k => k.startsWith(`${path}/`)),
      stat: async (path: string) => {
        const f = w.files.get(path)
        return f === undefined ? Promise.reject(new Error('ENOENT')) : { kind: 'file', size: f.size ?? f.text.length, mtimeMs: f.mtimeMs ?? 0, isLink: false }
      },
      list: async (dir: string) => [...w.files.entries()].filter(([p]) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/')).map(([p, f]) => ({ name: p.slice(dir.length + 1), kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs ?? 0, isLink: false })),
    },
    state: (() => {
      const state = new Map<string, { value: unknown; version: number }>()
      return {
        get: async (ref: { key: string }) => state.get(ref.key) ?? { value: undefined, version: 0 },
        set: async (ref: { key: string }, value: unknown) => {
          const cur = state.get(ref.key) ?? { value: undefined, version: 0 }
          state.set(ref.key, { value, version: cur.version + 1 })
          return { isSet: true, version: cur.version + 1 }
        },
      }
    })(),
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

test('W1 the platform: Windows by info().platform, else machine(); USERPROFILE before HOME; DOMAIN-USER; LOCALAPPDATA; the absolute powershell.exe', async () => {
  const w = worldOf()
  const $ = fresh(w)
  expect(await isWindows($)).toBe(true)
  expect(await homeOf($)).toBe('C:/Users/ann')
  expect(await userOf($)).toBe('PC-ann')
  expect(await runtimeDir($)).toBe('C:/Users/ann/AppData/Local/agent-models')
  expect(await powershellPath($)).toBe(PS)
  const noInfo = worldOf({ info: {} })
  expect(await isWindows(fresh(noInfo))).toBe(true) // by uname: Windows_NT
  const linux = worldOf({ info: { platform: 'linux' } })
  expect(await isWindows(fresh(linux))).toBe(false)
  // a failed question is never kept as "not Windows": the environment answers, and the engine is asked again
  const failing = worldOf({ info: new Error('not bound') as unknown })
  const $f = fresh(failing) as unknown as { session: { info: () => Promise<unknown>; machine: () => Promise<unknown> } }
  $f.session.info = () => Promise.reject(new Error('not bound'))
  $f.session.machine = () => Promise.reject(new Error('not bound'))
  failing.env.set('OS', 'Windows_NT')
  expect(await isWindows($f as unknown as EngineInterface)).toBe(true)
  failing.env.delete('OS') // no OS either: this mod's own folder (C:/plugin) says Windows, never a guess of Linux
  expect(await isWindows($f as unknown as EngineInterface)).toBe(true)
})

test('W2 process facts on Windows: parent and start, gone, the children without the check itself, the pid in the environment only', async () => {
  const w = worldOf()
  w.procs.set('5000', { parent: '4242', start: '1', args: 'C:\\Program Files\\Git\\bin\\bash.exe -c source C:/Users/ann/.claude/shell-snapshots/snapshot-bash-1.sh && sleep 999', name: 'bash.exe' })
  const $ = fresh(w)
  expect(await processInfo($, 4242)).toEqual({ parent: '777', start: '639316426283034520' })
  expect(await processInfo($, 1234)).toBeUndefined()
  const kids = await childrenOf($, '4242')
  expect(kids?.map(k => k.pid)).toEqual(['5000']) // the check's own powershell.exe is left out
  const call = w.runs.find(r => r.argv.at(-1) === `${PS_UTF8}${WIN_PROCESS}`)
  expect(call?.argv.slice(0, 7)).toEqual([PS, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `${PS_UTF8}${WIN_PROCESS}`])
  expect(call?.env?.AM_PID).toBe('4242')
  expect(call?.env?.PSModulePath).toBe('C:\\Program Files\\WindowsPowerShell\\Modules;C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules') // 5.1's own modules, never 7's
  expect(WIN_PROCESS).not.toMatch(/4242/)
  w.failPs = true
  expect(await childrenOf($, '4242')).toBeUndefined()
})

test('W3 the restart on Windows: the starter check by the parent pid, the marker under LOCALAPPDATA, the PowerShell line, the policy, the mark from claude.exe --version', async () => {
  const w = worldOf()
  const $ = fresh(w)
  await detectStarter($)
  expect((await currentRestart($)).run).toEqual({ run: RUN, runPid: '777', runStart: '639316426283000000' })
  await pressRestart($)
  expect(w.commands).toEqual(['exit'])
  expect(JSON.parse(w.files.get(`C:/Users/ann/AppData/Local/agent-models/restart/${RUN}.json`)?.text ?? '{}')).toMatchObject({ sessionId: 'sess-w', cwd: 'C:\\work\\repo', turns: 2 })
  expect(psSetupLine({ setup: 'C:/p/bin/claude-run-setup.ps1', profile: "C:\\Users\\O'Brien\\Documents\\WindowsPowerShell\\profile.ps1", starter: 'C:/m/bin/claude-run.ps1' }))
    .toBe("powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:\\p\\bin\\claude-run-setup.ps1' 'C:\\Users\\O''Brien\\Documents\\WindowsPowerShell\\profile.ps1' 'C:\\m\\bin\\claude-run.ps1'")
  expect(await blockingPolicy($)).toBeUndefined()
  expect(psWord('C:\\OneDrive - O\u2019Reilly\\x')).toBe("'C:\\OneDrive - O\u2019\u2019Reilly\\x'") // the curly quote doubled too
  const blocked = worldOf({ policy: 'Undefined', now: w.now + 120_000 }) // the policy is asked once a minute
  expect(await blockingPolicy(fresh(blocked))).toBe('Undefined')
  // the mark: claude.exe --version once per change of the file
  expect((await installedNeeds($)).needs).toBe('restart ↑ 2.1.331')
  const versions = () => w.runs.filter(r => r.argv[1] === '--version').length
  await installedNeeds($)
  expect(versions()).toBe(1)
  w.files.set('C:/Users/ann/.local/bin/claude.exe', { text: 'MZ', size: 101, mtimeMs: 2 })
  w.version = '2.1.330'
  expect((await installedNeeds($)).needs).toBeUndefined()
  expect(versions()).toBe(2)
  // a wrong parent: no starter
  const other = worldOf({ procs: new Map([['4242', { parent: '1', start: 's' }]]) })
  const $o = fresh(other)
  await detectStarter($o)
  expect((await currentRestart($o)).run).toBeNull()
})

test('W4 the auto restart on Windows: a snapshot command or a PowerShell child holds it; a cmd.exe (MCP) child and the check itself do not; a failed check holds it', async () => {
  const quiet = async (kid?: Proc) => {
    const w = worldOf()
    if (kid !== undefined) w.procs.set('6000', kid)
    const $ = fresh(w)
    setRestartBusy(false)
    await noteStop($, { background_tasks: [], session_crons: [] })
    noteTurnEnd(w.now - 180_000)
    return { w, $ }
  }
  const mcp = await quiet({ parent: '4242', start: '1', args: 'cmd /c npx -y some-mcp', name: 'cmd.exe' })
  expect(await busyReason(mcp.$, mcp.w.now)).toBeUndefined()
  const ps = await quiet({ parent: '4242', start: '1', args: 'powershell.exe -Command Start-Sleep 999', name: 'powershell.exe' })
  expect(await busyReason(ps.$, ps.w.now)).toBe('a background command runs')
  const snap = await quiet({ parent: '4242', start: '1', args: 'C:\\Git\\bin\\bash.exe -c source C:\\Users\\ann\\.claude\\shell-snapshots\\snapshot-bash-2.sh', name: 'bash.exe' })
  expect(await busyReason(snap.$, snap.w.now)).toBe('a background command runs')
  const failed = await quiet()
  failed.w.failPs = true
  expect(await busyReason(failed.$, failed.w.now)).toBe('the background commands are not known')
})

test('W5 the keys on Windows: the shared folder under ProgramData with its ACL checked; the write through PowerShell; liveness by the lease; the guard', async () => {
  const w = worldOf()
  w.files.set('C:/ProgramData/claude-keys/keys.json', { text: '[]' })
  w.files.set('C:/ProgramData/claude-keys/state/.keep', { text: '' })
  const $ = fresh(w)
  expect(await sharedDirOf($)).toBe('C:/ProgramData/claude-keys')
  expect(await folderOf($)).toEqual({ kind: 'shared', dir: 'C:/ProgramData/claude-keys' })
  const write = w.runs.find(r => r.argv.at(-1) === `${PS_UTF8}${WIN_WRITE}`)
  expect(write?.env?.AM_PATH).toBe('C:\\ProgramData\\claude-keys\\state\\.check.PC-ann')
  await writeShared($, 'C:/ProgramData/claude-keys/state/reading.k1.json', '{"at":1}')
  expect(w.files.get('C:/ProgramData/claude-keys/state/reading.k1.json')?.text).toBe('{"at":1}')
  // ProgramData's default rights (Users read) or a folder another user made: not used, with the reason
  const open = worldOf({ acl: { owner: 'S-1-5-32-544', broad: ['S-1-5-32-545'] } })
  open.files.set('C:/ProgramData/claude-keys/keys.json', { text: '[]' })
  expect((await folderOf(fresh(open))).sharedReason).toMatch(/lets S-1-5-32-545 in/)
  const theirs = worldOf({ acl: { owner: 'S-1-5-21-1-2-3-1001', broad: [] } })
  theirs.files.set('C:/ProgramData/claude-keys/keys.json', { text: '[]' })
  expect((await folderOf(fresh(theirs))).sharedReason).toMatch(/not owned by Administrators/)
  // the default world's keys.json is owned by a user (the one who synced): the folder stays usable (only its rights count)
  // liveness: this user's own entry is judged by its lease (no process call per entry); a new process of w (the folder check is cached per process)
  const $w = fresh(w)
  const f = await folderOf($w)
  w.files.set('C:/ProgramData/claude-keys/state/session.PC-ann.old.json', { text: JSON.stringify({ pid: 1, pidStart: 'x', key: 'k1', at: w.now - 60_000, user: 'PC-ann' }), mtimeMs: w.now })
  expect(f.kind).toBe('shared')
  expect(await liveCounts($w, f, 'sess-w')).toEqual({ k1: 1 }) // the first count reads this process's own start once
  const calls = w.runs.length
  expect(await liveCounts($w, f, 'sess-w')).toEqual({ k1: 1 })
  expect(w.runs.slice(calls).some(r => r.argv.at(-1) === `${PS_UTF8}${WIN_PROCESS}`)).toBe(false)
  // the guard: backslashes, any case, Windows roots, the PowerShell tool
  expect(isGuardedCall('Read', { file_path: 'C:\\Users\\ann\\.config\\claude-tokens\\keys.json' })).toBe(true)
  expect(isGuardedCall('Read', { file_path: 'C:\\ProgramData\\Claude-Keys\\keys.json' })).toBe(true)
  expect(isGuardedCall('PowerShell', { command: 'Get-Content C:\\ProgramData\\claude-keys\\keys.json' })).toBe(true)
  expect(isGuardedCall('PowerShell', { command: 'Get-Content $env:USERPROFILE\\.config\\claude-tokens\\keys.json' })).toBe(true)
  expect(isGuardedCall('Grep', { pattern: 'x', path: 'C:\\' })).toBe(true)
  expect(isGuardedCall('Grep', { pattern: 'x', path: 'C:\\Users\\ann' })).toBe(true)
  expect(isGuardedCall('Glob', { pattern: '*', path: 'C:\\ProgramData' })).toBe(true)
  expect(isGuardedCall('Grep', { pattern: 'x', path: 'C:\\work\\repo' })).toBe(false)
})
