// The restart button (1.13.0). A mod can end its session (the built-in `exit`) but cannot start
// Claude again, so the restart needs the starter `bin/claude-run.sh`: it runs `claude` with AGENT_MODELS_RUN (an id for this
// launch) and AGENT_MODELS_RUN_PID (its pid). This file checks that it is that starter's direct child, keeps the id in `$.state`
// and removes both variables from its own environment (a `claude` started from a Bash call must never take them for its own). A
// press writes the marker the starter reads after the exit, and ends the session; the starter resumes it in its folder.
// The mark "a restart is needed": every minute the launcher link and this mod's installed record are compared with the versions
// this process loaded. Every function that takes `$` is a function declaration; this file owns its atoms.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { RestartRun, RestartView } from '../types'
import { isNewer, note } from './notes'
import { PS_UTF8, homeOf, isWindows, powershellPath, ps51Env, runPowershell, runtimeDir, toSlash } from './platform'
import { processInfo } from './procs'
import { ACCOUNT_COLOR, reasonLine } from './prompts'
import { currentKeysFile, dropForeignEntry, holdLoginKey, takeLoginPlace } from './keys'
import type { LoginPlace } from './keys'
import { NORMAL_TARGET } from './keys-rules'
import { isFileLabel } from './keys-store'

const restartRun = atom({ plugin: 'agent-models', key: 'restartRun' } as const, null as RestartRun)
const restartView = atom({ plugin: 'agent-models', key: 'restartView' } as const, {} as RestartView)

export const RESTART_LABEL = 'restart'
export const NO_STARTER = 'restart needs Claude started with claude-run (see the agent-models README)'
export const AFTER_TURN = 'restart: a turn runs — press again when it ends'
export const AFTER_TURN_RELOGIN = 'relogin: a turn runs — press again when it ends'
export const anotherRestart = (who: string): string => `${who}: another restart is running or waiting — press again in a moment` // 1.16.0: the claim of the restart paths is taken
export const RESTART_NOW_ROW = 'restart now' // 1.15.0: the first row of the restart ▾ list with the starter
export const CONTINUE_TEXT = 'продолжай автономно' // 1.15.1, the owner: sent once after a restart on a key
const WANT = 'relogin/want/' // 1.16.0: per run id, what the relogin of that run asked for (the next process, whose previous run it is, compares it with the login it got)
export const agentsRunning = (n: number): string => `restart ends ${n} running agent${n === 1 ? '' : 's'} — press restart now again within 10 s`
const CHECK_TICKS = 30 // the 2 s tick: a check every minute, counted without asking the clock
const CONFIRM_MS = 10_000
const REFUSED_GRACE_MS = 5_000
const PLUGIN_ID = 'agent-models@dew-flow-mods'

let isInteractive = true
let isBusy = false
let isDetecting = false
let ticks = CHECK_TICKS - 1 // the first check comes at the first tick
let loaded: { claude?: string; mod?: string } | undefined
let starterProblem: string | undefined
let toldNeeds: string | undefined // 1.13.2: the installed version last told
let isSettingUp = false // a second press while the setup runs does nothing

export function setRestartInteractive(value: boolean): void {
  isInteractive = value
}

/** From the main loop's turn.start (true) and turn.complete (false). */
export function setRestartBusy(value: boolean): void {
  isBusy = value
}

/** 1.13.3: whether a turn of the main conversation runs now. */
export const isRestartBusy = (): boolean => isBusy

export const AUTO_KEY = 'restart/auto' // 1.13.3: the auto button's choice, per OS user

/** 1.13.3: the versions this process loaded, as one text (`<claude>/<mod>`); undefined before the first check. */
export const loadedText = (): string | undefined => (loaded === undefined ? undefined : `${loaded.claude ?? '?'}/${loaded.mod ?? '?'}`)

/** 1.13.3: the auto button's state as the draw shows it. Never rejects. */
export async function showAuto($: EngineInterface, isOn: boolean): Promise<void> {
  await update($, restartView, v => (v.auto === isOn ? v : { ...v, auto: isOn })).catch(() => undefined)
}

/** 1.13.3: the auto button's label from the store (a refused or missing store: off). Never rejects. */
async function labelAuto($: EngineInterface): Promise<void> {
  try {
    await showAuto($, (await $.store.get(AUTO_KEY)) === true)
  } catch {
    // the minute check reads it again
  }
}

/** 1.13.3: an automatic exit was refused in this process: no more automatic tries here (kept in `$.state`: a hot reload keeps it). Never rejects. */
export async function markAutoFailed($: EngineInterface): Promise<void> {
  await update($, restartView, v => ({ ...v, autoFailed: true })).catch(() => undefined)
}

