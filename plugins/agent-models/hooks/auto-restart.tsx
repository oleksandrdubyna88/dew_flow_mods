// The automatic restart (1.13.3, todo/PLAN_agent_models_1_13_3.md). With `auto on` (one choice per OS user, `$.store`
// restart/auto) and the starter, a session whose minute check finds a newer Claude Code or mod installed restarts by itself, but
// only when it is quiet at two checks in a row. It never ends background work: the engine's own list (`classic.Stop`) must be
// empty, every agent ended, no engine shell alive, and a question it cannot answer counts as busy. The prompt box is read last,
// right before the exit. The exit is the restart button's (restart.tsx `restartNow`). This file owns its atom.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { RestartWork } from '../types'
import { note } from './notes'
import { ACCOUNT_COLOR } from './prompts'
import { currentRestart, installedNeeds, isRestartBusy, loadedText, previousRun, restartNow, showAuto } from './restart'
import type { RestartCheck } from './restart'
import { currentTasks } from './tasks'
import { currentWake } from './wake'

const restartWork = atom({ plugin: 'agent-models', key: 'restartWork' } as const, null as RestartWork)

export const AUTO_KEY = 'restart/auto'
export const AUTO_FOR_KEY = 'restart/autoFor'
export const AUTO_ON_LABEL = 'auto on'
export const AUTO_OFF_LABEL = 'auto off'
export const AUTO_ON_NOTE = 'restart: auto on — when a newer Claude or mod is installed, the session restarts by itself once it is quiet'
export const AUTO_OFF_NOTE = 'restart: auto off'
export const QUIET_MS = 120_000
export const WAKE_NEAR_MS = 600_000
const SHELL_TOOLS = new Set(['Bash', 'Monitor', 'PowerShell'])
const ENDED = new Set(['completed', 'failed', 'killed'])

export const autoSoonText = (what: string): string => `restart: auto in 1 minute — ${what} is installed; press auto to stop`
export const autoNowText = (what: string): string => `restart: auto — loading ${what}; the session ends now and comes back`
export const autoStuckText = (what: string): string => `restart: auto did not load ${what} — press restart by hand`
export const NO_LIST = 'the last turn left no list of its background work'
export const AUTO_BLIND_NOTE = 'restart: auto waits — the last turn left no list of its background work (a turn stopped by hand, or the engine did not send it); it goes on after the next answered turn'

let isInteractive = true
let quietFrom: number | undefined // when the last main turn ended (undefined: none yet in this process; the first check starts it)
let armedFor: string | undefined // the `needs` the first quiet check told
let toldStuck: string | undefined
let isBlindTold = false // the AUTO_BLIND_NOTE, once per process
let isAutoFailed = false // an exit refused in this process: no more automatic tries here
let isPressing = false
let watched: ReadonlySet<string> = new Set() // pids of children a Bash/Monitor call left running (a background command)

/** The tools whose calls may leave a background command (their pids are noted after the call). */
export const isWatchedTool = (tool: string): boolean => SHELL_TOOLS.has(tool)

export function setAutoInteractive(value: boolean): void {
  isInteractive = value
}

/** From the main loop's turn.start: a turn after the last Stop has no list yet. Never rejects. */
export async function noteTurnStart($: EngineInterface): Promise<void> {
  try {
    const now = await $.clock.now()
    await update($, restartWork, w => ({ ...(w ?? { tasks: 0, crons: 0, at: 0 }), turnAt: now }))
  } catch {
    // unrecorded: the process check and the agent list still hold
  }
}

/** From the main loop's turn.complete: the quiet time counts from here. */
export function noteTurnEnd(now: number): void {
  quietFrom = now
}

/** The engine's lists from `classic.Stop` (`isMain`) or `classic.SubagentStop`: kept in `$.state` (a hot reload keeps them). Never rejects. */
export async function noteStop($: EngineInterface, e: { background_tasks?: readonly unknown[]; session_crons?: readonly unknown[] }, isMain: boolean): Promise<void> {
  try {
    const now = await $.clock.now()
    const tasks = Array.isArray(e.background_tasks) ? e.background_tasks.length : 0
    const crons = Array.isArray(e.session_crons) ? e.session_crons.length : 0
    await update($, restartWork, w => ({ ...(w ?? {}), tasks, crons, at: now, ...(isMain ? { stopAt: now } : {}) }))
  } catch {
    // unrecorded: an older list stands
  }
}

