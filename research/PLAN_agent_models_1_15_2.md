# PLAN — agent-models mod 1.15.2: a key login moves to the next key — at its limit, and under 5% left

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.15.2 on 2026-12-01 (PR #23, `f3151de`, tag `agent-models--v1.15.2`). Deviations: 1 change after approval, each recorded with its cause under `Plan changes` below (with the review records). Owner checks: not reported back one by one. (Before: APPROVED 2026-12-01 (the owner); in review.) Scope: `plugins/agent-models/` (`hooks/auto-restart.tsx`, `hooks/keys.tsx`,
> `hooks/keys-rules.ts`, `hooks/restart.tsx`, `hooks/register.tsx`, `hooks/notes.ts`, version 1.15.2, the mod's tests), `README.md`,
> `research/module_tests.md`, `research/module_marketplace.md`, `todo/README.md`. Parent: the mod at `0c20316` (1.15.1). The owner
> said "yes, plan and do" (2026-12-01). A merge waits while a promotion waits.

## Plan changes

> Epoch 1 · approved 2026-12-01 · by owner · state: closed

  (The owner: "yes, plan and do" (2026-12-01).)

  Change 1 (2026-12-01, the plan reviews: coai proceed, 4 findings; Opus, 9 findings):
  - R: the login key is a hard exclude of the choice in every key mode (a picked key too), so a session never restarts on the key
    that just stopped it. Its out comes from one probe of that key with its own token (a 429's headers give the exact reset);
    no 429 or no probe: out for 1 hour. The reset is not read from the text. A key past a 1-hour out is probed again before it is
    chosen (`nextKey` probes a stale candidate), so it comes back only with a fresh reading. 1.15.1's `LIMIT_ON_KEY` stop
    becomes this move.
  - The continue prompt only after a limit move: the marker carries `goOn: true`, and the starter passes `AGENT_MODELS_GO_ON=1`.
    An auto version restart of a key login and an F2 move send nothing (1.15.1 sent it on an auto version restart of a key login).
  - The limit restart's background check: a Bash call with `run_in_background` counts as a background-type tool.
  - S: the session's login key is held from the start (the mod knows it from `AGENT_MODELS_LOGIN_KEY`): taken, renewed by the
    tick, and taken again by the tick when the entry is missing (a failed take is retried each minute; no request is needed).
    The guard's "no request seen" step no longer gives back a held login key.
  - F2: a candidate key is used only with a reading of 5% or more; a candidate with no reading or an old one (over 10 minutes) is
    probed first, and the login key's own reading too (a reading under 10 minutes old is not probed again, from any session).
    A refused probe is told once (`probe refused`). No high key: nothing moves.
  - A start by hand on a key: `claude-run --key <label>` (also `claude --key <label>` through the alias): the starter reads the
    token from the keys file (the shared folder's `keys.json` when it can be read, else the personal one), so the mod knows the
    login key.
  - Seen on ai2-dev2 (2026-12-01, a real session): on an organization login the engine's security mod skips this mod's
    `classic.*` hooks ("agent-models: its classic.Stop hook was skipped. "cc-plugin-sec-default" runs first and sent the event on
    past it."), so 1.15.1's `classic.StopFailure` signal and the `classic.Stop` list of background work never reach the mod
    there. The transcript holds the limit stop as an entry `isApiErrorMessage: true`, `error: "rate_limit"`, `apiError:
    "usage_limit_reached"`, with `quotaLimits.resetsAt` (seconds) and `rateLimitType`. So:
    - **The signal** is also read from the transcript: when a main turn completes with a reason other than `answer`, the mod
      reads the transcript's last 64 KiB; the last assistant entry of that turn (its timestamp not before the turn's start) with
      `apiError: "usage_limit_reached"` is the limit stop. Not there yet: read again at the next 3 ticks. The StopFailure signal
      stays where the engine sends it; both go to the same `limitStop` (one at a time).
    - **The reset** of the stopped key comes from that entry (`resetsAt`); the probe of R is only for a stop with no entry.
    - **The background check without a Stop list** (no Stop list in this process): the subagents (`$.agent.list`), the child
      processes (as 1.13.3), and the mod's own record of the tools: a `CronCreate` holds for the process (no restart while a cron
      may fire), a `ScheduleWakeup` until a minute after its time, a `Workflow` or `RemoteTrigger` for the process, a Bash
      `run_in_background` or a `Monitor` until its child is gone (the child check). The limit move and F2 use this; F2 also needs
      2 minutes with no turn and an empty prompt box.
  - Declined: the copy proof (the mod's home is this repo since 1.6.0); removing the token from Claude's environment (as with
    `claude-as` since 1.11, documented in the README; an engine test of unsetting it was not conclusive).

  (The code reviews, a record: coai proceed — accepted a new exclusion set, the login key out before any wait, the marker emptied
  on every failed path, a refused probe told; declined the copy proof, a real-engine scenario (it needs the owner's login), "the
  starter is not changed" twice (bin/ is not in coai's shaped diff) and a long last line (the limit entry is a short line). Opus,
  8 findings, all fixed: the scan keeps reading while a mid-turn limit entry may still come (T3); the 5% move waits for a limit
  move and takes the guard at once; the login key is held only while no request is seen; no stuck busy state without a Stop
  list; the keys' own 429 never starts it; a 1 s window for the turn's entry; a key with an out is taken only after a fresh
  answer cleared it; `--key=label`.)

## Goal (the owner, 2026-12-01)

On ai2-dev2 every login is an organization account (`orgmeter.com`, and `fasttask.net` = the organization "Global Tech"), and
for such a login Claude loads the organization's guard: "only its own mods see engine requests" (the engine's API docs). Seen with a
probe mod (2026-12-01, also with an empty config folder): Claude answers, the probe sees no `/v1/messages`. So a key cannot be put on
requests inside a session; a key works only as the login (1.15.1's restart on a key). The owner asked for the automatic step: "when a
key-login session reaches its limit, restart it on the next key with room" — "so it does the same, just logs in again with the
right key and says continue" ("тоесть оно делает тоже самое, просто перелогинивает с нужным ключем, и говорит продолжай").

## Design

### R. A key login at its own limit moves to the next key

- **The signal** is 1.15.1's (a `classic.StopFailure` `rate_limit` whose text names a usage limit), now also in a session whose
  login is a key (`restartRun.loginKey`, set by the starter).
- **What it does:** that key (A) is probed once with its own token; a 429 marks it out until the reset in its headers, else it is
  marked out for 1 hour. The next key is chosen and taken by the usual rules with A excluded (out keys and the 3-then-6 cap hold;
  stale candidates are probed first), and the same restart on that key runs (the marker's `login` and `goOn`, the starter,
  `restored on key …`, `продолжай автономно` once). The background-work checks of 1.15.1 hold; it waits and says why.
- **No loop:** A is never the target of its own move; a key past its 1-hour out is probed before it is chosen; no key left → it
  says `no key left` with the soonest reset and does nothing.

### F2. Under 5% left, also for a key login (the owner's rule)

- When the mod cannot see the requests (the guard: `keysView.hidden`) and the login is a key, it reads that key itself: one probe
  (a 1-token request, as 1.11's) every 10 minutes (counted in the 2 s tick).
- Under 5% left and another key with a confirmed 5% or more: the same restart on that key — only with `auto` on in the login list,
  and only when the session is quiet by the auto restart's full checks (2 minutes with no turn; nothing in the background; an empty
  prompt box), so work is never cut.

### S. The key login counts as a session on its key

- After a restart on a key the session takes that key's place (`takeKey`, the lease renewed by the tick), so the shared folder's
  counts and the cap hold while the mod sees no requests. A failed take: the session still runs; the next choice counts it once a
  request is seen.

### The rest

- Linux and WSL (the starter), as 1.15.1. Version 1.15.2: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `keys: a key login moves
  to the next key at its limit or under 5% left, and goes on`.

## Tests

- **R1** a key login at its limit: the probe's 429 marks it out until its reset (no 429: 1 hour); the marker names the next key and
  `goOn`; `exit` runs; with every key out it says `no key left` and ends nothing.
- **R2** a picked login key at its limit is never chosen again; the continue prompt only with `goOn`.
- **S4** the starter passes `AGENT_MODELS_GO_ON` only with `goOn`, and `--key <label>` starts on that key's token (never printed).
- **F2** a hidden key login: under 5% with a high key, `auto` on and quiet → the restart (no continue prompt); `auto` off → nothing.
- **T1, T2** the transcript's limit entry is read and starts the move; **O1** with no Stop list a cron holds it, an MCP call does not.
- **S1** after a restart on a key the session holds that key (its entry); the tick renews it and takes it again when it is missing;
  the hidden-turn step keeps it.

## Owner checks (after the release, on ai2-dev2)

1. A session on a key login reaches that key's limit: it restarts on another key by itself and goes on.
2. With `auto` on, a key login under 5% left moves to another key when the session is quiet.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner checks
recorded; this plan moved to `research/` as IMPLEMENTED.