export async function currentRestart($: EngineInterface): Promise<{ run: RestartRun; view: RestartView }> {
  const [run, view] = await Promise.all([read($, restartRun).catch(() => null), read($, restartView).catch(() => ({}))])
  return { run: run ?? null, view: view ?? {} }
}

export { isNewer } // 1.13.2: it lives in notes.ts


/**
 * At the session start and the first draw: is this Claude the starter's direct child? Then keep the run id. Either way the two
 * variables leave this process's environment. Never rejects.
 */
export async function detectStarter($: EngineInterface): Promise<void> {
  if (isDetecting) return
  isDetecting = true
  try {
    const run = await $.env.get('AGENT_MODELS_RUN')
    const runPid = await $.env.get('AGENT_MODELS_RUN_PID')
    const resumed = await $.env.get('AGENT_MODELS_RESUMED') // 1.13.2: set by the starter on a resumed launch
    const prev = await $.env.get('AGENT_MODELS_PREV_RUN') // 1.13.3: set by the starter on any restart
    const loginKey = await $.env.get('AGENT_MODELS_LOGIN_KEY') // 1.15.1: the starter logged this process in with that key
    const goOnFlag = await $.env.get('AGENT_MODELS_GO_ON') // 1.15.2: set by the starter after a limit move only
    const hasOwnToken = ((await $.env.get('CLAUDE_CODE_OAUTH_TOKEN')) ?? '') !== '' // 1.16.0: its presence only (claude-as: a token of its own); never kept or printed
    if (run === undefined || runPid === undefined) return
    await $.env.set('AGENT_MODELS_RUN', undefined).catch(() => undefined)
    await $.env.set('AGENT_MODELS_RUN_PID', undefined).catch(() => undefined)
    await $.env.set('AGENT_MODELS_RESUMED', undefined).catch(() => undefined)
    await $.env.set('AGENT_MODELS_PREV_RUN', undefined).catch(() => undefined)
    await $.env.set('AGENT_MODELS_LOGIN_KEY', undefined).catch(() => undefined)
    await $.env.set('AGENT_MODELS_GO_ON', undefined).catch(() => undefined)
    try {
      const pid = (await $.process.hookEnv()).CLAUDE_PID
      const info = pid === undefined ? undefined : await processInfo($, pid) // 1.15.0: /proc on Linux, Win32_Process on Windows
      if (pid !== undefined && info === undefined) throw new Error(`this Claude (pid ${pid}) is not visible`) // it runs: its facts must be there
      const parent = info?.parent
      if (/^[0-9a-f]{8,64}$/.test(run) && parent !== undefined && parent === runPid) {
        const isLoginKey = loginKey !== undefined && isFileLabel(loginKey)
        const runStart = /^\d+$/.test(runPid) ? (await processInfo($, runPid).catch(() => undefined))?.start : undefined // 1.16.0: the starter's start, read once: a place handed to it is its pid and this
        await update($, restartRun, () => ({ run, runPid, ...(runStart === undefined ? {} : { runStart }), ...(prev !== undefined && /^[0-9a-f]{8,64}$/.test(prev) ? { prev } : {}), ...(isLoginKey ? { loginKey } : {}), ...(hasOwnToken && !isLoginKey ? { asToken: true } : {}) })) // 1.13.3: the run it follows; 1.15.1: the key login; 1.16.0: the starter's pid, a token of its own
        await labelAuto($) // 1.13.3: the button's label from the start (never rejects)
        if (isLoginKey) void holdLoginKey($, loginKey) // 1.15.2: the session holds its login key's place
        if (resumed !== undefined && resumed !== '' && isInteractive) {
          if (isLoginKey) {
            note($, `${await restoredText($, resumed)} on key ${loginKey}`) // 1.15.1: a restart on a key
            if (goOnFlag === '1') void goOn($) // 1.15.2: after a limit move only, it goes on by itself, once
          } else {
            note($, await restoredText($, resumed)) // the parent check proves the starter: its id is trusted
            await dropForeignEntry($) // 1.16.0: a place handed to the starter belongs to no session on the normal login (a move that fell back)
          }
        }
        if (prev !== undefined && /^[0-9a-f]{8,64}$/.test(prev) && isInteractive) await noteReloginResult($, prev, isLoginKey ? loginKey : undefined) // 1.16.0: did the relogin of the run before get its login? (also a new session: a restart with no turn)
      }
    } catch (error) {
      starterProblem = `restart: the starter could not be checked (${reasonLine(error)})` // a starter is there: say why it is not used
    }
  } catch {
    // no starter known: the button says how to start one
  } finally {
    isDetecting = false
  }
}

export const reloginFailedText = (want: string, got: string | undefined): string =>
  got === undefined
    ? `relogin on ${want} failed: the starter read no token for it (jq, the keys file) — on the normal login`
    : `relogin ${want === NORMAL_TARGET ? 'to the normal login' : `on ${want}`} failed: the session came back on key ${got}`

