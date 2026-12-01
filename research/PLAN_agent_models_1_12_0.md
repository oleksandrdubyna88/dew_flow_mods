# PLAN — agent-models mod 1.12.0: the wake every hour, on by default, a new wake text

> Status: **IMPLEMENTED, 2026-12-01.** Merged as 1.12.0 (PR #15, `c256f94`). Its own tag was lost: a merge to main happened while its promotion waited (2026-11-30), so the gate tagged a later tip; its code first shipped in the 1.13.0 release (`agent-models--v1.13.0`). Deviations: no change after approval was recorded; what the reviews changed is in the review records of this plan, where present. Owner checks: not reported back one by one. (Before: APPROVED 2026-11-30 (epoch 1, by reviewers: the Opus plan review; coai not reviewed); build next.) Scope: `plugins/agent-models/hooks/wake.tsx`, `hooks/questions.ts`,
> `hooks/register.tsx`, version 1.12.0, the mod's tests, `research/module_tests.md`. Parent: the mod at `f819821` (1.11.2).

## Plan changes

> Epoch 1 · approved 2026-11-30 · by reviewers · state: closed

  (Accepted from the Opus review: the hour counts from the last activity (a person's prompt, a main-loop turn end), so a session
  in use is not woken; the off state is written first and kept in `$.state` too, the store mark read once per session id, and
  it follows a `/clear`; the wake filter compares the full first line. Rejected, with the reason: stopping the wake after 3
  wakes with no prompt of the person — the owner asked for the wake on by default for long autonomous work, a cap would end
  that; the owner turns it off per session with a press.)
- 1.1 · 2026-11-30 · owner · scope — the owner, during the build: `auto: on` by default when the keys file holds more than one key (a choice the person made always wins; a /clear carries a saved choice). The build read unclear points one way: the off tick asks the clock only when it is about to arm; the 1.7.0 wake tests start from a session the person turned off; the keys test world gives each world its own file time (the mod caches the keys file by it); the known baseline finding's text changed again (the state grew), same count. The Opus code review (all five accepted): a /clear carries a saved normal login too; the default auto never refuses (with no free key it falls back to the normal login, only a saved choice refuses) and is not used in a `-p` run; a running main-loop turn is not quiet (no wake is claimed until it ends); an in-process resume of another session does not carry the wake's off choice; the activity clock is checked. Tests N6, N7, K11b, E8

## Goal (the owner's words, 2026-11-30, translated from Russian)

"Let's make the wake work every hour, and at the mod's start it turns on by itself; to turn it off, you press it. And let's change
the prompt: check that everything started is done as it should be, and go on autonomously with everything you can. I allow PRs,
merges and deploys."

## Design

### A. Every hour

- `WAKE_MS` = 1 hour. The off label is `wake 1h`; the on toast says `every 1 h, the first at +1h`.
- **The hour counts from the last activity:** a prompt of the person (origin a person) and every main-loop `turn.complete` move an
  armed `nextAt` to now + 1 h. So the wake comes only after an hour with no prompt and no finished turn; a session in use is
  never woken.

### B. On by default; a press turns it off

- **At the 2 s tick**, when the wake is off and this session has not been turned off by a press, the tick arms it:
  `nextAt = now + 1 h`. This also covers a resume that draws before any `session.start`, a hot reload, and a `/clear` (the
  session end turns the wake off; the new session arms it again, unless the person turned it off: see below).
- **"Turned off by a press"** is written FIRST, before the wake goes off: an atom `wakeOff` (this process, survives a hot reload)
  and the shared store `wake/off/<session id>` = true (a resume in a new process). A press that turns it on clears both. A failed
  mark write keeps the wake on and toasts why. The tick reads the store mark once per session id (cached), never every 2 s.
- **A `/clear`** keeps `wakeOff` (the session end turns the wake off but not the choice), and the next tick under the new id
  writes the mark for it, so a session turned off stays off. A refused session id read arms nothing.
- **Only an interactive session** arms itself: `session.start` with `isInteractive: false` (a `-p` run) marks the module as
  not interactive, and the tick does not arm there. A session that never saw `session.start` (a resume) draws a band, so it is
  interactive.
- **A refused store read** arms nothing (the default never overrides a choice it cannot read).

### C. The new wake text

- `WAKE_TEXT` = `проверь, что все начатое делается как нужно и продолжай автономно все что можешь`.
- **The `last answer` list** never shows a wake text as a question (1.8.1). The filter now compares the FULL first line (spaces
  collapsed, not cut to 60 characters), so a question that only starts like the long new text is still listed. Both the new text
  and the old `продолжай автономно` (older transcripts hold it) are wake texts.

### D. Version

`plugin.json` 1.12.0; the description says every hour and on by default.

## Tests

- **E1** A tick with the wake off, no off mark, an interactive session: the wake is armed at now + 1 h, and the label counts down
  from `wake in 1h 0m`.
- **E2** A press on: off. The off mark is written; later ticks do not arm it again; a new session id (a `/clear`) stays off.
- **E3** A press off then on: the mark is deleted, the wake is armed at now + 1 h.
- **E4** A `-p` session (`isInteractive: false`) is never armed; a refused store read arms nothing.
- **E6** A prompt of the person, or a turn end, moves an armed `nextAt` to now + 1 h; an hour with neither sends the wake.
- **E7** The press off writes the mark before the wake goes off; a refused mark write keeps the wake on; a `/clear` stays off.
- **E5** The due time sends the new text; the `last answer` list shows neither the new nor the old wake text as a question, also
  as typed by the person; a question whose first line only starts like the new text is listed.
- The 1.7.0 wake tests W1–W14 run with the 1-hour period and the new label.

## Owner checks (after the release)

1. A new session shows `wake in 59m` (green) at once.
2. A press turns it off (`wake 1h`, cyan); after a resume it stays off.
3. After an hour of idle time, the session gets the new text and goes on.

## Definition of done

The tests GREEN in CI; the review resolved; the PR merged on green checks; the promotion approved by the owner; the owner checks
recorded; this plan moved to `research/` as IMPLEMENTED.
