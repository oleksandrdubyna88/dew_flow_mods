// The automatic restart (1.13.3, research/PLAN_agent_models_1_13_3.md). With `auto on` (one choice per OS user, `$.store`
// restart/auto) and the starter, a session whose minute check finds a newer Claude Code or mod installed restarts by itself, but
// only when it is quiet at two checks in a row. It never ends background work: the engine's own list (`classic.Stop`) must be
// known and empty, every agent ended, no engine shell alive, and a question it cannot answer counts as busy. The marker is built
// before the last checks and the prompt box is read last, so the gap to the exit is one write. This file owns its atom.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { RestartWork } from '../types'
import { note } from './notes'
import { isWindows, PS_UTF8 } from './platform'
import { childrenOf, parseChildren } from './procs'
import type { Child } from './procs'
import { ACCOUNT_COLOR, reasonLine } from './prompts'
import { AUTO_KEY, commitRestart, currentRestart, installedNeeds, isRestartBusy, loadedText, markAutoFailed, prepareRestart, showAuto } from './restart'
import type { RestartCheck } from './restart'
import { currentKeysFile, everSawModelRequest, isHiddenAuto, lastModelAnswer, isLoginKeyLow, keepLoginKey, keyLoginTarget, markKeyOut, moveTarget } from './keys'
import { currentTasks } from './tasks'
import { currentWake } from './wake'

const restartWork = atom({ plugin: 'agent-models', key: 'restartWork' } as const, null as RestartWork)

export { AUTO_KEY }
export const AUTO_FOR_KEY = 'restart/autoFor'
export const AUTO_ON_LABEL = 'auto: on' // 1.15.0: a row of the restart ▾ list, as the login list's auto row
export const AUTO_OFF_LABEL = 'auto: off'
export const AUTO_ON_NOTE = 'restart: auto on — when a newer Claude or mod is installed, the session restarts by itself once it is quiet'
export const AUTO_OFF_NOTE = 'restart: auto off'
export const QUIET_MS = 120_000
export const WAKE_NEAR_MS = 600_000
const MAX_WATCHED = 64
const SHELL_TOOLS = new Set(['Bash', 'Monitor', 'PowerShell'])
const ENDED = new Set(['completed', 'failed', 'killed'])

export const NO_LIST = 'the background work is not known'
export const AUTO_BLIND_NOTE = 'restart: auto waits — the engine has not listed the background work since the last turn (a turn stopped by hand, or a new process); it goes on after the next answered turn'
export const autoSoonText = (what: string): string => `restart: auto in 1 minute — ${what} is installed; press auto to stop`
export const autoNowText = (what: string): string => `restart: auto — loading ${what}; the session ends now and comes back`
export const autoStuckText = (what: string): string => `restart: auto did not load ${what} — press restart by hand`
export const autoFailedText = (reason: string): string => `restart: auto failed (${reason}) — press restart by hand`
export const autoHeldText = (reason: string): string => `restart: auto waits — ${reason}; it starts again when the session is quiet`

let isInteractive = true
let quietFrom: number | undefined // when the last main turn ended (undefined: none yet in this process; the first check starts it)
let armedFor: string | undefined // the `needs` the first quiet check told
let toldStuck: string | undefined
let isBlindTold = false // the AUTO_BLIND_NOTE, once per process
let isPressing = false
let isWatching = false // auto on with the starter: Bash and Monitor calls are followed
let isWorkUnknown = false // a Stop that could not be recorded, or the children after a Bash/Monitor call not read: busy until the next Stop
let isPrevCleared = false // the previous run's record, removed once this process runs the version it was for
let watched: ReadonlySet<string> = new Set() // pids of children a Bash/Monitor call left running (a background command)

/** The tools whose calls may leave a background command; followed only while auto is on with the starter (no cost otherwise). */
export const isWatchedTool = (tool: string): boolean => isWatching && SHELL_TOOLS.has(tool)

export function setAutoInteractive(value: boolean): void {
  isInteractive = value
}

/** From the main loop's turn.start: a turn after the last Stop has no list yet. Never rejects. */
export async function noteTurnStart($: EngineInterface): Promise<void> {
  try {
    const now = await $.clock.now()
    turnStartAt = now // 1.15.2: the transcript's limit entry of this turn is not older
    await update($, restartWork, w => ({ ...(w ?? { tasks: 0, crons: 0, at: 0, isUnknown: true }), turnAt: now }))
  } catch {
    isWorkUnknown = true // unrecorded: busy until a Stop is recorded
  }
}

