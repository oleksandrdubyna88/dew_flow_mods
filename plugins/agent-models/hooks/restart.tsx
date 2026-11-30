// The restart button (1.13.0, todo/PLAN_agent_models_1_13_0.md). A mod can end its session (the built-in `exit`) but cannot start
// Claude again, so the restart needs the starter `bin/claude-run.sh`: it runs `claude` with AGENT_MODELS_RUN (an id for this
// launch) and AGENT_MODELS_RUN_PID (its pid). This file checks that it is that starter's direct child, keeps the id in `$.state`
// and removes both variables from its own environment (a `claude` started from a Bash call must never take them for its own). A
// press writes the marker the starter reads after the exit, and ends the session; the starter resumes it in its folder.
// The mark "a restart is needed": every minute the launcher link and this mod's installed record are compared with the versions
// this process loaded. Every function that takes `$` is a function declaration; this file owns its atoms.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { RestartRun, RestartView } from '../types'
import { ACCOUNT_COLOR, reasonLine } from './prompts'

const restartRun = atom({ plugin: 'agent-models', key: 'restartRun' } as const, null as RestartRun)
const restartView = atom({ plugin: 'agent-models', key: 'restartView' } as const, {} as RestartView)

export const RESTART_LABEL = 'restart'
export const NO_STARTER = 'restart needs Claude started with claude-run (see the agent-models README)'
export const AFTER_TURN = 'restart: a turn runs — press again when it ends'
export const agentsRunning = (n: number): string => `restart ends ${n} running agent${n === 1 ? '' : 's'} — press again within 10 s`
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

export function setRestartInteractive(value: boolean): void {
  isInteractive = value
}

/** From the main loop's turn.start (true) and turn.complete (false). */
export function setRestartBusy(value: boolean): void {
  isBusy = value
}

export async function currentRestart($: EngineInterface): Promise<{ run: RestartRun; view: RestartView }> {
  const [run, view] = await Promise.all([read($, restartRun).catch(() => null), read($, restartView).catch(() => ({}))])
  return { run: run ?? null, view: view ?? {} }
}

/** `a.b.c` newer than `x.y.z`, by numbers; anything not a version is not newer. */
export const isNewer = (a: string | undefined, b: string | undefined): boolean => {
  const parse = (v: string | undefined) => (v !== undefined && /^\d+(\.\d+)*/.test(v) ? v.match(/^\d+(\.\d+)*/)![0].split('.').map(Number) : undefined)
  const x = parse(a)
  const y = parse(b)
  if (x === undefined || y === undefined) return false
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d > 0
  }
  return false
}

/** The parent pid of a process from its `/proc/<pid>/stat` text (field 4, after the last `)`). */
export const parentPid = (stat: string): string | undefined => stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)[1]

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
    if (run === undefined || runPid === undefined) return
    await $.env.set('AGENT_MODELS_RUN', undefined).catch(() => undefined)
    await $.env.set('AGENT_MODELS_RUN_PID', undefined).catch(() => undefined)
    try {
      const pid = (await $.process.hookEnv()).CLAUDE_PID
      const stat = pid === undefined ? '' : String(await $.fs.read(`/proc/${pid}/stat`))
      if (/^[0-9a-f]{8,64}$/.test(run) && parentPid(stat) === runPid) await update($, restartRun, () => ({ run }))
    } catch (error) {
      starterProblem = `restart: the starter could not be checked (${reasonLine(error)})` // a starter is there: say why it is not used
    }
  } catch {
    // no starter known: the button says how to start one
  } finally {
    isDetecting = false
  }
}

async function homeOf($: EngineInterface): Promise<string> {
  const home = await $.env.get('HOME')
  if (home === undefined || home === '') throw new Error('HOME is not set')
  return home.replace(/\/$/, '')
}

/** Every minute (the 2 s tick calls it): whether Claude Code or this mod has a newer version installed than the one loaded. Never rejects. */
export async function restartTick($: EngineInterface): Promise<void> {
  try {
    ticks += 1
    if (ticks < CHECK_TICKS) return
    ticks = 0
    const home = await homeOf($)
    if (loaded === undefined) {
      const manifest = JSON.parse(String(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))) as { version?: string }
      loaded = { claude: (await $.session.version()).version, mod: manifest.version }
    }
    let needs: string | undefined
    const link = await $.process.run(['readlink', '-f', `${home}/.local/bin/claude`], { timeoutMs: 5000 }).catch(() => undefined)
    const linked = link?.exitCode === 0 ? /\/versions\/(\d[^/\s]*)\s*$/.exec(link.stdout)?.[1] : undefined
    if (isNewer(linked, loaded.claude)) needs = `${RESTART_LABEL} ↑ ${linked}`
    if (needs === undefined) {
      const record = JSON.parse(String(await $.fs.read(`${home}/.claude/plugins/installed_plugins.json`).catch(() => '{}'))) as { plugins?: Record<string, { version?: string }[]> }
      const installed = record.plugins?.[PLUGIN_ID]?.[0]?.version
      if (isNewer(installed, loaded.mod)) needs = `${RESTART_LABEL} ↑ mod ${installed}`
    }
    const cur = await read($, restartView)
    if (cur.needs !== needs) await update($, restartView, v => ({ ...v, needs }))
  } catch {
    // an unreadable link or record decides nothing
  }
}

function say($: EngineInterface, text: string): void {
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
    const base = ((await $.env.get('XDG_RUNTIME_DIR')) || undefined) ?? `${await homeOf($)}/.cache` // empty counts as unset, as in the starter
    const path = `${base.replace(/\/$/, '')}/agent-models/restart/${run.run}.json`
    const marker = {
      sessionId: await $.session.id(),
      cwd: await $.session.root(), // the project root: a shell `cd` does not move it, and the transcript is found from it
      pid: Number((await $.process.hookEnv()).CLAUDE_PID ?? 0),
      at: now,
      turns: await $.session.turns(),
    }
    await $.fs.write(path, JSON.stringify(marker))
    say($, 'restart: the session ends when it is idle, then starts again')
    try {
      await $.command.run({ command: 'exit' })
    } catch (error) {
      // A rejection can also come while the exit tears the session down: the marker is emptied only if this process still
      // lives after a few seconds (a sleep never ends in a process that has exited).
      await $.clock.sleep(REFUSED_GRACE_MS)
      const cleared = await $.fs.write(path, '{}').then(() => true, () => false) // the starter takes an emptied marker for none
      say($, `restart: the exit was refused: ${reasonLine(error)}${cleared ? '' : ` — the restart marker stays for 2 minutes: an exit now restarts (${path})`}`)
    }
  } catch (error) {
    say($, `restart: ${reasonLine(error)}`)
  }
}

type RenderEvent = Parameters<EngineInterface['ui']['resolve']>[0]

/** The button's label for this draw: `restart`, or `restart ↑ <version>` when a newer version is installed. */
export const restartLabel = (view: RestartView): string => view.needs ?? RESTART_LABEL

export function restartButton($: EngineInterface, e: RenderEvent, run: RestartRun, view: RestartView) {
  const { Button, Text } = $.ui.resolve(e)
  const label = restartLabel(view)
  return (
    <Button key="restart" label={label} dimColor={run === null} onPress={() => void pressRestart($)}>
      <Text color={view.needs !== undefined ? ACCOUNT_COLOR : undefined} dimColor={run === null}>{label}</Text>
    </Button>
  )
}
