# PLAN — agent-models mod 1.13.3: the automatic restart (`auto` button)

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.13.3 on 2026-12-01 (PR #19, `f3d92f8`, tag `agent-models--v1.13.3`). Deviations: 2 changes after approval, each recorded with its cause under `Plan changes` below (with the review records). Owner checks: not reported back one by one. (Before: APPROVED 2026-12-01 (epoch 1, by reviewers: the coai plan round and the Opus plan review); build next.) Scope:
> `plugins/agent-models/` (`hooks/auto-restart.tsx` new, `hooks/restart.tsx`, `bin/claude-run.sh` (one variable), `hooks/register.tsx`, `hooks/answer.tsx` (the row width), `hooks/notes.ts`, `types/index.d.ts`, version 1.13.3, the mod's
> tests), `README.md`, `research/module_tests.md`, `todo/README.md`, `research/module_marketplace.md`, and in `tools/`: `claude-run.test.mjs`,
> `agent-models-extract.test.mjs` (X17), `type-baseline.json`. Parent: the mod at `eab5448` (1.13.2). The owner allowed
> building, merging and deploying autonomously (2026-11-30); a merge waits while a promotion waits (it tags only main's tip).

## Plan changes

> Epoch 1 · approved 2026-12-01 · by reviewers · state: closed

  (The coai plan round (proceed, 5 findings): accepted a background job that `exec`s or runs as a grandchild (the engine's own
  list is now the main check), the last checks right before the exit, and a loop record that cannot block a restart that never
  happened; declined the copy-proof source (the mod's home is this repo since 1.6.0) and a real-engine test before the release
  (it needs the real HOME; the owner checks name the cases). The Opus plan review (4 blockers, all accepted): a draft in the
  tasks view; a cron forgotten after a hot reload; workflows and MCP monitors that no process check sees; a loop when the
  restart starts a new session (no turn) or loads another copy. So: the engine's `classic.Stop` lists (`background_tasks`,
  `session_crons`) kept in `$.state`; the loop guard follows the starter's runs, not the session id; idle teammates, a missing
  state and a near wake hold it; `ps -ww`, the snapshot path anywhere in the line.)

  Change 1 (2026-12-01, during the build): a `classic.*` hook was banned in 1.3 (X17: on 2026-11-11 one was skipped, with a
  warning per prompt). Only `classic.Stop` and `classic.SubagentStop` are allowed now (X17 names them). If the engine skips
  them, no list comes, so no automatic restart: safe. The mod then tells once per process `restart: auto waits — the engine has
  not listed the background work …` (test A3e), so the owner sees why it does not restart.

  Change 2 (2026-12-01, the code reviews: the coai code round and the Opus code review; a second change, so a full re-review of
  the plan and the code follows before the merge): the main `classic.Stop` only (a `SubagentStop` could replace the session's
  list; X17 allows `classic.Stop` alone); no list, a Stop without both lists, or a list that could not be recorded is busy; the
  loop record is kept by run (`restart/autoFor` = `{ <run>: { needs, loaded, at } }`, the last 20), so other sessions never
  replace it; the previous run and a refused exit are kept in `$.state` (a hot reload keeps them); a note typed in the closed
  tasks view holds it; the marker is built before the last checks and the turn is checked once more before the write; `ps`
  that ends 0 is read, 1 with no output means no child, any other end is busy; the button's label is read from the store at the start; a told countdown that
  is held says why (`restart: auto waits — <reason> …`); the Bash/Monitor children are followed only while auto is on. Declined:
  a real-product scenario (the real HOME) and the fixture cast (the engine's type; the repo's standing pattern).

  The full re-review of Change 2 (the coai code round 2, proceed; the Opus re-review: no blocker, plan and code match): each
  run's loop record under its own key (`restart/autoFor/<run>`: no session writes another's; the previous run's record is
  removed once the process runs the newest version); a record that cannot be read holds it; the marker is written before the
  last checks and emptied when they hold it; children not readable after a Bash or Monitor call are busy until the next Stop;
  a failure after the countdown is told and stops the automatic tries; any agent that has not ended (also an idle subagent)
  holds it. Declined again: the real-product scenario and the fixture cast (as above), and "the starter does not pass the
  previous run" (false: the shaped diff leaves out `bin/`; S1 1.13.3 tests it).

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

1. No turn of the main conversation runs, and the last one ended 2 minutes ago or more; with no turn yet in this process (a
   start, a hot reload), 2 minutes after the first check.
2. **The engine's own list of background work is known and empty.** A mod hears every `classic.Stop` (the settings hook event,
   raised with or without a settings hook) with `background_tasks` (shells, subagents, monitors, workflows, MCP tasks) and
   `session_crons` (CronCreate, ScheduleWakeup, `/loop`). The last list is kept in `$.state` (`restartWork`: the counts, the
   time), so a hot reload keeps it. Not empty, none yet, a Stop without both lists, or one not recorded: busy. A main turn that started after the last
   `classic.Stop` (an interrupted turn may have none): busy until the next one. A finished background job wakes the session, so
   its own turn ends with a new list.
3. `$.session.info().state.status` is `idle` (a missing state is busy).
4. `$.agent.list()` answers and shows no agent that has not ended (`completed`, `failed`, `killed`): an `idle` subagent or
   teammate waits for a message, alive. A refused list is busy.