/** From the main loop's turn.complete: the quiet time counts from here. */
export function noteTurnEnd(now: number): void {
  quietFrom = now
}

/** The engine's lists from `classic.Stop`, kept in `$.state` (a hot reload keeps them); a Stop without both lists is unknown. Never rejects. */
export async function noteStop($: EngineInterface, e: { background_tasks?: readonly unknown[]; session_crons?: readonly unknown[] }): Promise<void> {
  try {
    const now = await $.clock.now()
    const isKnown = Array.isArray(e.background_tasks) && Array.isArray(e.session_crons)
    const tasks = Array.isArray(e.background_tasks) ? e.background_tasks.length : 0
    const crons = Array.isArray(e.session_crons) ? e.session_crons.length : 0
    await update($, restartWork, w => ({ ...(w ?? {}), tasks, crons, at: now, stopAt: now, isUnknown: !isKnown }))
    isWorkUnknown = false
    bgToolSinceStop = false // this list holds what they started
    stopSeen = true // 1.15.2: the engine sends its list to this mod (no organization guard skips it)
  } catch {
    isWorkUnknown = true // the older list may say quiet: never trusted after a failed record
  }
}

export { parseChildren } // 1.15.0: it lives in procs.ts
export type { Child }

/** A shell the engine started for a command: its line sources the session's shell snapshot (also behind a wrapper; `\` on Windows). */
export const isEngineShell = (args: string): boolean => /[\\/]shell-snapshots[\\/]snapshot-/.test(args)

/** 1.15.0: a child that may be a command running in the background: an engine shell, or on Windows any bash/sh/PowerShell child (never `cmd.exe`: Windows MCP servers start as `cmd /c npx …`). */
export const isCommandChild = (c: Child, isWin: boolean): boolean =>
  isEngineShell(c.args) || (isWin && /^(bash|sh|powershell|pwsh)\.exe$/i.test(c.name ?? '') && !isModPowershell(c.args))

/** 1.15.3: a PowerShell this mod started itself (its checks and writes begin with PS_UTF8): never a person's background command. */
export const isModPowershell = (args: string): boolean => args.includes(`-ExecutionPolicy Bypass -Command ${PS_UTF8.trim()}`) || args.includes(`-ExecutionPolicy Bypass -Command "${PS_UTF8.trim()}`)

/** The direct children of this Claude (procs.ts: `ps` on Linux, Win32_Process on Windows); undefined when they cannot be read (then nothing counts as quiet). */
async function childrenNow($: EngineInterface): Promise<Child[] | undefined> {
  try {
    const pid = (await $.process.hookEnv()).CLAUDE_PID
    return pid === undefined ? undefined : await childrenOf($, pid)
  } catch {
    return undefined
  }
}

/** The `tool.call` part, after a followed Bash or Monitor call returned: a child started during it and still alive is background work (by its pid: an `exec` keeps it). Never rejects. */
export async function noteToolCall($: EngineInterface, startedAt: number): Promise<void> {
  try {
    const now = await $.clock.now()
    const children = await childrenNow($)
    if (children === undefined) {
      isWorkUnknown = true // a job that `exec`ed may hide from the shell test: busy until the engine lists the work again
      return
    }
    const since = Math.ceil((now - startedAt) / 1000) + 1
    const alive = new Set(children.map(c => c.pid))
    const fresh = children.filter(c => c.age <= since).map(c => c.pid) // the check's own process is never among them (procs.ts)
    watched = new Set([...watched].filter(pid => alive.has(pid)).concat(fresh).slice(-MAX_WATCHED))
  } catch {
    isWorkUnknown = true // nothing learned: busy until the next Stop
  }
}

