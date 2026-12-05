// Relogin (1.16.0, research/PLAN_agent_models_1_16_0.md): the buttons of the login list that restart this session with a key as its
// login (or back on the normal login), and the one that asks every idle session on a guarded normal login to do so (the acting side is
// in auto-restart.tsx, which owns the restart paths' busy flag). A mod can end its session but not start Claude again, so every
// relogin needs the claude-run starter: the marker names the login, the starter reads the token from the keys file (never here).
// Every function that takes `$` is a function declaration.
import type { EngineInterface } from 'claude-code'

import type { KeyRowView, RestartRun } from '../types'
import { claimRestartPath } from './auto-restart'
import { BAD_START_LABEL, setKeysNote } from './keys'
import type { ReloginUi } from './keys-list'
import { NORMAL_TARGET } from './keys-rules'
import { isFileLabel, writeReloginRequest } from './keys-store'
import { userOf } from './platform'
import { reasonLine } from './prompts'
import { AFTER_TURN_RELOGIN, anotherRestart, currentRestart, isRestartBusy, isRestartInteractive, reloginTo, say, setReloginConfirm, starterProblemText } from './restart'

const CONFIRM_MS = 10_000
export const NO_STARTER_RELOGIN = 'relogin needs Claude started with claude-run (see the agent-models README)'
export const AS_TOKEN = "this session's login is its own token (claude-as, or CLAUDE_CODE_OAUTH_TOKEN set before Claude started)"
export const ANOTHER_RESTART = anotherRestart('relogin')
export const RELOGIN_ALL_SENT = 'relogin all: sent — idle sessions on the normal login move to keys within 10 minutes'
export const alreadyOn = (label: string): string => `this session is already logged in with ${label}`
export const agentsEnd = (n: number, what: string): string => `relogin ends ${n} running agent${n === 1 ? '' : 's'} — press relogin on ${what} again within 10 s`
const targetName = (target: string): string => (target === NORMAL_TARGET ? 'the normal login' : target)

/**
 * Why relogin on `target` is dim (the note a press on it shows), or undefined when it can be pressed. `row`: the key's row (none: the
 * normal login's). 1.17.0: a full key is no reason (relogin keeps its place over the cap). The in-place pick of a key is another button: a label the starter cannot read dims only relogin.
 */
export function reloginReason(run: RestartRun, target: string, row?: KeyRowView): string | undefined {
  if (run === null) return NO_STARTER_RELOGIN
  if (run.asToken === true) return AS_TOKEN
  if (row === undefined) return run.loginKey === undefined ? 'this session is already on the normal login' : undefined
  if (run.loginKey === row.label) return alreadyOn(row.label) // by the login, never by `isCurrent` (which can be an in-place pick)
  if ((row.state === 'out' || row.state === 'bad') && row.reason !== undefined) return row.reason // out, or a label the shared folder cannot hold; a full key (1.17.0) takes the place over the cap
  if (!isFileLabel(row.label)) return BAD_START_LABEL
  return undefined
}

/** What the login list needs of this module: the starter's state and the presses. */
export function reloginUi($: EngineInterface, run: RestartRun): ReloginUi {
  return {
    hasStarter: run !== null,
    isKeyLogin: run?.loginKey !== undefined,
    reasonOf: (target, row) => reloginReason(run, target, row),
    press: target => pressRelogin($, target),
    pressAll: () => pressReloginAll($),
  }
}

/** The running agents (pending, running or waiting); rejects when the engine cannot list them. */
async function runningAgents($: EngineInterface): Promise<number> {
  const list = await $.agent.list()
  return list.filter(a => a.status === 'pending' || a.status === 'running' || a.status === 'waiting').length
}

/**
 * The press on a relogin button: with the starter, restart this session on `target` (a key label, or NORMAL_TARGET) when it is idle.
 * Running agents need a second press of the same target within 10 s (another target asks again). Never rejects.
 */
export async function pressRelogin($: EngineInterface, target: string): Promise<void> {
  try {
    if (!isRestartInteractive()) return
    const { run, view } = await currentRestart($)
    if (run === null) return say($, starterProblemText() ?? NO_STARTER_RELOGIN)
    if (run.asToken === true) return say($, `relogin: ${AS_TOKEN}`)
    if (isRestartBusy()) return say($, AFTER_TURN_RELOGIN)
    const now = await $.clock.now()
    let agents: number
    try {
      agents = await runningAgents($)
    } catch (error) {
      return say($, `relogin: the running agents are not known (${reasonLine(error)}) — press again`) // never taken as none
    }
    const confirm = view.reloginConfirm
    if (agents > 0 && !(confirm !== undefined && confirm.target === target && confirm.until > now)) {
      await setReloginConfirm($, { until: now + CONFIRM_MS, target })
      return say($, agentsEnd(agents, targetName(target)))
    }
    const release = claimRestartPath()
    if (release === undefined) return say($, ANOTHER_RESTART)
    try {
      await setReloginConfirm($, undefined)
      await reloginTo($, run, target, `relogin: the session ends and comes back on ${targetName(target)}`)
    } finally {
      release()
    }
  } catch (error) {
    say($, `relogin: ${reasonLine(error)}`)
  }
}

/** 16 hex: the moment (ms) and this process's pid, so two presses never share an id. */
async function requestId($: EngineInterface, now: number): Promise<string> {
  const pid = Number((await $.process.hookEnv()).CLAUDE_PID ?? 0)
  return `${now.toString(16).padStart(12, '0').slice(-12)}${(Number.isSafeInteger(pid) ? pid % 0x10000 : 0).toString(16).padStart(4, '0')}`
}

/** The press on `relogin all idle sessions onto keys`: one request, overwritten by each press (the sessions that act on it are in auto-restart.tsx). Never rejects. */
export async function pressReloginAll($: EngineInterface): Promise<void> {
  try {
    if (!isRestartInteractive()) return
    const now = await $.clock.now()
    await writeReloginRequest($, { id: await requestId($, now), at: now, user: (await userOf($)).slice(0, 64) })
    await setKeysNote($, RELOGIN_ALL_SENT)
  } catch (error) {
    await setKeysNote($, `relogin all: not sent (${reasonLine(error)})`)
  }
}