/** One `ps -o pid=,etimes=,args=` line. */
export type Child = { pid: string; age: number; args: string }

export const parseChildren = (stdout: string): Child[] =>
  stdout.split('\n').flatMap(l => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)
    return m === null ? [] : [{ pid: m[1] ?? '', age: Number(m[2]), args: m[3] ?? '' }]
  })

/** A shell the engine started for a command: its line sources the session's shell snapshot (also behind a wrapper). */
export const isEngineShell = (args: string): boolean => /\/shell-snapshots\/snapshot-/.test(args)

/** The direct children of this Claude; undefined when they cannot be read (then nothing counts as quiet). */
async function childrenNow($: EngineInterface): Promise<Child[] | undefined> {
  try {
    const pid = (await $.process.hookEnv()).CLAUDE_PID
    if (pid === undefined || !/^\d+$/.test(pid)) return undefined
    const r = await $.process.run(['ps', '-ww', '-o', 'pid=,etimes=,args=', '--ppid', pid], { timeoutMs: 5000 })
    if (r.exitCode !== 0 && r.stdout.trim() !== '') return undefined // ps ends 1 when there is no child: an empty list
    if (r.exitCode !== 0 && r.stderr.trim() !== '') return undefined // a real failure
    return parseChildren(r.stdout)
  } catch {
    return undefined
  }
}

/** The `tool.call` part, after a Bash or Monitor call returned: a child started during it and still alive is background work (by its pid: an `exec` keeps it). Never rejects. */
export async function noteToolCall($: EngineInterface, tool: string, startedAt: number): Promise<void> {
  try {
    if (!SHELL_TOOLS.has(tool)) return
    if ((await currentRestart($)).run === null) return // no starter: no auto restart to hold back
    const now = await $.clock.now()
    const children = await childrenNow($)
    if (children === undefined) return // the snapshot-shell test at the check still sees it
    const since = Math.ceil((now - startedAt) / 1000) + 1
    const fresh = children.filter(c => c.age <= since && !/^\S*\bps\s/.test(c.args))
    if (fresh.length > 0) watched = new Set([...watched, ...fresh.map(c => c.pid)])
  } catch {
    // nothing learned: the checks stay as they were
  }
}

/** Why the session is not quiet now, or undefined when it is. Every question it cannot answer is a reason; the prompt box is read last. */
export async function busyReason($: EngineInterface, now: number): Promise<string | undefined> {
  if (isRestartBusy()) return 'a turn runs'
  if (quietFrom === undefined) quietFrom = now
  if (now - quietFrom < QUIET_MS) return 'the last turn ended under 2 minutes ago'
  const work = await read($, restartWork).catch(() => undefined)
  if (work === undefined) return 'the background work is not known'
  if (work !== null && work.turnAt !== undefined && (work.stopAt ?? -1) < work.turnAt) return NO_LIST
  if (work !== null && work.tasks > 0) return 'background work runs'
  if (work !== null && work.crons > 0) return 'a wake-up or cron is scheduled'
  // `state` is in the engine since 2.1.33x (not in the pinned 2.1.330 types); absent, the session counts as busy
  const info = (await $.session.info().catch(() => undefined)) as { state?: { status?: string } } | undefined
  if (info?.state?.status !== 'idle') return `the session is ${info?.state?.status ?? 'not known'}`
  const agents = await $.agent.list().catch(() => undefined)
  if (agents === undefined) return 'the agents are not known'
  if (agents.some(a => a.status === 'pending' || a.status === 'running' || a.status === 'waiting' || (a.teammateId !== undefined && !ENDED.has(a.status)))) return 'an agent runs'
  const children = await childrenNow($)
  if (children === undefined) return 'the background commands are not known'
  watched = new Set([...watched].filter(pid => children.some(c => c.pid === pid))) // an ended pid leaves
  if (watched.size > 0 || children.some(c => isEngineShell(c.args))) return 'a background command runs'
  const wake = await currentWake($)
  if (wake !== null && wake.nextAt - now < WAKE_NEAR_MS) return 'the wake is due soon'
  const tasks = await currentTasks($)
  if (tasks.isOpen || tasks.editing !== undefined) return 'the tasks view is open'
  if ((await $.prompt.read()).text !== '') return 'the prompt box holds a draft'
  return undefined
}

