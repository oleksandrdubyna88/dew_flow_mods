// The platform (1.15.0, research/PLAN_agent_models_1_15_0.md): native Windows or not, the home folder, the user, the runtime folder
// and the absolute Windows PowerShell. An answer is kept per process; when the engine cannot say, the environment (`OS`).
import type { EngineInterface } from 'claude-code'

let windowsCache: boolean | undefined

/**
 * Native Windows: the engine's `platform` (cast: not in the pinned 2.1.330 types), else `uname -s`, else the environment
 * (`OS=Windows_NT`). Only an answer is kept; a failed question is asked again next time (a cached failure would send Windows down
 * the Linux paths, where `bash` is WSL's).
 */
export async function isWindows($: EngineInterface): Promise<boolean> {
  if (windowsCache !== undefined) return windowsCache
  let is: boolean | undefined
  try {
    const info = (await $.session.info()) as { platform?: string }
    if (info.platform !== undefined) is = info.platform === 'windows'
  } catch {
    is = undefined
  }
  if (is === undefined) {
    try {
      is = (await $.session.machine()).sysname === 'Windows_NT'
    } catch {
      is = undefined
    }
  }
  if (is !== undefined) {
    windowsCache = is
    return is
  }
  // not kept: the engine may answer later. The environment, else this mod's own folder (a drive letter is Windows)
  const os = await Promise.resolve().then(() => $.env.get('OS')).catch(() => undefined)
  if (os !== undefined) return os === 'Windows_NT'
  try {
    return /^[A-Za-z]:[\\/]/.test($.plugin.root)
  } catch {
    return false // nothing says Windows
  }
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

/**
 * The environment every Windows PowerShell 5.1 call gets over the host's: its own module path. A PSModulePath of PowerShell 7 (Claude
 * started from pwsh, a CI runner) makes 5.1 fail to load its own modules (`Get-Acl`, `Get-ExecutionPolicy`: "the module could not
 * be loaded").
 */
export async function ps51Env($: EngineInterface): Promise<Record<string, string>> {
  const root = ((await $.env.get('SystemRoot')) || (await $.env.get('SYSTEMROOT')) || 'C:\\Windows').replace(/[\\/]$/, '')
  const programFiles = ((await $.env.get('ProgramFiles')) || 'C:\\Program Files').replace(/[\\/]$/, '')
  return { PSModulePath: `${programFiles}\\WindowsPowerShell\\Modules;${root}\\System32\\WindowsPowerShell\\v1.0\\Modules` }
}

/** Runs a fixed PowerShell script with data in environment variables (never in the script text). Rejects on a start failure or the timeout. */
export async function runPowershell($: EngineInterface, script: string, env: Record<string, string> = {}, stdin?: string, timeoutMs = 15_000) {
  const exe = await powershellPath($)
  // `env` is laid over the host process's own environment (ProcessRunInit); UTF-8 both ways (5.1's console is the OEM code page)
  return $.process.run([exe, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `${PS_UTF8}${script}`], { env: { ...(await ps51Env($)), ...env }, timeoutMs, ...(stdin === undefined ? {} : { stdin }) })
}

/** Put before every script: stdin and stdout in UTF-8 (a Cyrillic or OneDrive path, a non-ASCII entry). */
export const PS_UTF8 = '[Console]::InputEncoding = [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false; '

/** A path with `/` for the engine's fs. */
export const toSlash = (p: string): string => p.replace(/\\/g, '/')

/** A path as the person reads it on this platform. */
export const shownPath = (p: string, isWin: boolean): string => (isWin ? p.replace(/\//g, '\\') : p)

/** For the tests: a new process. */
export function resetPlatform(): void {
  windowsCache = undefined
}