5. **The process check (a second net):** no child of `CLAUDE_PID` is a shell the engine started for a command (`ps -ww -o
   pid=,etimes=,args= --ppid <pid>`: `shell-snapshots/snapshot-` anywhere in the line), and no child that a Bash or Monitor call
   left running (its pid, noted after the call while auto is on: an `exec` keeps the pid; PowerShell calls too). A failed `ps`
   is busy; children not readable after such a call are busy until the next Stop.
6. The mod's own wake is not due within 10 minutes (the restart starts its hour again).
7. The mod's tasks view is closed, no note is being edited or being sent, and no typed note waits in its add field (that text
   lives in this process).
8. Last, right before the exit: the prompt box is empty (`$.prompt.read().text === ''`). This is read after every other check,
   so the gap to the exit is one marker write. A draft on another surface (a remote bridge) is not seen: out of scope.

At the first check where all hold: the message `restart: auto in 1 minute — <what> is installed; press auto to stop`. At the next
check, if all still hold: the installed versions are read again (the link and the record, as in 1.13.0); `needs` must still be
there and `auto` still on; then all checks once more, the prompt box last. Then the same restart as the button (the marker,
`exit`); the starter resumes the session and 1.13.2 tells `restart: session … restored in …`. Any check where one fails starts
the count again.

### C. No loop

The starter passes one more variable on a restart: `AGENT_MODELS_PREV_RUN`, the run id of the process it restarts after (for a
resume and for a plain new start alike). The mod reads it with the other three (the same parent check), keeps it in `$.state`
with the run id, and removes it.

Before the exit the store keeps `restart/autoFor/<run>` = `{ needs, loaded, at }` (this process's run id, the `needs`, the
versions this process loaded); a process that runs the newest version removes its previous run's record. A process whose
`PREV_RUN` is a recorded run, with the same `needs` and the same loaded versions, is an automatic
restart that did not load the update (the starter ran another `claude`, or another copy of the mod was loaded): it never
restarts automatically for that `needs`, and tells once: `restart: auto did not load <what> — press restart by hand`. Other
sessions have other runs and their own entries, so they neither hold nor free it. A refused exit stops the automatic restart
in that process, also after a hot reload (`$.state`; the button still works). A process killed before the exit leaves a record that no starter restart follows.

### D. Code

- `hooks/auto-restart.tsx` (new): `pressAuto`, `autoTick` (after `restartTick` gives its check), `noteStop` (the
  `classic.Stop` lists into `$.state`), `noteToolCall` (the pids a Bash or Monitor call left), `busyReason`, `isEngineShell`,
  `autoButton`.
- `hooks/restart.tsx`: the marker-and-exit part of `pressRestart` moves to `restartNow`; `installedNeeds` (the version read)
  is shared; `restartTick` returns its check; `detectStarter` keeps `PREV_RUN` and the resumed id.
- `bin/claude-run.sh`: `AGENT_MODELS_PREV_RUN` on a restart.
- `hooks/register.tsx`: the `classic.Stop` hook; the turn's start and end; `noteToolCall` in the
  `tool.call` hook (the call itself is never changed); the button.
- `hooks/answer.tsx`: `accountRowCells` counts the `auto` button.
- Version 1.13.3: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `auto restart: with auto on, a newer Claude or mod is loaded
  by itself when the session is quiet`.

## Tests

- **A1** auto off: `needs` and all quiet → no message, no exit.
- **A2** auto on, all quiet: the first check tells `auto in 1 minute`; the second writes the marker and runs `exit`.
- **A3** each blocker alone holds it: a turn runs; the last turn ended under 2 minutes ago; no turn yet and under 2 minutes; a
  `classic.Stop` list with a background task, with a cron; a turn started after the last Stop; state not idle; state absent; an
  agent running; an idle teammate; the agent list refused; an engine shell child; a pid a Bash call left; `ps` failed; the wake
  due in 5 minutes; the tasks view open; text in the prompt box. A blocker at the second check starts the count again.
- **A4** the recheck before the exit: the newer version gone → no exit; auto turned off between → no exit.
- **A5** no loop: a process whose `PREV_RUN` is the recorded run with the same `needs` and loaded versions → no exit, told once;
  another session (another run) restarts and writes only its own record; a refused exit stops the automatic tries, also after a
  hot reload. A5b a record that cannot be read holds it; A5c a failure after the countdown is told; A5d the marker is emptied
  when the last checks hold it.
- **A6** the press turns the store over and tells; no `auto` button without the starter; a `-p` run never restarts.
- **A7** `isEngineShell`: the engine's snapshot shell counts (also behind a wrapper); `coai-mcp`, `creds-mcp`, a plain `bash` do
  not. `parseChildren` reads the `ps` lines.
- **A8** the `classic.Stop` list and the previous run survive a hot reload (`$.state`); a failed record is never trusted.
- **A9** the button label comes from the store at the start.
- **S1** (tools) the starter passes `AGENT_MODELS_PREV_RUN` (the previous run id) on a resume and on a plain restart, none at the
  first launch.

## Owner checks (after the release)

1. With the starter, the row shows `restart  auto off`; a press shows `auto on`.
2. With `auto on`, after `claude plugin update agent-models@dew-flow-mods` (or a new Claude Code), an idle session tells
   `auto in 1 minute`, then restarts by itself and tells `restored`.
3. While a background command or a subagent runs, it does not restart.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner checks
recorded; this plan moved to `research/` as IMPLEMENTED.