/** Why the session is not quiet now, or undefined when it is. Every question it cannot answer is a reason; the prompt box is read last. */
export async function busyReason($: EngineInterface, now: number, mode: BusyMode = 'auto'): Promise<string | undefined> {
  if (isRestartBusy()) return 'a turn runs'
  if (quietFrom === undefined) quietFrom = now
  if (mode !== 'limit' && now - quietFrom < QUIET_MS) return 'the last turn ended under 2 minutes ago' // 1.15.1: a limit stop cannot work anyway
  if (mode !== 'auto' && !stopSeen) {
    // 1.15.2: no Stop list in this process (an organization's guard skips the classic hooks): the mod's own view of the tools;
    // the child processes are read live below (an unread one is busy there), so a past failed read does not hold for good
    const own = ownWorkReason(now)
    if (own !== undefined) return own
  } else {
    const work = await read($, restartWork).catch(() => undefined)
    if (mode !== 'limit') {
      if (isWorkUnknown || work === undefined || work === null || work.isUnknown === true) return NO_LIST
      if (work.turnAt !== undefined && (work.stopAt ?? -1) <= work.turnAt) return NO_LIST // a turn with no Stop list after it
    }
    // 1.15.1, a limit stop: the list may be one stopped turn old (that turn ran nothing); an unknown list is busy, except in a
    // process that never sent a model request (it cannot have started background work)
    if (isWorkUnknown || work === undefined || work?.isUnknown === true || (work === null && everSawModelRequest())) return NO_LIST
    if (mode === 'limit' && bgToolSinceStop) return NO_LIST // a tool since the last list may have started work it does not show
    if (work !== null) {
      if (work.tasks > 0) return 'background work runs'
      if (work.crons > 0) return 'a wake-up or cron is scheduled'
    }
  }
  // `state` is in the engine since 2.1.33x (not in the pinned 2.1.330 types); absent, the session counts as busy
  const info = (await $.session.info().catch(() => undefined)) as { state?: { status?: string } } | undefined
  if (info?.state?.status !== 'idle') return `the session is ${info?.state?.status ?? 'not known'}`
  const agents = await $.agent.list().catch(() => undefined)
  if (agents === undefined) return 'the agents are not known'
  if (agents.some(a => !ENDED.has(a.status))) return 'an agent runs' // an idle subagent or teammate is alive: a message wakes it
  const children = await childrenNow($)
  if (children === undefined) return 'the background commands are not known'
  watched = new Set([...watched].filter(pid => children.some(c => c.pid === pid))) // an ended pid leaves
  const isWin = await isWindows($)
  if (watched.size > 0 || children.some(c => isCommandChild(c, isWin))) return 'a background command runs'
  const wake = await currentWake($)
  if (wake !== null && wake.nextAt - now < WAKE_NEAR_MS) return 'the wake is due soon'
  const tasks = await currentTasks($)
  if (tasks.isOpen || tasks.editing !== undefined || tasks.draft !== '' || tasks.isSending) return 'the tasks view holds typed text'
  if ((await $.prompt.read()).text !== '') return 'the prompt box holds a draft'
  return undefined
}

async function isAutoOn($: EngineInterface): Promise<boolean> {
  return (await $.store.get(AUTO_KEY).catch(() => undefined)) === true
}

/** The store's record of one automatic restart, under its own key per run (no other session writes it): what it restarted for and the versions it had loaded. */
type AutoFor = { needs: string; loaded: string; at: number }

export const autoForKey = (run: string): string => `${AUTO_FOR_KEY}/${run}`

/** The record of `run`; undefined when there is none. Rejects when the store cannot be read (the guard then holds). */
async function autoForOf($: EngineInterface, run: string): Promise<AutoFor | undefined> {
  const v = (await $.store.get(autoForKey(run))) as Partial<AutoFor> | null | undefined
  return typeof v?.needs === 'string' && typeof v.loaded === 'string' ? (v as AutoFor) : undefined
}

/** A countdown that was told and is now held says why (once per hold). */
function hold($: EngineInterface, reason: string): void {
  if (armedFor !== undefined) note($, autoHeldText(reason))
  armedFor = undefined
}

/**
 * After each minute check (restart.tsx `restartTick`): the two quiet checks in a row, the recheck of the installed versions,
 * the loop guard, then the exit. Never rejects.
 */