/** 1.16.0: the new process after a relogin: the entry of its request is removed; a login other than the asked one is told (a starter that fell back). Never rejects. */
async function noteReloginResult($: EngineInterface, prev: string, loginKey: string | undefined): Promise<void> {
  try {
    const want = await $.store.get(`${WANT}${prev}`)
    if (typeof want !== 'string') return
    await $.store.delete(`${WANT}${prev}`)
    if (want === NORMAL_TARGET ? loginKey === undefined : loginKey === want) return
    note($, reloginFailedText(want, loginKey))
  } catch {
    // nothing is told: the login the session got is the one it has
  }
}

/** 1.15.1: after a restart on a key: CONTINUE_TEXT once (the stopped prompt is in the resumed conversation); a refused send is told. Never rejects. */
async function goOn($: EngineInterface): Promise<void> {
  try {
    const r = (await $.prompt.submit({ text: CONTINUE_TEXT, asUser: true })) as { drop?: string } | undefined
    if (r?.drop !== undefined) note($, `restart: the prompt was not sent (${r.drop}) — type it again`)
  } catch (error) {
    note($, `restart: the prompt was not sent (${reasonLine(error)}) — type it again`)
  }
}

/** 1.13.2: the message after a restart: the session's short id and its folder. */
export const restoredNote = (sid: string, root: string): string =>
  `restart: session ${sid.slice(0, 8)} restored in ${root.replace(/[\\/]$/, '').split(/[\\/]/).pop() || root}`

async function restoredText($: EngineInterface, sid: string): Promise<string> {
  return restoredNote(sid, await $.session.root().catch(() => ''))
}


/** What a minute check found: `needs` the button's mark (undefined: nothing newer), `what` the message's name for it. */
export type RestartCheck = { needs?: string; what?: string }

/** Whether Claude Code (the launcher link) or this mod (its installed record) has a newer version than this process loaded. Rejects on an unreadable plugin.json or HOME. */
export async function installedNeeds($: EngineInterface): Promise<RestartCheck> {
  const home = await homeOf($)
  if (loaded === undefined) {
    const manifest = JSON.parse(String(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))) as { version?: string }
    loaded = { claude: (await $.session.version()).version, mod: manifest.version }
  }
  const linked = (await isWindows($)) ? await windowsClaudeVersion($, home) : await linkedVersion($, home)
  if (isNewer(linked, loaded.claude)) return { needs: `${RESTART_LABEL} ↑ ${linked}`, what: `Claude Code ${linked}` }
  const record = JSON.parse(String(await $.fs.read(`${home}/.claude/plugins/installed_plugins.json`).catch(() => '{}'))) as { plugins?: Record<string, { version?: string }[]> }
  const installed = record.plugins?.[PLUGIN_ID]?.[0]?.version
  if (isNewer(installed, loaded.mod)) return { needs: `${RESTART_LABEL} ↑ mod ${installed}`, what: `agent-models ${installed}` }
  return {}
}

/** Linux: the version the launcher link points at (`~/.local/bin/claude` → `…/versions/<v>`). */
async function linkedVersion($: EngineInterface, home: string): Promise<string | undefined> {
  const link = await $.process.run(['readlink', '-f', `${home}/.local/bin/claude`], { timeoutMs: 5000 }).catch(() => undefined)
  return link?.exitCode === 0 ? /\/versions\/(\d[^/\s]*)\s*$/.exec(link.stdout)?.[1] : undefined
}

let exeSeen: { size: number; mtimeMs: number; version: string | undefined } | undefined

