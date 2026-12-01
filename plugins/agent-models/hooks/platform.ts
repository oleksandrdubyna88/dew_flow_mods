// The platform (1.15.0, todo/PLAN_agent_models_1_15_0.md): native Windows or not, the home folder, the user, the runtime folder
// and the absolute Windows PowerShell. Asked once per process; when the engine cannot say, the Linux path (unchanged since 1.14).
import type { EngineInterface } from 'claude-code'

let windowsCache: boolean | undefined

/** Native Windows: the engine's `platform` (cast: not in the pinned 2.1.330 types), else `uname -s`; neither known: not Windows. */
export async function isWindows($: EngineInterface): Promise<boolean> {
  if (windowsCache !== undefined) return windowsCache
  let is = false
  try {
    const info = (await $.session.info()) as { platform?: string }
    if (info.platform !== undefined) is = info.platform === 'windows'
    else is = (await $.session.machine()).sysname === 'Windows_NT'
  } catch {
    is = false
  }
  windowsCache = is
  return is
}

/** The home folder: on Windows `USERPROFILE` first (Git Bash may set HOME=/c/Users/x), else HOME. Rejects when none is set. */
export async function homeOf($: EngineInterface): Promise<string> {
  const isWin = await isWindows($)
  const home = (isWin ? (await $.env.get('USERPROFILE')) || (await $.env.get('HOME')) : await $.env.get('HOME')) ?? ''
  if (home === '') throw new Error(isWin ? 'USERPROFILE is not set' : 'HOME is not set')
  return toSlash(home).replace(/\/$/, '')
}

/** This OS user's name, safe in a file name: Windows `DOMAIN\USER`, else USER or LOGNAME. */
export async function userOf($: EngineInterface): Promise<string> {
  const name = (await isWindows($))
    ? [await $.env.get('USERDOMAIN'), await $.env.get('USERNAME')].filter(x => x !== undefined && x !== '').join('-')
    : (await $.env.get('USER')) || (await $.env.get('LOGNAME'))
  return (name || 'user').replace(/[^A-Za-z0-9._-]/g, '_')
}

/** The folder of the restart markers: Linux `$XDG_RUNTIME_DIR` (else ~/.cache); Windows `%LOCALAPPDATA%` (else the home's AppData\Local). */
export async function runtimeDir($: EngineInterface): Promise<string> {
  if (await isWindows($)) {
    const local = (await $.env.get('LOCALAPPDATA')) || `${await homeOf($)}/AppData/Local`
    return `${toSlash(local).replace(/\/$/, '')}/agent-models`
  }
  const base = ((await $.env.get('XDG_RUNTIME_DIR')) || undefined) ?? `${await homeOf($)}/.cache` // empty counts as unset, as in the starter
  return `${base.replace(/\/$/, '')}/agent-models`
}

/** Windows PowerShell by its absolute path (never a powershell.exe found in the project folder). */
export async function powershellPath($: EngineInterface): Promise<string> {
  const root = (await $.env.get('SystemRoot')) || (await $.env.get('SYSTEMROOT')) || 'C:\\Windows'
  return `${root.replace(/[\\/]$/, '')}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
}

/** Runs a fixed PowerShell script with data in environment variables (never in the script text). Rejects on a start failure or the timeout. */
export async function runPowershell($: EngineInterface, script: string, env: Record<string, string> = {}, stdin?: string, timeoutMs = 15_000) {
  const exe = await powershellPath($)
  // `env` is laid over the host process's own environment (ProcessRunInit)
  return $.process.run([exe, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { env, timeoutMs, ...(stdin === undefined ? {} : { stdin }) })
}

/** A path with `/` for the engine's fs. */
export const toSlash = (p: string): string => p.replace(/\\/g, '/')

/** A path as the person reads it on this platform. */
export const shownPath = (p: string, isWin: boolean): string => (isWin ? p.replace(/\//g, '\\') : p)

/** For the tests: a new process. */
export function resetPlatform(): void {
  windowsCache = undefined
}