export async function autoTick($: EngineInterface, check: RestartCheck | undefined): Promise<void> {
  try {
    if (scan !== undefined) await scanOnce($) // 1.15.2: a limit entry not yet in the transcript at the turn's end
    await lowMoveTick($) // 1.15.2: a key login under 5% left
    limitTicks += 1
    if (limitPending && limitTicks >= LIMIT_RETRY_TICKS) {
      limitTicks = 0
      await limitStop($, true) // 1.15.1: a limit stop that waited for the session to be free (every minute, whatever the version check)
    }
    if (check === undefined) return // no check this tick
    const isOn = await isAutoOn($)
    await showAuto($, isOn)
    const { run, view } = await currentRestart($)
    isWatching = isOn && isInteractive && run !== null
    if (run !== null && run.prev !== undefined && check.needs === undefined && !isPrevCleared) {
      isPrevCleared = true // this process runs the newest version: the previous run's record is done with
      await $.store.set(autoForKey(run.prev), null).catch(() => undefined)
    }
    if (!isWatching || run === null || view.autoFailed === true || check.needs === undefined) {
      armedFor = undefined
      return
    }
    const what = check.what ?? check.needs
    let done: AutoFor | undefined
    try {
      done = run.prev === undefined ? undefined : await autoForOf($, run.prev)
    } catch {
      return hold($, 'the record of the last automatic restart cannot be read') // unknown: never a second try
    }
    if (done !== undefined && done.needs === check.needs && done.loaded === loadedText()) {
      // this process is the automatic restart for this very version, and it did not load: never again for it
      armedFor = undefined
      if (toldStuck !== check.needs && note($, autoStuckText(what))) toldStuck = check.needs
      return
    }
    const reason = await busyReason($, await $.clock.now())
    if (reason !== undefined) {
      if (reason === NO_LIST && !isBlindTold && quietFrom !== undefined && (await $.clock.now()) - quietFrom >= QUIET_MS) isBlindTold = note($, AUTO_BLIND_NOTE)
      hold($, reason)
      return
    }
    if (armedFor !== check.needs) {
      armedFor = check.needs
      note($, autoSoonText(what))
      return
    }
    const again = await installedNeeds($) // the versions read again just before the exit
    if (again.needs !== check.needs) return hold($, 'the newer version is no longer installed')
    if (!(await isAutoOn($))) return hold($, 'auto was turned off')
    const now = await $.clock.now()
    let prepared: Awaited<ReturnType<typeof prepareRestart>>
    try {
      await $.store.set(autoForKey(run.run), { needs: check.needs, loaded: loadedText() ?? '', at: now })
      prepared = await prepareRestart($, run.run, now, run.loginKey === undefined ? undefined : { label: run.loginKey, keysFile: await currentKeysFile($) }) // 1.15.1: a key login stays one
      await $.fs.write(prepared.path, prepared.text) // written before the last checks: the gap to the exit is nothing but the checks' answer
    } catch (error) {
      armedFor = undefined
      note($, autoFailedText(reasonLine(error)))
      await markAutoFailed($)
      return
    }
    const last = await busyReason($, await $.clock.now()) // all again, the prompt box last
    if (last !== undefined || isRestartBusy()) {
      await $.fs.write(prepared.path, '{}').catch(() => undefined) // the starter takes an emptied marker for none
      return hold($, last ?? 'a turn runs')
    }
    armedFor = undefined
    const isEnded = await commitRestart($, prepared, autoNowText(what), true)
    if (!isEnded) await markAutoFailed($) // in $.state: a hot reload does not try again; the button still works by hand
  } catch {
    armedFor = undefined // a failed step ends nothing; the count starts again
  }
}

export const LIMIT_RESTART_NOTE = (label: string): string => `restart: Claude's own limit stops the normal login — restarting on key ${label}, then it goes on`
export const LIMIT_WAITS_NOTE = (reason: string): string => `restart: Claude's own limit stops the normal login — a restart on a key waits: ${reason}`
export const LIMIT_NO_STARTER = "Claude's own limit stops the normal login — start Claude with claude-run to restart on a key by itself (or start it as claude-as <key>)"
export const LIMIT_MOVE_NOTE = (from: string, to: string): string => `restart: key ${from} is at its limit — restarting on key ${to}, then it goes on`
export const LIMIT_KEY_NONE = (from: string, why: string): string => `key ${from} is at its limit and no other key can be used now (${why})`
export const LOW_MOVE_NOTE = (from: string, to: string): string => `restart: key ${from} has under 5% left — restarting on key ${to} while the session is quiet`
export const LIMIT_NO_KEY = "Claude's own limit stops the normal login and no key can be used now (all out or full)"

