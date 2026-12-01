# PLAN — agent-models mod 1.15.1: under 5% left switch; at Claude's own limit, restart the session with a key as the login

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.15.1 on 2026-12-01 (PR #22, `0c20316`, tag `agent-models--v1.15.1`). Deviations: 2 changes after approval, each recorded with its cause under `Plan changes` below (with the review records). Owner checks: not reported back one by one. (Before: APPROVED 2026-12-01 (epoch 2, by the owner: "yes, do it that way"); build next, then the code reviews.) Scope: `plugins/agent-models/` (`hooks/keys-rules.ts`, `hooks/keys.tsx`, `hooks/restart.tsx`, `hooks/register.tsx`, `bin/claude-run.sh`, `hooks/notes.ts`,
> version 1.15.1, the mod's tests), `README.md`, `research/module_tests.md`, `todo/README.md`. Parent: the mod at `d4f32cb` (1.15.0).
> The owner said "yes, do 1.15.1" (2026-12-01). A merge waits while a promotion waits (1.15.0's).

## Plan changes

> Epoch 1 · approved 2026-12-01 · by reviewers · state: closed

  (The coai plan round (proceed, 3 findings): accepted that a key held at its wall must not leave the session stuck — answered
  by the owner's rule below; declined the copy proof (the mod's home is this repo since 1.6.0) and a live run through the real
  engine before the release (it needs the owner's real login; the owner checks it right after).

  Change 1 (2026-12-01, the owner: "let's change it: if less than 5% is left, switch; do not wait until it is fully used"): in
  `auto`, a key under 5% left (the larger used window) is left for a key with 5% or more that is not out; the choice and the
  cap of 3 leave the low keys out while any other key can be used; when every key is low, the old order. Test K33.

  Change 2 (2026-12-01, the code reviews: the coai code round and the Opus code review; a second change, so a full re-review
  follows before the merge): the engine asks usage only with a profile scope, which long-lived keys may lack — a keyed usage
  check answered 401 or 403 goes again untouched (the engine never learns a refusal from a key) and that key's checks stay
  untouched for an hour, so the worst case is the behaviour before 1.15.1; the low keys are left out only while a key with more
  left can be taken (high keys full: a low key with room, never no key); a low move lands only on a key the probe shows not low,
  else the session stays; a reading that cannot be read never counts as "more left"; one send per usage call; tests K30b, K34,
  K35. Declined: a faster scan (3-6 keys). Not proven before the release: whether the owner's keys may read usage — the owner
  checks it with one call (the status only).

  The full re-review of Change 2 (the coai code round 2, proceed; the Opus re-review: no blocker): a low move needs the other
  key's reading confirmed (read, with a window, 5% or more); a failed read or no reading keeps the session on its key (K36); the
  low move looks only at keys not known to be low, so it never takes a low key and gives it back; a clock failure never stops
  the untouched retry after a keyed 401/403; the README says the relief needs the key's profile scope. Noted, not changed: a
  keyed 429 goes to the engine as the key's own answer (handing back the normal login's wall is the bug fixed here).)

### Re-review for epoch 2

Narrowed: yes — the owner's check: all 6 keys answer 403 to /api/oauth/usage, so the keyed usage call cannot help

| Work | Where | Verdict | Action |
|---|---|---|---|
| the keyed usage call (`keysUsageFetch`, `isUsageRequest`), 2846807 + a6d0516 | pushed, unmerged (PR #22) | cut | removed in epoch 2 |
| the 5% rule (`tierOf`, the low move, `isConfirmedHigh`), 2846807 + a6d0516 + a07f60f | pushed, unmerged (PR #22) | fits | kept |

> Epoch 2 · approved 2026-12-01 · by owner · state: closed

  (The owner's check of epoch 1's premise (2026-12-01): all 6 keys answer `403` to `/api/oauth/usage` — a long-lived key has no
  profile scope, so keying the engine's usage check cannot help these keys, and the engine itself runs that check only for a
  login with that scope. The owner then asked: "can the mod do way 1 itself — restart with a key as the login, then resume and
  give the command 'продолжай автономно', like the restart now?" and decided: "yes, do it that way". Epoch 2: the keyed usage
  call is removed; the 5% rule (Change 1 of epoch 1, with its review fixes) stays; new: the limit restart (design L).)

  (The coai code round of epoch 2 (proceed): an unknown background list is busy for a limit restart too, except in a process
  that never sent a model request; a failed limit restart is told and tried again each minute; one limit restart at a time; the
  5% move takes only keys with a confirmed reading; a prompt the limit dropped is kept per session and sent after the restart in
  place of the continue text; a refused continue prompt is told; the two signals have tests (L4, L5). Declined: the Russian
  continue text (the owner's own choice, like the wake text), the fixture cast, and "the starter is not changed" (it is: bin/ is
  not in the shaped diff).)

  (The Opus code review of epoch 2 (no blocker): the signal is now a StopFailure `rate_limit` whose text names a usage limit
  while the last model answer the engine got through the mod was not the keys' own 429 — a stop in the middle of a turn counts,
  and the engine's other rate_limit stops do not; the prompt-drop signal is removed (no sign the engine drops prompts at the
  wall; it could fire on any drop with "limit" in it) and with it the kept dropped prompt; a background-type tool (crons,
  wake-ups, workflows, monitors, agents, MCP) since the last list holds the limit restart until the next Stop; a waiting stop is
  tried right after the turn ends and every minute whatever the version check, and given up after 5 hours; the no-side-effect
  checks come before a key is taken; an auto restart of a key login keeps the key login; the starter never puts a key login over
  a `claude-as` start; the README says the token is in the child's environment.)

## Goal (the owner's case, 2026-12-01)

A session on key 4 (5h 76% left) on the shared folder: every prompt is refused by the engine itself with "You've hit your 5-hour
limit · resets 11:40am (UTC)" and "/usage-credits to request more usage from your admin". 11:40 matches no key. The owner's
normal login is an organization account with a usage limit. The engine stops the prompt before any model request, so the mod
never sees a 429 and cannot move to a key with room.

## Cause (seen in the engine)

The mod keys only `POST https://api.anthropic.com/v1/messages`. The engine also asks the logged-in account's usage
(`https://api.anthropic.com/api/oauth/usage`, with query variants such as `?at_wall=1` and `?skip_spend=1`, seen in the 2.1.330
binary). That call goes out on the normal login, so the engine's own limit state is the organization account's, not the key's,
and it stops prompts while that account is at its wall — also after a restart, since the engine asks again.

## Design

### F. Under 5% left (the owner, epoch 1 Change 1, kept)

In `auto`, before a model request, a held key with less than 5% left (100 − the larger used window) moves to a key whose reading
is confirmed with 5% or more (read, with a window), not out, taken under the usual rules; the low keys are left out while a key
with more left can be taken (high keys full: a low key with room, never no key). A failed read or no reading keeps the session
on its key. A picked key (auto off) never moves. The list's note: `<key> has N% left (under 5%) → <key>`.

### L. Claude's own limit: restart the same session with a key as the login (the owner)

- **The stop:** Claude Code stops a prompt with its own "5-hour limit" while the login (an organization account) is at its wall,
  before any model request — the mod never sees a request. Seen as `classic.StopFailure` with `error: rate_limit` in a main turn
  in which no model request reached the mod; or a prompt the engine dropped with a limit reason (`prompt.submit` `drop`).
- **When it acts:** the session is on keys (a pick or `auto`), started by the starter (`claude-run`), its login is not a key yet
  (`AGENT_MODELS_LOGIN_KEY` absent), and a key can be used (the session's key, else one chosen and taken by the usual rules). No
  background work may run: the auto restart's checks (no background task or cron in the engine's last list, no agent alive, no
  command shell child, no typed text), but not its 2-minute quiet wait (the session cannot work anyway). Busy: it waits, says why
  once, and tries again at each minute check while the stop lasts.
- **What it does:** a message `restart: Claude's own limit stops the normal login — restarting on key <label>, then it goes on`;
  the restart marker gets `login: <label>` and `keysFile: <path of keys.json in the folder in use>` (never a token); `exit`.
- **The starter** (`claude-run.sh`): a marker with `login` → it reads that label's token from `keysFile` with `jq` (the token goes
  only into the child's environment as `CLAUDE_CODE_OAUTH_TOKEN`, never onto a command line or into output) and passes
  `AGENT_MODELS_LOGIN_KEY=<label>`; a label of letters, digits, `.`, `_`, `-` only; a missing token → it says so and resumes
  plainly. A later restart without `login` starts on the normal login again (the `restart ▾` list's `restart now`).
- **After the resume:** the mod (the starter check, as for `restored`) sees `AGENT_MODELS_LOGIN_KEY`, removes it from its
  environment, says `restart: session … restored on key <label>`, and sends `продолжай автономно` once. The engine skips its
  usage check for a key login (no profile scope), so this stop cannot come back; the mod still moves model requests between
  keys (F, a key at its limit).
- **No loop:** a session whose login is a key never does this again; it says once that Claude's own limit stops it.
- Windows: not in this version (the PowerShell starter has no key login yet); the message says so.
- Removed from epoch 1: the keyed usage call (`keysUsageFetch`, `isUsageRequest`) and its tests.
- Version 1.15.1: `plugin.json`, `MOD_VERSION`, the `WHATS_NEW` line `keys: under 5% left auto switches; at Claude's own limit the
  session restarts on a key and goes on`.

## Tests

- **K33, K35, K36** the 5% rule (kept).
- **L1** a StopFailure `rate_limit` with no model request seen in the turn, on keys with the starter and nothing running: the marker
  holds `login` and `keysFile` (no token) and `exit` runs; with a background command it waits and says why; a normal session, a
  key login (`AGENT_MODELS_LOGIN_KEY`), no starter, a StopFailure after a keyed request: nothing.
- **L2** the engine's limit drop of a prompt does the same.
- **L3** after the resume with `AGENT_MODELS_LOGIN_KEY`: the variable leaves, `restored on key` is told, `продолжай автономно` is sent
  once; X17 allows `classic.StopFailure`.
- **S3** (tools) the starter: a marker with `login` → the child gets `CLAUDE_CODE_OAUTH_TOKEN` and `AGENT_MODELS_LOGIN_KEY`, the token
  in no argument and no output; a bad label or no token → a plain resume with a message; the next restart without `login` → no key
  login.

## Owner checks (after the release)

1. With the normal login at its 5-hour wall and a session on keys started by `claude-run`: the stop restarts the session on a key,
   it says `restored on key …` and goes on by itself.
2. A key under 5% left is left for another key at the next request.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner check
recorded; this plan moved to `research/` as IMPLEMENTED.