async function isAutoOn($: EngineInterface): Promise<boolean> {
  return (await $.store.get(AUTO_KEY).catch(() => undefined)) === true
}

/** The store's record of the last automatic restart: the run that ended, what it restarted for, the versions it had loaded. */
type AutoFor = { run: string; needs: string; loaded: string }

async function autoForOf($: EngineInterface): Promise<AutoFor | undefined> {
  const v = (await $.store.get(AUTO_FOR_KEY).catch(() => undefined)) as Partial<AutoFor> | null | undefined
  return typeof v?.run === 'string' && typeof v.needs === 'string' && typeof v.loaded === 'string' ? (v as AutoFor) : undefined
}

/**
 * After each minute check (restart.tsx `restartTick`): the two quiet checks in a row, the recheck of the installed versions,
 * the loop guard, then the exit. Never rejects.
 */
export async function autoTick($: EngineInterface, check: RestartCheck | undefined): Promise<void> {
  try {
    if (check === undefined) return // no check this tick
    const isOn = await isAutoOn($)
    await showAuto($, isOn)
    const { run } = await currentRestart($)
    if (!isOn || !isInteractive || run === null || isAutoFailed || check.needs === undefined) {
      armedFor = undefined
      return
    }
    const what = check.what ?? check.needs
    const done = await autoForOf($)
    if (done !== undefined && done.run === previousRun() && done.needs === check.needs && done.loaded === loadedText()) {
      // this process is the automatic restart for this very version, and it did not load: never again for it
      armedFor = undefined
      if (toldStuck !== check.needs && note($, autoStuckText(what))) toldStuck = check.needs
      return
    }
    const reason = await busyReason($, await $.clock.now())
    if (reason !== undefined) {
      armedFor = undefined
      if (reason === NO_LIST && !isBlindTold) isBlindTold = note($, AUTO_BLIND_NOTE) // the only reason that may never pass by itself
      return
    }
    if (armedFor !== check.needs) {
      armedFor = check.needs
      note($, autoSoonText(what))
      return
    }
    armedFor = undefined
    const again = await installedNeeds($) // the versions read again just before the exit
    if (again.needs !== check.needs || !(await isAutoOn($))) return
    const now = await $.clock.now()
    if ((await busyReason($, now)) !== undefined) return // all again, the prompt box last
    await $.store.set(AUTO_FOR_KEY, { run: run.run, needs: check.needs, loaded: loadedText() ?? '' })
    const isEnded = await restartNow($, run.run, now, autoNowText(what))
    if (!isEnded) {
      isAutoFailed = true // the button still works by hand
      await $.store.set(AUTO_FOR_KEY, null).catch(() => undefined)
    }
  } catch {
    armedFor = undefined // a failed step ends nothing; the count starts again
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
    note($, isOn ? AUTO_ON_NOTE : AUTO_OFF_NOTE)
  } catch {
    note($, 'restart: auto was not changed (the store refused it)')
  } finally {
    isPressing = false
  }
}

/** The label of the auto button. */
export const autoLabel = (isOn: boolean | undefined): string => (isOn === true ? AUTO_ON_LABEL : AUTO_OFF_LABEL)

export function autoButton($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], isOn: boolean | undefined) {
  const { Button, Text } = $.ui.resolve(e)
  const label = autoLabel(isOn)
  return (
    <Button key="restart-auto" label={label} onPress={() => void pressAuto($)}>
      <Text color={isOn === true ? ACCOUNT_COLOR : undefined} dimColor={isOn !== true}>{label}</Text>
    </Button>
  )
}

/** For the tests: a new process. */
export function resetAuto(): void {
  isInteractive = true
  quietFrom = undefined
  armedFor = undefined
  toldStuck = undefined
  isBlindTold = false
  isAutoFailed = false
  isPressing = false
  watched = new Set()
}