let limitPending = false // a limit stop that waits for the session to be free (tried again each minute)
const LIMIT_RETRY_TICKS = 30 // the 2 s tick
let limitTicks = 0
let limitTold: string | undefined // the last limit message, once until another one
let limitReset: number | undefined // 1.15.2: the stopped login's reset from the transcript
let isOutMarked = false // 1.15.2: the stopped login key was marked out (once per stop)
let turnStartAt: number | undefined
let scan: { since: number; tries: number } | undefined // 1.15.2: the transcript is read for a limit entry
const SCAN_TRIES = 3 // the next ticks after the turn's end
const LOW_TICKS = 300 // 1.15.2: the 5% move of a key login looks every 10 minutes (the 2 s tick)
let lowTicks = 0

function tellLimit($: EngineInterface, text: string): void {
  if (limitTold === text) return
  if (note($, `agent-models: ${text}`)) limitTold = text
}

/**
 * 1.15.1 (the owner): Claude Code stopped a prompt at its own 5-hour limit of the normal login (a turn that sent no model request).
 * A session on keys with the starter restarts on a key as its login (the marker's `login`), when nothing runs in the background;
 * the restored session goes on by itself (restart.tsx). Never rejects.
 */
/**
 * 1.15.1: a StopFailure of Claude's own usage limit of the login: `rate_limit`, the last model answer the engine got through this mod
 * was not the keys' own 429 (that one the keys handle), and the text names a usage limit (the engine's other rate_limit stops — an
 * off-switch, a model block, a consent — do not).
 */
export const isLimitStopSignal = (error: string, lastStatus: number | 'none', text: string): boolean =>
  error === 'rate_limit' && lastStatus !== 429 && /hit your|usage limit|5-hour limit|weekly limit|session limit/i.test(text)

/** 1.15.1: tools that may leave background work the engine lists only at its next Stop (crons, wake-ups, workflows, monitors, MCP). */
const BACKGROUND_TOOLS = new Set(['CronCreate', 'ScheduleWakeup', 'Workflow', 'Monitor', 'RemoteTrigger', 'Agent', 'Task'])
let bgToolSinceStop = false

/**
 * From the tool.call hook: such a tool since the last Stop makes that Stop's list too old for a limit restart; 1.15.2: and the
 * mod's own record for a process with no Stop list (a cron, a wake-up's time, a workflow or remote trigger).
 */
export function noteToolUse(tool: string, input: unknown, now: number): void {
  const field = (name: string): unknown => (typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[name] : undefined)
  if (BACKGROUND_TOOLS.has(tool) || tool.startsWith('mcp__') || (tool === 'Bash' && field('run_in_background') === true)) bgToolSinceStop = true
  if (tool === 'CronCreate') cronMade = true
  const delay = field('delaySeconds')
  if (tool === 'ScheduleWakeup' && typeof delay === 'number' && Number.isFinite(delay)) wakeAt = Math.max(wakeAt ?? 0, now + delay * 1000)
  if (tool === 'Workflow' || tool === 'RemoteTrigger') flowRan = true
}

type BusyMode = 'auto' | 'limit' | 'move'
let stopSeen = false // a Stop list reached this mod in this process
let cronMade = false
let wakeAt: number | undefined
let flowRan = false

/** 1.15.2: background work by the mod's own record (no Stop list in this process); agents and child processes are checked after. */
function ownWorkReason(now: number): string | undefined {
  if (cronMade) return 'a cron was made in this session (it may fire)'
  if (wakeAt !== undefined && now < wakeAt + 60_000) return 'a wake-up is scheduled'
  if (flowRan) return 'a workflow or remote trigger ran in this session'
  return undefined
}

export const LIMIT_FAILED_NOTE = (reason: string): string => `restart: Claude's own limit stops the normal login — the restart on a key failed (${reason}); it tries again in a minute`
const LIMIT_PENDING_MS = 5 * 60 * 60_000 // a waiting limit stop older than this is given up (the login's window has reset)
let limitSince = 0