/** 1.15.0, Windows: `claude.exe` is a real file (no link); when its size or time changed, `claude.exe --version` once. */
async function windowsClaudeVersion($: EngineInterface, home: string): Promise<string | undefined> {
  const exe = `${home}/.local/bin/claude.exe`
  const st = await $.fs.stat(exe).catch(() => undefined)
  if (st === undefined) return undefined
  if (exeSeen !== undefined && exeSeen.size === st.size && exeSeen.mtimeMs === st.mtimeMs) return exeSeen.version
  const r = await $.process.run([exe.replace(/\//g, '\\'), '--version'], { timeoutMs: 10_000 }).catch(() => undefined)
  const version = r?.exitCode === 0 ? /(\d+\.\d+\.\d+)/.exec(r.stdout)?.[1] : undefined
  if (version !== undefined) exeSeen = { size: st.size, mtimeMs: st.mtimeMs, version } // a failed check is asked again next minute
  return version
}

/** Every minute (the 2 s tick calls it): the mark and its message; the check's result (1.13.3: for the auto restart), else undefined (no check this tick, or a failed one). Never rejects. */
export async function restartTick($: EngineInterface): Promise<RestartCheck | undefined> {
  try {
    ticks += 1
    if (ticks < CHECK_TICKS) return undefined
    ticks = 0
    const { needs, what } = await installedNeeds($)
    const cur = await read($, restartView)
    if (cur.needs !== needs) await update($, restartView, v => ({ ...v, needs }))
    if (needs !== undefined && needs !== toldNeeds && isInteractive && note($, `agent-models: ${what} is installed — press restart to load it`)) toldNeeds = needs // once per new version
    return { needs, what }
  } catch {
    return undefined // an unreadable link or record decides nothing
  }
}

/** 1.16.0: relogin's checks need these (the press itself lives in relogin.tsx, which sees the other restart paths). */
export const isRestartInteractive = (): boolean => isInteractive
export const starterProblemText = (): string | undefined => starterProblem

/** 1.16.0: auto-restart.tsx owns the restart paths' busy flag and imports this file: it registers its claim here (the button takes it too). */
let claimPath: (() => (() => void) | undefined) | undefined
export function setRestartClaim(claim: () => (() => void) | undefined): void {
  claimPath = claim
}

export function say($: EngineInterface, text: string): void {
  try {
    $.ui.toast(text)
  } catch {
    // no toast on this surface
  }
}

/** The press: with the starter, write the marker and end the session (the starter resumes it); without, say how. Never rejects. */
export async function pressRestart($: EngineInterface): Promise<void> {
  try {
    if (!isInteractive) return
    const run = await read($, restartRun)
    if (run === null) {
      say($, starterProblem ?? NO_STARTER)
      return
    }
    if (isBusy) {
      say($, AFTER_TURN)
      return
    }
    const now = await $.clock.now()
    let list: Awaited<ReturnType<EngineInterface['agent']['list']>>
    try {
      list = await $.agent.list()
    } catch (error) {
      say($, `restart: the running agents are not known (${reasonLine(error)}) — press again`) // never taken as none
      return
    }
    const agents = list.filter(a => a.status === 'pending' || a.status === 'running' || a.status === 'waiting').length
    const view = await read($, restartView)
    if (agents > 0 && !(view.confirmUntil !== undefined && view.confirmUntil > now)) {
      await update($, restartView, v => ({ ...v, confirmUntil: now + CONFIRM_MS }))
      say($, agentsRunning(agents))
      return
    }
    const release = claimPath === undefined ? () => undefined : claimPath() // 1.16.0: no other restart path runs beside this one
    if (release === undefined) return say($, anotherRestart('restart'))
    try {
      await restartNow($, run.run, now, 'restart: the session ends when it is idle, then starts again')
    } finally {
      release()
    }
  } catch (error) {
    say($, `restart: ${reasonLine(error)}`)
  }
}

/**
 * Writes the marker the starter reads and runs the built-in `exit` (the button, and 1.13.3 the auto restart). False when the exit
 * was refused (the marker is then emptied). Rejects when the marker cannot be written (nothing ended).
 */
export async function restartNow($: EngineInterface, run: string, now: number, text: string): Promise<boolean> {
  const loginKey = (await currentRestart($)).run?.loginKey // 1.15.2: a key login stays one (no continue prompt)
  const prepared = await prepareRestart($, run, now, loginKey === undefined ? undefined : { label: loginKey, keysFile: await currentKeysFile($) })
  if (isBusy) {
    say($, AFTER_TURN) // 1.16.0: a turn started since the press checked
    return false
  }
  return commitRestart($, prepared, text)
}

/** 1.13.3: a marker ready to write: its path and text. */
export type PreparedRestart = { path: string; text: string; turns: number } // `turns`: the marker's (0: the starter starts a new session, not a resume)

/** The marker's path and text, read before the last checks (so the gap from them to the exit is one write). Rejects on a read that fails. */
export async function prepareRestart($: EngineInterface, run: string, now: number, login?: { label: string; keysFile: string; goOn?: boolean }): Promise<PreparedRestart> {
  const path = `${await runtimeDir($)}/restart/${run}.json` // 1.15.0: %LOCALAPPDATA%\agent-models on Windows, as the PowerShell starter
  const turns = await $.session.turns()
  const marker = {
    sessionId: await $.session.id(),
    cwd: await $.session.root(), // the project root: a shell `cd` does not move it, and the transcript is found from it
    pid: Number((await $.process.hookEnv()).CLAUDE_PID ?? 0),
    at: now,
    turns,
    ...(login === undefined ? {} : { login: login.label, keysFile: login.keysFile }), // 1.15.1: the starter logs in with that key (never a token here)
    ...(login?.goOn === true ? { goOn: true } : {}), // 1.15.2: only a limit move sends the continue prompt
  }
  return { path, text: JSON.stringify(marker), turns }
}

/**
 * Writes the prepared marker (unless `isWritten`: 1.13.3 writes it before its last checks) and runs `exit`. False when the exit
 * was refused (the marker is then emptied). Rejects when the marker cannot be written (nothing ended).
 */
export async function commitRestart($: EngineInterface, prepared: PreparedRestart, text: string, isWritten = false): Promise<boolean> {
  const { path } = prepared
  if (!isWritten) await $.fs.write(path, prepared.text)
  say($, text)
  try {
    await $.command.run({ command: 'exit' })
    return true
  } catch (error) {
    // A rejection can also come while the exit tears the session down: the marker is emptied only if this process still
    // lives after a few seconds (a sleep never ends in a process that has exited).
    await $.clock.sleep(REFUSED_GRACE_MS)
    const cleared = await $.fs.write(path, '{}').then(() => true, () => false) // the starter takes an emptied marker for none
    say($, `restart: the exit was refused: ${reasonLine(error)}${cleared ? '' : ` — the restart marker stays for 2 minutes: an exit now restarts (${path})`}`)
    return false
  }
}

/** 1.16.0: the 10 s confirmation of a relogin while agents run: bound to the target (another key asks again). Never rejects. */
export async function setReloginConfirm($: EngineInterface, confirm: { until: number; target: string } | undefined): Promise<void> {
  await update($, restartView, v => ({ ...v, reloginConfirm: confirm })).catch(() => undefined)
}

/**
 * 1.16.0: restart this session with `target` as its login: a key label, or `normal`. The marker (never `goOn`), the `relogin/want`
 * entry (by this run's id: the next process finds it by its previous run), and the exit. A key's place is taken first and handed to the starter, so it counts across the exit. On any throw or a
 * refused exit the marker is emptied, the place is given back and the entry removed. False when nothing ended (the reason is told).
 */
export async function reloginTo($: EngineInterface, run: NonNullable<RestartRun>, target: string, text: string): Promise<boolean> {
  let place: LoginPlace | undefined
  let prepared: PreparedRestart | undefined
  let isEnded = false
  try {
    const now = await $.clock.now()
    if (target === NORMAL_TARGET) prepared = await prepareRestart($, run.run, now)
    else {
      const taken = await takeLoginPlace($, target, true) // 1.17.0: the button works with every place taken
      if ('reason' in taken) {
        say($, `relogin: ${taken.reason}`)
        return false
      }
      place = taken
      prepared = await prepareRestart($, run.run, now, { label: target, keysFile: await currentKeysFile($) })
    }
    await $.store.set(`${WANT}${run.run}`, target) // by the run: a session with no turn comes back as a new one, the next process still finds it by its previous run
    await $.fs.write(prepared.path, prepared.text) // written before the exit: the gap to it is the hand-over
    if (place !== undefined) await place.handOver(run, prepared.turns) // before the last look at the turn
    if (isBusy) {
      say($, AFTER_TURN_RELOGIN) // a turn started since the press checked: nothing ends, the finally gives everything back
      return false
    }
    isEnded = await commitRestart($, prepared, text, true)
    return isEnded
  } catch (error) {
    say($, `relogin: ${reasonLine(error)}`)
    return false
  } finally {
    if (!isEnded) {
      if (prepared !== undefined) await $.fs.write(prepared.path, '{}').catch(() => undefined) // the starter takes an emptied marker for none
      await $.store.delete(`${WANT}${run.run}`).catch(() => undefined)
      await place?.restore()
    }
  }
}

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

// 1.13.1: without the starter, `restart ▾` opens a list that sets it up: one press adds the aliases to the shell's rc file through
// bin/claude-run-setup.sh (run with real arguments: no shell text is built), or the same call is copied as one line to paste.
export const SETUP_ROW = (rc: string) => `set up: add claude-run to ${rc}`
export const COPY_ROW = 'copy the lines (to run in a terminal)'
export const WINDOWS_ROW = 'Windows: open this list in Claude on Windows to set up the PowerShell profile' // 1.15.0
export const PS_SETUP_ROW = 'set up: add claude-run to the PowerShell profile'
export const PS_COPY_ROW = 'copy the PowerShell line (to run in PowerShell)'
export const AFTER_PS_SETUP = 'open a new PowerShell window and start claude; restart works there'
const afterIn = (names: readonly string[]): string => (names.length === 1 ? `open a new ${names[0]} window and start claude; restart works there` : AFTER_PS_SETUP)
export const policyNote = (policy: string): string => `Windows PowerShell runs no scripts (${policy}): in it, run  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned  first`
export const AFTER_SETUP = 'open a new terminal and start claude; restart works there'
const MARKETPLACE_SUB = 'plugins/marketplaces/dew-flow-mods/plugins/agent-models/bin'
export const MARKETPLACE_BIN = `.claude/${MARKETPLACE_SUB}` // under HOME; under $CLAUDE_CONFIG_DIR when that is set

/** 1.15.0: a PowerShell word in single quotes (a quote inside is doubled). */
export const psWord = (s: string): string => `'${s.replace(/['\u2018\u2019\u201A\u201B]/g, q => q + q)}'` // PowerShell takes the curly ones as quotes too

/** A shell word in single quotes, safe for any character. */
export const shellWord = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

export const NO_MARKETPLACE = `restart: set up needs the dew-flow-mods marketplace copy (~/${MARKETPLACE_BIN}): this mod's own folder is replaced at each update`

/**
 * The rc file (zsh: ~/.zshrc, else ~/.bashrc) and its short name; the setup script from this loaded mod (the marketplace copy
 * may be older); the starter from the marketplace clone, the one stable path that follows updates (this mod's own folder is a
 * versioned cache an update removes). No marketplace starter: undefined.
 */
async function setupPaths($: EngineInterface): Promise<{ rc: string; short: string; setup: string; starter?: string; profiles?: WinProfiles }> {
  const home = await homeOf($)
  const isWin = await isWindows($)
  const config = toSlash(((await $.env.get('CLAUDE_CONFIG_DIR')) || undefined) ?? `${home}/.claude`).replace(/\/$/, '')
  const starter = `${config}/${MARKETPLACE_SUB}/${isWin ? 'claude-run.ps1' : 'claude-run.sh'}`
  const isThere = await $.fs.exists(starter).catch(() => false)
  const root = toSlash($.plugin.root).replace(/\/$/, '')
  if (isWin) {
    const profiles = await profilesOf($)
    return { rc: '', short: 'the PowerShell profile', setup: `${root}/bin/claude-run-setup.ps1`, starter: isThere ? starter : undefined, profiles }
  }
  const { rc, short } = await rcOf($, home)
  return { rc, short, setup: `${root}/bin/claude-run-setup.sh`, starter: isThere ? starter : undefined }
}

const win = (p: string): string => p.replace(/\//g, '\\')

/** A PowerShell profile and the host that reads it: only that host can say whether its execution policy lets the profile run. */
export type WinProfile = { profile: string; exe: string; name: string; env?: Record<string, string> }
/** The profiles found, and for each host that is there but did not name its own, why. */
type WinProfiles = { found: WinProfile[]; failed: string[] }

/** 1.15.0: each PowerShell host's own profile (`$PROFILE.CurrentUserAllHosts`: Documents may be in OneDrive); `pwsh` only when it really runs. */
async function profilesOf($: EngineInterface): Promise<WinProfiles> {
  const found: WinProfile[] = []
  const failed: string[] = []
  const ask = async (exe: string, name: string, env?: Record<string, string>) => {
    try {
      const r = await $.process.run([exe, '-NoProfile', '-NonInteractive', '-Command', `${PS_UTF8}$PROFILE.CurrentUserAllHosts`], { timeoutMs: 10_000, ...(env === undefined ? {} : { env }) }) // UTF-8: a Cyrillic or OneDrive path
      const path = r.stdout.trim().split(/\r?\n/)[0] ?? ''
      if (r.exitCode !== 0) throw new Error(`exit ${r.exitCode}`)
      if (!/^[A-Za-z]:\\/.test(path)) throw new Error('it gave no full path')
      if (!found.some(x => x.profile === path)) found.push({ profile: path, exe, name, env })
    } catch (error) {
      failed.push(`${name}: its profile path was not read: ${reasonLine(error)}`)
    }
  }
  await ask(await powershellPath($), 'Windows PowerShell', await ps51Env($))
  // PowerShell 7 only by its install path (never a pwsh.exe found in the project folder, never the Store's alias stub)
  const programFiles = (await $.env.get('ProgramFiles')) || 'C:\\Program Files'
  const pwsh = `${programFiles.replace(/[\\/]$/, '')}\\PowerShell\\7\\pwsh.exe`
  if (await $.fs.exists(toSlash(pwsh)).catch(() => false)) await ask(pwsh, 'PowerShell 7')
  return { found, failed }
}

let policyCache: { at: number; policy: string | undefined } | undefined

/** The effective policy without the Process scope (this call runs with -ExecutionPolicy Bypass): the first set scope in precedence order. */
export const POLICY_SCRIPT = "$l = Get-ExecutionPolicy -List | Where-Object { $_.Scope -ne 'Process' -and [string]$_.ExecutionPolicy -ne 'Undefined' } | Select-Object -First 1; if ($null -ne $l) { [string]$l.ExecutionPolicy } elseif ((Get-CimInstance Win32_OperatingSystem).ProductType -eq 1) { 'Undefined' } else { 'RemoteSigned' }" // none set: Restricted on a Windows client, RemoteSigned on a server

/** 1.15.0: the effective execution policy when it blocks a profile (`Restricted`, `AllSigned`, or none set: Restricted on Windows clients); undefined when scripts run or it cannot be read. Asked once a minute. */
export async function blockingPolicy($: EngineInterface): Promise<string | undefined> {
  if (!(await isWindows($))) return undefined
  const now = await $.clock.now()
  if (policyCache !== undefined && now - policyCache.at < 60_000) return policyCache.policy
  const r = await runPowershell($, POLICY_SCRIPT, {}, undefined, 10_000).catch(() => undefined) // the user's policy, not this call's own Bypass
  const value = r?.exitCode === 0 ? r.stdout.trim() : ''
  const policy = /^(Restricted|AllSigned|Undefined)$/i.test(value) ? value : undefined
  policyCache = { at: now, policy }
  return policy
}

/** The rc file the shell reads: zsh's `$ZDOTDIR/.zshrc` (else `~/.zshrc`), else `~/.bashrc`; the short name names it in the list. */
async function rcOf($: EngineInterface, home: string): Promise<{ rc: string; short: string }> {
  if (!/zsh$/.test((await $.env.get('SHELL')) ?? '')) return { rc: `${home}/.bashrc`, short: '~/.bashrc' }
  const zdot = ((await $.env.get('ZDOTDIR')) || undefined)?.replace(/\/$/, '')
  return zdot === undefined ? { rc: `${home}/.zshrc`, short: '~/.zshrc' } : { rc: `${zdot}/.zshrc`, short: `${zdot}/.zshrc` }
}

/** The one line that `copy` puts on the clipboard: the same call as `set up`. */
export const setupLine = (p: { rc: string; setup: string; starter: string }): string =>
  `bash ${shellWord(p.setup)} ${shellWord(p.rc)} ${shellWord(p.starter)}`

/** 1.15.0, Windows: the line to paste into PowerShell (each value single-quoted; the set-up runs past the execution policy). */
export const psSetupLine = (p: { setup: string; profile: WinProfile; starter: string }): string =>
  `& ${psWord(p.profile.exe)} -NoProfile -ExecutionPolicy Bypass -File ${psWord(win(p.setup))} ${psWord(win(p.profile.profile))} ${psWord(win(p.starter))}`

export async function toggleRestartList($: EngineInterface, closeOthers: () => Promise<unknown>): Promise<void> {
  try {
    const isOpen = (await read($, restartView)).isOpen === true
    if (!isOpen) await closeOthers().catch(() => undefined)
    await update($, restartView, v => ({ ...v, isOpen: !isOpen }))
  } catch (error) {
    say($, `restart: the list did not open: ${reasonLine(error)}`) // the list stays as it was
  }
}

export async function closeRestartList($: EngineInterface): Promise<void> {
  await update($, restartView, v => (v.isOpen === true ? { ...v, isOpen: false } : v)).catch(() => undefined)
}

/** `set up`: runs the setup script; says added, updated or already, or why not. Never rejects. */
export async function pressSetup($: EngineInterface): Promise<void> {
  try {
    if (!isInteractive || isSettingUp) return
    isSettingUp = true
    const p = await setupPaths($)
    if (p.starter === undefined) {
      say($, NO_MARKETPLACE)
      return
    }
    say($, `setting up ${p.short}…`)
    if (p.profiles !== undefined) {
      await setupWindows($, p.setup, p.profiles, p.starter)
      return
    }
    const r = await $.process.run(['bash', p.setup, p.rc, p.starter], { timeoutMs: 10_000 })
    const word = r.stdout.trim()
    if (r.exitCode !== 0 || !['added', 'updated', 'already'].includes(word)) {
      say($, `restart: set up failed: ${(r.stderr.trim() || `exit ${r.exitCode}`).split('\n')[0]}`)
      return
    }
    say($, `${word === 'already' ? `already set up in ${p.short}` : `${word} in ${p.short}`} — ${AFTER_SETUP}`)
  } catch (error) {
    say($, `restart: set up failed: ${reasonLine(error)}`)
  } finally {
    isSettingUp = false
  }
}

/** Windows: the set-up script for each host's profile, run by that host (its policy counts); a refusal of one does not stop the other. */
async function setupWindows($: EngineInterface, setup: string, { found, failed }: WinProfiles, starter: string): Promise<void> {
  const told: string[] = [...failed]
  const ready: string[] = []
  for (const { profile, exe, name, env } of found) {
    try {
      const r = await $.process.run([exe, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', win(setup), profile, win(starter)], { timeoutMs: 20_000, ...(env === undefined ? {} : { env }) })
      const word = r.stdout.trim()
      if (r.exitCode !== 0 || !['added', 'updated', 'already'].includes(word)) throw new Error((r.stderr.trim() || `exit ${r.exitCode}`).split(/\r?\n/)[0])
      told.push(`${name}: ${word} in ${profile}`)
      ready.push(name)
    } catch (error) {
      told.push(`${name}: set up of ${profile} failed: ${reasonLine(error)}`)
    }
  }
  say($, `restart: ${told.join('; ')}${ready.length === 0 ? '' : ` — ${afterIn(ready)}`}`)
}

/** `copy`: the setup call as one line on the clipboard, with what to do. Never rejects. */
export async function pressCopy($: EngineInterface, surface?: RenderEvent['surface']): Promise<void> {
  try {
    const p = await setupPaths($)
    if (p.starter === undefined) {
      say($, NO_MARKETPLACE)
      return
    }
    if (p.profiles !== undefined) {
      const { found, failed } = p.profiles
      const missed = failed.map(x => ` (${x})`).join('')
      if (found.length === 0) {
        say($, `restart: not copied${missed}`)
        return
      }
      const text = found.map(profile => psSetupLine({ setup: p.setup, profile, starter: p.starter ?? '' })).join('; ')
      const r = await $.ui.copy({ text, surface })
      const policy = await blockingPolicy($)
      say($, r.isCopied ? `copied — paste into PowerShell, press Enter; when it says added, ${afterIn(found.map(x => x.name))}${policy === undefined ? '' : ` (${policyNote(policy)})`}${missed}` : `restart: not copied (${r.reason})`)
      return
    }
    const r = await $.ui.copy({ text: setupLine({ ...p, starter: p.starter }), surface })
    say($, r.isCopied ? `copied — paste into a terminal, press Enter, then ${AFTER_SETUP}` : `restart: not copied (${r.reason})`)
  } catch (error) {
    say($, `restart: not copied: ${reasonLine(error)}`)
  }
}

/** 1.15.0 (the owner): with the starter the list holds `restart now` and the auto row (drawn by register.tsx from auto-restart.tsx). */
export function restartList($: EngineInterface, e: RenderEvent, short: string, run: RestartRun = null, auto: unknown = null) {
  const { Box, Button, Text } = $.ui.resolve(e)
  if (run !== null) {
    return (
      <Box flexDirection="column">
        <Button key="restart-now" label={RESTART_NOW_ROW} onPress={() => void closeRestartList($).then(() => pressRestart($))}>
          <Text color={ACCOUNT_COLOR}>{RESTART_NOW_ROW}</Text>
        </Button>
        {auto as never}
      </Box>
    )
  }
  const isWin = short === WINDOWS_SHORT // 1.15.0: restartRc names the PowerShell profile on Windows
  const setupRow = isWin ? PS_SETUP_ROW : SETUP_ROW(short)
  const copyRow = isWin ? PS_COPY_ROW : COPY_ROW
  return (
    <Box flexDirection="column">
      <Button key="restart-setup" label={setupRow} onPress={() => void pressSetup($)}>
        <Text color={ACCOUNT_COLOR}>{setupRow}</Text>
      </Button>
      <Button key="restart-copy" label={copyRow} onPress={() => void pressCopy($, e.surface)}>
        <Text>{copyRow}</Text>
      </Button>
      {isWin ? (policyCache?.policy === undefined ? null : <Text dimColor>{policyNote(policyCache.policy)}</Text>) : <Text dimColor>{WINDOWS_ROW}</Text>}
    </Box>
  )
}

export const WINDOWS_SHORT = 'the PowerShell profile'

/** The rc file's short name for the list's first row, from the shell of this session. */
export async function restartRc($: EngineInterface): Promise<string> {
  try {
    if (await isWindows($)) {
      void blockingPolicy($).catch(() => undefined) // the list's policy note (asked once a minute, never awaited by a draw)
      return WINDOWS_SHORT
    }
    return (await rcOf($, await homeOf($))).short
  } catch {
    return '~/.bashrc'
  }
}

/** The button's label for this draw: `restart ▾` (▴ open), or `restart ↑ <version> ▾` when a newer version is installed. 1.15.0 (the owner): always a list, with or without the starter. */
export const restartLabel = (view: RestartView, _run: RestartRun = { run: '' }): string =>
  `${view.needs ?? RESTART_LABEL}${view.isOpen === true ? ' ▴' : ' ▾'}`

export function restartButton($: EngineInterface, e: RenderEvent, run: RestartRun, view: RestartView, closeOthers: () => Promise<unknown>) {
  const { Button, Text } = $.ui.resolve(e)
  const label = restartLabel(view, run)
  return (
    <Button key="restart" label={label} onPress={() => void toggleRestartList($, closeOthers)}>
      <Text color={view.needs !== undefined ? ACCOUNT_COLOR : undefined}>{label}</Text>
    </Button>
  )
}
