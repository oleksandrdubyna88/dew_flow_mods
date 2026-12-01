# PLAN — agent-models mod 1.13.3: the automatic restart (`auto` button)

> Status: **DRAFT 2026-12-01; for review.** Scope: `plugins/agent-models/` (`hooks/auto-restart.tsx` new, `hooks/restart.tsx`,
> `hooks/register.tsx`, `hooks/answer.tsx` (the row width), `hooks/notes.ts`, `types/index.d.ts`, version 1.13.3, the mod's
> tests), `README.md`, `research/module_tests.md`, `todo/README.md`. Parent: the mod at `eab5448` (1.13.2). The owner allowed
> building, merging and deploying autonomously (2026-11-30); a merge waits while a promotion waits (it tags only main's tip).

## Plan changes

> Epoch 1 · draft 2026-12-01 · state: open

  (First draft.)

## Goal (the owner's words, 2026-12-01, translated from Russian)

"Yes, the manual restart works. Make the auto button." The 1.13.0 plan set the rule for it: the automatic restart must never end
the owner's long background jobs or running subagents.

## Design

### A. The button

- With the starter (`restartRun` set), a second button after `restart`: `auto off` (dim) or `auto on` (the account color). A press
  turns it over. Without the starter there is no `auto` button (the `restart ▾` set-up list stays as it is); never in a `-p` run.
- The choice is one per OS user (`$.store` `restart/auto`, a boolean; none = off): it is for every session of this user. Each
  session reads it at its start and at each minute check, so a press in one session reaches the others within a minute.
- Off by default: an automatic exit must be asked for.
- A press tells: `restart: auto on — when a newer Claude or mod is installed, the session restarts by itself once it is quiet`, or
  `restart: auto off`.

### B. When it restarts

The minute check of 1.13.0 (`restartTick`) finds `needs` (a newer Claude Code or mod installed than this process loaded). With
`auto on`, the session restarts only when **all** of these hold at two minute checks in a row:

1. No turn of the main conversation runs, and the last one ended 2 minutes ago or more (`turn.complete`).
2. `$.session.info().state.status` is `idle` (no background agent, no permission prompt, no dialog, no question waiting).
3. `$.agent.list()` answers and shows no agent `pending`, `running` or `waiting` (a refused list counts as busy).
4. **No background shell:** no child process of `CLAUDE_PID` is a shell the engine started for a command (`ps -o args= --ppid
   <pid>`: a `bash`/`sh`/`zsh` whose line sources `shell-snapshots/snapshot-`). With no turn running, such a child is a background
   command or a monitor. MCP servers and other children do not count. A failed `ps` counts as busy.
5. **No scheduled wake-up of the session:** a `ScheduleWakeup` call keeps the session until its time has passed (plus 1 minute;
   `stop: true` clears it); any `CronCreate` call keeps it for the rest of this process (session crons do not come back after an
   exit). Seen through the existing `tool.call` hook; the call itself is never changed.
6. The prompt box is empty (`$.prompt.read().text === ''`): a draft is never lost.

At the first check where all hold: the message `restart: auto in 1 minute — <what> is installed; press auto to stop`. At the next
check, if all still hold: the installed versions are read again (the link and the record, as in 1.13.0); `needs` must still be
there. Then the same restart as the button (the marker, `exit`); the starter resumes the session and 1.13.2 tells
`restart: session … restored in …`. Any check where one fails starts the count again.

### C. No loop

Before the exit the store keeps `restart/autoFor` = `{ <session id>: <needs> }` (the last 20 sessions). If a resumed session
still shows the same `needs` (the starter ran another `claude`, or the update did not load), it never restarts automatically
for that `needs` again, and tells once: `restart: auto did not load <what> — press restart by hand`. A new version (a new
`needs`) may restart once more.

### D. Code

- `hooks/auto-restart.tsx` (new): the atom part of `restartView` (`auto?: boolean`), `pressAuto`, `autoTick` (called by
  `restartTick` after `needs` is known), `noteScheduling` (the `tool.call` part), `isEngineShell` (one `ps` line), `autoButton`.
- `hooks/restart.tsx`: the marker-and-exit part of `pressRestart` moves to `restartNow($, run)` so both use it; `restartTick` gives
  `needs` and `what` to `autoTick`.
- `hooks/register.tsx`: `setRestartQuietFrom(now)` at `turn.complete`; `noteScheduling` in the `tool.call` hook; the button.
- `hooks/answer.tsx`: `accountRowCells` counts the `auto` button.
- Version 1.13.3: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `auto restart: with auto on, a newer Claude or mod is loaded
  by itself when the session is quiet`.

## Tests

- **A1** auto off: `needs` and all quiet → no message, no exit.
- **A2** auto on, all quiet: the first check tells `auto in 1 minute`; the second writes the marker and runs `exit`.
- **A3** each blocker alone holds it (a turn runs; the last turn ended under 2 minutes ago; state not idle; an agent running; the
  agent list refused; a background shell child; `ps` failed; a `CronCreate` seen; a `ScheduleWakeup` not yet due; text in the
  prompt box); a blocker at the second check starts the count again.
- **A4** the recheck before the exit: the newer version gone → no exit.
- **A5** no loop: the same session id and `needs` recorded → no exit, told once; a new `needs` restarts.
- **A6** the press turns the store over and tells; no `auto` button without the starter; a `-p` run never restarts.
- **A7** `isEngineShell`: the engine's snapshot shell counts; `coai-mcp`, `creds-mcp`, a plain `bash` do not.

## Owner checks (after the release)

1. With the starter, the row shows `restart  auto off`; a press shows `auto on`.
2. With `auto on`, after `claude plugin update agent-models@dew-flow-mods` (or a new Claude Code), an idle session tells
   `auto in 1 minute`, then restarts by itself and tells `restored`.
3. While a background command or a subagent runs, it does not restart.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner checks
recorded; this plan moved to `research/` as IMPLEMENTED.
