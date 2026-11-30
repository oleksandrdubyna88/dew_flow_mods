# PLAN — agent-models mod 1.11.1: say so when the organization's guard hides model requests from the mod

> Status: **DRAFT 2026-11-30, for review.** Scope: `plugins/agent-models/hooks/keys.tsx`, `hooks/register.tsx`, version 1.11.1,
> the mod's tests, `research/claude_long_tokens.md`, `todo/README.md`. Parent: the mod at `15c2c31` (1.11.0,
> `todo/PLAN_agent_models_1_11_0.md`).

## Goal (the owner, 2026-11-30)

After the 1.11.0 release, the owner picked the key `200usd` in a session that is logged in to the organization's Claude Team
account. The account row kept the organization's email. The owner agreed ("ok") to this fix: the mod must not show a key as in
use when it cannot switch.

## What was measured (2026-11-30, the owner's real session, an observe-only dev mod, deleted after)

- **Under the organization's login,** a mod's `http.fetch` hook sees **no** engine request: over two requests the dev mod logged
  only its own load. The engine's types say: "Where the organization's guard loads, only its own mods see engine requests."
- **Under the personal login,** the same probe earlier in this session saw the engine's `/v1/messages`.
- **The mod's own requests** (the 1-token probes) still go out under the organization's login: every key got a reading.
- **The shared store** after the pick: `keys/mode/<id>` `{ pick: '200usd', auto: false }` and a session entry on `200usd`. So
  the session was counted on a key it never used. The `200usd` reading was not rewritten by any answer.

## Design

### A. Finding out (`hooks/keys.tsx`)

- **A module flag `sawEngine`** is set by the `http.fetch` wiring in `register.tsx` for any request whose
  `next.origin.plugin` is `engine`, before anything else.
- **At `turn.complete`** of the main loop with `reason: 'answer'` (the model answered, so the engine sent at least one model
  request), `noteTurn($)` checks the flag:
  - **flag set:** nothing changes;
  - **flag not set:** the requests are hidden. The module sets `isHidden = true`, writes `hidden: true` into the list state
    (`KeysView.hidden`), and deletes this session's entry `keys/session/<id>`, so it is not counted on a key it does not use.
    The mode in `keys/mode/<id>` is kept: under a personal login after a resume, the same choice works again.
- **The flag lives as long as the process.** A hot reload starts it over, and the next answered turn decides again.

### B. What the owner sees

- **The list:** a dim line at the top, `the organization's guard hides model requests from this mod: keys cannot be used in
  this session (log in with a personal account to use them)`. The key rows and `auto` are dim, with that reason. `normal
  login` works as before.
- **A press on a key row or on `auto`** while hidden does nothing; the line says why.
- **The account row** shows the base login and its limits, as in a normal session: `keyAccountText` and `keyReadingLine` give
  nothing while `hidden`.

### C. Version

`plugin.json` 1.11.1.

## Tests

- **G1** A main-loop `turn.complete` with `answer` and no engine request seen: `hidden` is written, the session entry is
  deleted, the mode is kept.
- **G2** The same with an engine request seen before: nothing changes.
- **G3** A subagent's turn, or a turn that ended with `error` or `aborted`, decides nothing.
- **G4** The list while hidden: the line, the dim key rows and `auto` with the reason; a press on a key row writes no mode.
- **G5** The account row while hidden shows the base login, even with a key mode stored.

## Owner checks (after the release)

1. In the session on the organization's login: after one answer, `login ▾` shows the guard line, and the key rows are dim.
2. In a session on a personal login: the keys work as in 1.11.0.

## Definition of done

The tests GREEN in CI; the review resolved; the PR merged on green checks; the promotion approved by the owner; the owner
checks recorded; this plan moved to `research/` as IMPLEMENTED.