/** `onlyPending`: from a turn's end or the minute retry — acts only when a limit stop waits. Never rejects. */
export async function limitStop($: EngineInterface, onlyPending = false, resetAt?: number): Promise<void> {
  if (resetAt !== undefined) limitReset = resetAt
  if (onlyPending && !limitPending) return
  if (!isInteractive) return
  if (isPressing) {
    limitPending = true // a stop that came while another runs: tried again
    return
  }
  isPressing = true // one limit restart at a time; only this call clears it
  try {
    const start = await $.clock.now()
    if (!limitPending) limitSince = start
    else if (start - limitSince > LIMIT_PENDING_MS) {
      limitPending = false // the login's window has reset meanwhile: nothing to do
      return
    }
    const { run } = await currentRestart($)
    if (run?.loginKey !== undefined && !isOutMarked) {
      isOutMarked = true // 1.15.2: the stopped login key is out at once (other sessions never take it while this one waits)
      await markKeyOut($, run.loginKey, limitReset)
    }
    if (run === null) return tellLimit($, LIMIT_NO_STARTER)
    const now = await $.clock.now()
    const reason = await busyReason($, now, 'limit')
    if (reason !== undefined) {
      limitPending = true
      return tellLimit($, LIMIT_WAITS_NOTE(reason))
    }
    let target: { label: string; keysFile: string }
    let text: string
    if (run.loginKey !== undefined) {
      // 1.15.2: a key login at its own limit (marked out above): the session moves to another key, never back to it
      const moved = await moveTarget($, run.loginKey)
      if ('none' in moved) {
        limitPending = false
        return tellLimit($, LIMIT_KEY_NONE(run.loginKey, moved.none))
      }
      target = moved
      text = LIMIT_MOVE_NOTE(run.loginKey, moved.label)
    } else {
      const login = await keyLoginTarget($) // takes the key (its lease) only now
      if (login === undefined) {
        limitPending = false
        return tellLimit($, LIMIT_NO_KEY)
      }
      target = login
      text = LIMIT_RESTART_NOTE(login.label)
    }
    limitPending = false
    const prepared = await prepareRestart($, run.run, now, { ...target, goOn: true }) // the restored session goes on by itself
    const isEnded = await commitRestart($, prepared, text)
    if (!isEnded) limitPending = true // a refused exit: tried again at the next minute check
  } catch (error) {
    limitPending = true // tried again at the next minute check
    tellLimit($, LIMIT_FAILED_NOTE(reasonLine(error)))
  } finally {
    isPressing = false
  }
}

/** A finished main turn that reached the API: the limit stop is over (nothing waits). */
export function clearLimitStop(): void {
  limitPending = false
  limitTold = undefined
  limitReset = undefined
  isOutMarked = false
  scan = undefined
}

/**
 * 1.15.2: the transcript's last assistant entry of a turn (not older than `since`): `{ resetsAt }` when it is Claude's usage limit
 * (`apiError: "usage_limit_reached"`; the reset in ms when given), null when it is another entry, undefined when the turn has none yet.
 */
export function lastLimitEntry(text: string, since: number): { resetsAt?: number } | null | undefined {
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let o: Record<string, unknown>
    try {
      o = JSON.parse(lines[i] ?? '') as Record<string, unknown>
    } catch {
      continue // a cut or empty line
    }
    if (o === null || typeof o !== 'object' || o.type !== 'assistant' || o.isSidechain === true) continue
    const at = Date.parse(typeof o.timestamp === 'string' ? o.timestamp : '')
    if (!Number.isFinite(at) || at < since - 1000) return undefined // the turn wrote none yet (an older turn's, also before a restart)
    if (o.isApiErrorMessage !== true || o.apiError !== 'usage_limit_reached') return null
    const quota = o.quotaLimits as { resetsAt?: unknown } | undefined
    const reset = quota?.resetsAt
    return typeof reset === 'number' && reset > 0 ? { resetsAt: reset * 1000 } : {}
  }
  return undefined
}

/** 1.15.2, from turn.complete of a main turn that did not answer: the transcript says whether Claude's usage limit stopped it. Never rejects. */
export async function scanLimit($: EngineInterface): Promise<void> {
  scan = { since: turnStartAt ?? 0, tries: 0 }
  await scanOnce($)
}

async function scanOnce($: EngineInterface): Promise<void> {
  const s = scan
  if (s === undefined) return
  scan = s.tries >= SCAN_TRIES ? undefined : { ...s, tries: s.tries + 1 }
  try {
    const path = (await $.session.info()).transcriptPath
    const size = (await $.fs.stat(path)).size
    const offset = Math.max(0, size - 65_536)
    const text = size > offset ? await $.fs.read(path, { offset, length: size - offset }) : ''
    const found = lastLimitEntry(offset > 0 ? text.slice(text.indexOf('\n') + 1) : text, s.since)
    if (found === undefined || (found === null && scan !== undefined)) return // not written yet (a turn's earlier entry is last): the next tick reads again
    scan = undefined
    if (found !== null && lastModelAnswer() !== 429) await limitStop($, false, found.resetsAt) // the keys' own 429 is the keys' to handle
  } catch {
    // unread: the next tick tries again (until the tries are used)
  }
}

