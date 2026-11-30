# PLAN — agent-models mod 1.12.0: the wake every hour, on by default, a new wake text

> Status: **DRAFT 2026-11-30, for review.** Scope: `plugins/agent-models/hooks/wake.tsx`, `hooks/questions.ts`,
> `hooks/register.tsx`, version 1.12.0, the mod's tests, `research/module_tests.md`. Parent: the mod at `f819821` (1.11.2).

## Goal (the owner's words, 2026-11-30, translated from Russian)

"Let's make the wake work every hour, and at the mod's start it turns on by itself; to turn it off, you press it. And let's change
the prompt: check that everything started is done as it should be, and go on autonomously with everything you can. I allow PRs,
merges and deploys."

## Design

### A. Every hour

- `WAKE_MS` = 1 hour. The off label is `wake 1h`; the on toast says `every 1 h, the first at +1h`.

### B. On by default; a press turns it off

- **At the 2 s tick**, when the wake is off and this session has not been turned off by a press, the tick arms it:
  `nextAt = now + 1 h`. This also covers a resume that draws before any `session.start`, a hot reload, and a `/clear` (the
  session end turns the wake off; the new session arms it again).
- **"Turned off by a press"** is kept in the shared store, `wake/off/<session id>` = true; a press that turns it on deletes it. So
  a resume of a session that the owner turned off stays off.
- **Only an interactive session** arms itself: `session.start` with `isInteractive: false` (a `-p` run) marks the module as
  not interactive, and the tick does not arm there. A session that never saw `session.start` (a resume) draws a band, so it is
  interactive.
- **A refused store read** arms nothing (the default never overrides a choice it cannot read).

### C. The new wake text

- `WAKE_TEXT` = `проверь, что все начатое делается как нужно и продолжай автономно все что можешь`.
- **The `last answer` list** never shows a wake text as a question (1.8.1). The list compares the SHOWN text (first line, cut to
  60 characters). The new text is longer, so the filter compares with the shown form of each wake text, and keeps the old text
  `продолжай автономно` too (older transcripts hold it).

### D. Version

`plugin.json` 1.12.0; the description says every hour and on by default.

## Tests

- **E1** A tick with the wake off, no off mark, an interactive session: the wake is armed at now + 1 h, and the label counts down
  from `wake in 1h 0m`.
- **E2** A press on: off. The off mark is written; later ticks do not arm it again; a new session id (a `/clear`) arms again.
- **E3** A press off then on: the mark is deleted, the wake is armed at now + 1 h.
- **E4** A `-p` session (`isInteractive: false`) is never armed; a refused store read arms nothing.
- **E5** The due time sends the new text; the `last answer` list shows neither the new nor the old wake text as a question, also
  as typed by the person.
- The 1.7.0 wake tests W1–W14 run with the 1-hour period and the new label.

## Owner checks (after the release)

1. A new session shows `wake in 59m` (green) at once.
2. A press turns it off (`wake 1h`, cyan); after a resume it stays off.
3. After an hour of idle time, the session gets the new text and goes on.

## Definition of done

The tests GREEN in CI; the review resolved; the PR merged on green checks; the promotion approved by the owner; the owner checks
recorded; this plan moved to `research/` as IMPLEMENTED.
