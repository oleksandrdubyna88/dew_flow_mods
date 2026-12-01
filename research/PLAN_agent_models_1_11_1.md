# PLAN — agent-models mod 1.11.1: say so when the organization's guard hides model requests from the mod

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.11.1 on 2026-11-30 (PR #13, `78a22dd`, tag `agent-models--v1.11.1`). Deviations: no change after approval was recorded; what the reviews changed is in the review records of this plan, where present. Owner checks: not reported back one by one. (Before: APPROVED 2026-11-30 (epoch 1, by reviewers: the Opus plan review; coai not reviewed: unavailable); build next.) Scope: `plugins/agent-models/hooks/keys.tsx`, `hooks/register.tsx`, version 1.11.1,
> the mod's tests, `research/claude_long_tokens.md`, `todo/README.md`. Parent: the mod at `15c2c31` (1.11.0,
> `research/PLAN_agent_models_1_11_0.md`).

## Plan changes

> Epoch 1 · approved 2026-11-30 · by reviewers · state: closed

  (Accepted from the Opus review: the check tied to one turn by `turnId`, `hidden` cleared when an engine request is seen,
  the presses reading the state only, `usage` required, `noteTurn` not blocking the turn. Added in the same round at the
  owner's request: the key rows in the colors of the limits line (C). Not reviewed: coai, unavailable.)
- 1.1 · 2026-11-30 · agent · approach — the Opus code review (all five accepted): the key line and list count their resets down (the 2 s tick writes the minute and the draw watches it while they show); the viewer counts the key line as drawn; a turn record is cleared only by its own completion, and the turn starts before its first request; an out row keeps its red text, a row's label says the drawn text, and a hidden session marks no row. Tests G3c, G7, G8; K10 and K12 updated to the drawn text. Then, in the same entry: the coai consultants (cons + consask): only a model request counts as seen (not every engine request); the owner: `normal login` and `auto` set apart by separators and in their own colors (green, purple), test G9. The consultants also found the guard's rule in the CLI: it seats itself on a machine with managed settings or for a Team or Enterprise organization unless the managed setting `prependPlugins` is set, and a seat holds until the session ends (research/claude_long_tokens.md)

## Goal (the owner, 2026-11-30)

After the 1.11.0 release, the owner picked the key `200usd` in a session that is logged in to the organization's Claude Team
account. The account row kept the organization's email. The owner agreed ("ok") to this fix: the mod must not show a key as in
use when it cannot switch. Then: "the key rows must be colored like the main line, `5h 84% left · resets in 2h 10m · week 86%
left · resets in 2h 0m`".

## What was measured (2026-11-30, the owner's real session, an observe-only dev mod, deleted after)

- **Under the organization's login,** a mod's `http.fetch` hook sees **no** engine request: over two requests the dev mod logged
  only its own load. The engine's types say: "Where the organization's guard loads, only its own mods see engine requests."
- **Under the personal login,** the same probe earlier in this session saw the engine's `/v1/messages`.
- **The mod's own requests** (the 1-token probes) still go out under the organization's login: every key got a reading.
- **The shared store** after the pick: `keys/mode/<id>` `{ pick: '200usd', auto: false }` and a session entry on `200usd`. So
  the session was counted on a key it never used. The `200usd` reading was not rewritten by any answer.

## Design

### A. Finding out, one turn at a time (`hooks/keys.tsx`)

- **At the main loop's `turn.start`,** the module keeps that turn's `turnId` and a flag `sawEngine = false` for it.
- **The `http.fetch` wiring** in `register.tsx` sets `sawEngine = true` for any request whose `next.origin.plugin` is
  `engine`, before anything else. When the state says `hidden`, it also writes `hidden: false` at once: the requests are
  seen again (a login change, the guard turned off).
- **At the main loop's `turn.complete`** with the SAME `turnId`, `reason: 'answer'` and a `usage` (a real model request was
  counted; a `turn.step` hook or an outer `http.fetch` hook that answered alone gives none), `noteTurn($)` decides, after
  `next(e)` and without blocking the turn:
  - **seen:** nothing changes (or `hidden` goes back to false);
  - **not seen:** the requests are hidden. It writes `hidden: true` into the list state (`KeysView.hidden`) and deletes this
    session's entry `keys/session/<id>`, so it is not counted on a key it does not use. The mode in `keys/mode/<id>` is kept:
    under a personal login, the same choice works again.
- **A turn whose start this module did not hear** (a hot reload in the middle) decides nothing. The presses read `hidden` from
  the state only, never from a module variable, so a reload cannot make the two disagree.

### B. What the owner sees

- **The list:** a dim line at the top, `the organization's guard hides model requests from this mod: keys cannot be used in
  this session (log in with a personal account to use them)`. The key rows and `auto` are dim, with that reason. `normal
  login` works as before.
- **A press on a key row or on `auto`** while hidden does nothing; the line says why.
- **The account row** shows the base login and its limits, as in a normal session: `keyAccountText` and `keyReadingLine` give
  nothing while `hidden`.

### C. The key rows in the colors of the limits line (the owner, 2026-11-30)

The owner: the key rows must be colored like the main limits line, `5h 84% left · resets in 2h 10m · week 86% left · resets in
2h 0m`.
- **A row's reading** is drawn with the limits line's own parts (`hooks/limits.tsx`): `5h 85% left · resets in 2h 10m · week
  86% left · resets Dec 1`. The numbers are colored by what is left (over 60 green, 10–60 orange, under 10 red), and the
  reset times by the minutes left, as in the main line. Labels, `left`, `resets in` and `·` stay plain.
- **The row state** holds the numbers (`left` and `resetsAt` per window, the out's `until` and reason), not a ready text, so the
  draw can count the times down.
- **The draw needs the clock:** the band reads it while the `login ▾` list is open, as it does for the open limits line.
- **An out row** says `out until Dec 1 21:00` (red), or `out: the key was refused` (red). A row with no reading says
  `no reading` (dim). A key row has no model window (the answer's headers carry none).
- **The key line** under the account row of a key session uses the same parts.

### D. Version

`plugin.json` 1.11.1.

## Tests

- **G1** A main-loop `turn.complete` with `answer` and no engine request seen: `hidden` is written, the session entry is
  deleted, the mode is kept.
- **G2** The same with an engine request seen before: nothing changes.
- **G3** A subagent's turn, a turn that ended with `error` or `aborted`, a turn with no `usage`, and a turn whose start the
  module did not hear decide nothing.
- **G3b** `hidden` is set, then an engine request is seen: `hidden` goes back to false and the presses work again.
- **G6** The colored rows: the parts and colors of a row with both windows, an out row, a row with no reading; the times count
  down with the clock.
- **G4** The list while hidden: the line, the dim key rows and `auto` with the reason; a press on a key row writes no mode.
- **G5** The account row while hidden shows the base login, even with a key mode stored.

## Owner checks (after the release)

1. In the session on the organization's login: after one answer, `login ▾` shows the guard line, and the key rows are dim.
2. In a session on a personal login: the keys work as in 1.11.0.

## Definition of done

The tests GREEN in CI; the review resolved; the PR merged on green checks; the promotion approved by the owner; the owner
checks recorded; this plan moved to `research/` as IMPLEMENTED.