/** 1.15.2 (the owner's 5% rule): a key login under 5% left moves to a key with 5% or more, only with the login list on auto, when the session is quiet. Never rejects. */
async function lowMoveTick($: EngineInterface): Promise<void> {
  lowTicks += 1
  if (lowTicks < LOW_TICKS) return
  lowTicks = 0
  if (!isInteractive || isPressing || limitPending) return // a waiting limit move goes first (it sends the continue prompt)
  isPressing = true // before the first wait: a limit retry of the next tick never runs beside it
  let armed: string | undefined // a marker written and not yet committed
  try {
    const { run } = await currentRestart($)
    if (run === null || run.loginKey === undefined || !(await isHiddenAuto($))) return // 1.15.3: on Windows too
    if ((await isLoginKeyLow($, run.loginKey)) !== true) return
    if ((await busyReason($, await $.clock.now(), 'move')) !== undefined) return // looked at again in 10 minutes
    const moved = await moveTarget($, run.loginKey, true)
    if ('none' in moved) return // no key with 5% or more: it stays
    const prepared = await prepareRestart($, run.run, await $.clock.now(), moved)
    armed = prepared.path
    await $.fs.write(prepared.path, prepared.text)
    const last = await busyReason($, await $.clock.now(), 'move') // all again, the prompt box last
    if (last !== undefined || isRestartBusy() || limitPending) return
    if (await commitRestart($, prepared, LOW_MOVE_NOTE(run.loginKey, moved.label), true)) armed = undefined
  } catch {
    // nothing ended: the marker is emptied below
  } finally {
    if (armed !== undefined) {
      await $.fs.write(armed, '{}').catch(() => undefined) // the starter takes an emptied marker for none
      await keepLoginKey($) // the session's entry goes back to its own key
    }
    isPressing = false
  }
}

/** The `auto` button: turns the choice over for every session of this OS user. Never rejects. */
export async function pressAuto($: EngineInterface): Promise<void> {
  if (!isInteractive || isPressing) return
  isPressing = true
  try {
    const isOn = !(await isAutoOn($))
    await $.store.set(AUTO_KEY, isOn)
    await showAuto($, isOn)
    armedFor = undefined
    isWatching = isOn && (await currentRestart($)).run !== null
    note($, isOn ? AUTO_ON_NOTE : AUTO_OFF_NOTE)
  } catch {
    note($, 'restart: auto was not changed (the store refused it)')
  } finally {
    isPressing = false
  }
}

/** The label of the auto button. */
export const autoLabel = (isOn: boolean | undefined): string => (isOn === true ? AUTO_ON_LABEL : AUTO_OFF_LABEL)

/** 1.15.0 (the owner): the auto row inside the `restart ▾` list, marked when on (as the login list's auto row). */
export function autoRow($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], isOn: boolean | undefined) {
  const { Button, Text } = $.ui.resolve(e)
  const label = `${isOn === true ? '● ' : '  '}${autoLabel(isOn)}`
  return (
    <Button key="restart-auto" label={label} onPress={() => void pressAuto($)}>
      <Text color={isOn === true ? ACCOUNT_COLOR : undefined}>{label}</Text>
    </Button>
  )
}

/** For the tests: a new process (or a hot reload: the module's own variables start over; `$.state` stays). */
export function resetAuto(): void {
  isInteractive = true
  quietFrom = undefined
  armedFor = undefined
  toldStuck = undefined
  isBlindTold = false
  isPressing = false
  isWatching = false
  isWorkUnknown = false
  isPrevCleared = false
  limitPending = false
  limitTold = undefined
  limitTicks = 0
  limitSince = 0
  bgToolSinceStop = false
  limitReset = undefined
  isOutMarked = false
  turnStartAt = undefined
  scan = undefined
  lowTicks = 0
  stopSeen = false
  cronMade = false
  wakeAt = undefined
  flowRan = false
  watched = new Set()
}
