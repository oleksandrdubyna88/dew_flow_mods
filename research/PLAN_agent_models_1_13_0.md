# PLAN — agent-models mod 1.13.0: a restart button that brings the same session back, and the "restart needed" mark

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.13.0 on 2026-11-30 (PR #16, `eb0f252`, tag `agent-models--v1.13.0`). Deviations: no change after approval was recorded; what the reviews changed is in the review records of this plan, where present. Owner checks: the owner reported the manual restart works (2026-12-01). (Before: APPROVED 2026-11-30 (epoch 1, by reviewers: the coai consultant (consask) and the Opus plan review; the review's
> suggested cut taken); build next.) Scope: `plugins/agent-models/` (`hooks/restart.tsx`, the button in the account row,
> version 1.13.0, the mod's tests), the starter `plugins/agent-models/bin/claude-run.sh` and its tests in `tools/`, `README.md`,
> `research/module_tests.md`, `todo/README.md`. Parent: the mod at `c256f94` (1.12.0). The owner allowed building, merging and
> deploying autonomously (2026-11-30).

## Plan changes

> Epoch 1 · approved 2026-11-30 · by reviewers · state: closed

  (The first draft held three things: the restart by hand, the automatic restart, and a key folder shared by several OS users.
  The Opus plan review found no blocker and 7 major points, most in the automatic restart and the shared folder, and suggested a
  cut; this plan is that cut. Later: 1.13.1 the automatic restart (it must never end the owner's long background jobs or running
  subagents), after the hand restart works on the owner's machine; 1.14.0 the shared folder, after the owner answers the choice
  order and where the 3 users are. Accepted for this cut: the starter's variables checked against the parent pid and removed
  from child processes; a marker with the session id, cwd, pid and time, removed when the exit is refused; a session with no
  turn starts new; an allow-list of arguments; the starter never calls itself and works with `claude-as`; the pins do not come
  back (they are kept in memory only); the version check reads the launcher link, not a binary run. The coai plan round
  (proceed, 5 findings): accepted the supported platforms named (Linux and WSL, through `/proc`; `claude-as` ends with `exec`,
  so the starter stays the direct parent) and relative path arguments read against the launch folder (test S1); declined the
  copy-proof pin (the mod's home is this repo since 1.6.0), a marker after a crash (the person asked for the session back) and a
  real-engine restart test (it needs the real HOME; the owner check names all three restored choices).)

## Goal (the owner's words, 2026-11-30, translated from Russian)

"Claude sometimes shows in the console that a restart is needed. Can we add a restart button, so that I don't do the exit,
remember which session I was in, and resume?" Then: "the restart button must have an auto mode too … and a manual restart
now." (The auto mode is 1.13.1.)

## Design

### A. The starter `claude-run` (`bin/claude-run.sh`)

- **Use:** the owner makes `claude` an alias of it once (the README gives the line); `claude-run claude-as <label> …` works too.
- **It runs** the real `claude` (`command -v claude`, never itself) with two variables: `AGENT_MODELS_RUN` (a random id for this
  launch) and `AGENT_MODELS_RUN_PID` (its own pid).
- **After `claude` ends** it looks for the marker `<runtime dir>/agent-models/restart/<run id>.json` (`$XDG_RUNTIME_DIR`, else
  `~/.cache`; the folder 0700). No marker, an empty or broken one, or one older than 2 minutes: it ends with `claude`'s code.
  Else it removes the marker, goes to the marker's folder, and starts again:
  - `claude --resume <session id>` with the original arguments that are on its allow-list (`--model`, `--permission-mode`,
    `--dangerously-skip-permissions`, `--add-dir`, `--plugin-dir`, `--settings`, `--mcp-config`, `--verbose`, `--debug`); a
    prompt, `-p`, `-c`, `-r`, `--session-id`, `--fork-session` are dropped; with an argument it does not know, it keeps none;
  - plain `claude` (the same allowed arguments) when the marker says the session had no turn yet (no transcript to resume).
- If the resume fails at once (exit code not 0 within 5 s), it prints the session id and stops: no loop.

### B. The `restart` button (`hooks/restart.tsx`)

- **Started by the starter?** At the first session start or draw, the mod reads the two variables, and checks that the parent of
  `CLAUDE_PID` (`/proc/<pid>/stat` field 4) is `AGENT_MODELS_RUN_PID`. Then it keeps the run id in `$.state` (it survives a hot
  reload) and removes both variables from its own environment (`$.env.set(…, undefined)`), so a `claude` started from a Bash
  call never takes them for its own.
- **The press**, in a session with the starter:
  - while a turn runs: a toast `restart: after this turn — press again then`;
  - while subagents run (`$.agent.list()` shows `pending`, `running` or `waiting`): the first press says `restart ends N running
    agents — press again within 10 s`; the second press goes on;
  - else it writes the marker (`{ sessionId, cwd, pid, at, turns }`) and runs the built-in `exit`. If the exit is refused, it
    empties the marker and says why.
  - The session comes back with its tasks, key choice and wake choice (all kept per session id). The pins and the open lists do
    not (the pins are kept only in memory).
- **Without the starter:** the button is dim, and a press says `restart needs Claude started with claude-run (see README)`.
- **Never in a `-p` run.**
- **Platforms:** Linux and WSL (the parent check reads `/proc`). Elsewhere the button is dim, with the reason.

### C. The mark "a restart is needed"

- **Every minute** at the tick:
  1. Claude Code: the launcher link `~/.local/bin/claude` read with `readlink -f` (one `$.process.run`, 5 s timeout); when it
     points into `…/versions/<v>` and `<v>` is newer than the version this process loaded (`$.session.version()`, captured once).
  2. This mod: its installed version (`~/.claude/plugins/installed_plugins.json`) against the version it loaded (captured once).
  An unreadable link or record decides nothing.
- **The button** then says `restart ↑ 2.1.333` (or `restart ↑ mod 1.13.1`) in orange; else `restart` in its usual color.

### D. Version

`plugin.json` 1.13.0.

## Tests

- **S1** (`tools/claude-run.test.mjs`, a fake `claude`): no marker ends with the child's code; a marker resumes the session id in
  its folder with the allowed arguments; a prompt and `-p`/`-c`/`-r` are dropped; an unknown argument keeps none; a marker with
  no turn starts plain; a stale or broken marker ends; a quick failed resume stops; `claude-as` is kept in front; a relative
  path argument is read against the launch folder.
- **B1** The button with the starter (variables, parent pid): a press writes the marker and runs `exit`; the variables are removed.
- **B2** A refused exit empties the marker and says why; a running turn defers; running agents need a second press.
- **B3** Without the starter, or a wrong parent pid: dim, with the reason; a `-p` run shows no button.
- **C1** A newer linked Claude version, or a newer installed mod, marks `restart ↑ …`; an unreadable link marks nothing.

## Owner checks (after the release)

1. Add the alias line from the README, start Claude, press `restart`: the same session comes back, with its tasks, its key
   choice and its wake choice.
2. After a Claude update, the button says `restart ↑ <version>`.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner
checks recorded; this plan moved to `research/` as IMPLEMENTED.
