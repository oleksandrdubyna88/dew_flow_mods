# PLAN — agent-models mod 1.18.0: `wake ▾` — a list of the wake prompts (add, edit, delete, pause/play; a fixed default)

> Status: **IMPLEMENTED, 2026-12-05.** Merged as PR #43 (`903c8f2`); released in the 1.19.1 promotion on 2026-12-05 (tag `agent-models--v1.19.1`, `0be0b33`). Installed on AI1 and AI2 (root, dev2, dev3), WSL and Windows on 2026-12-05. Deviations: the review fixes in Plan changes. Owner check (2026-12-06): "всё работает" (everything works). Scope: `plugins/agent-models/` (`hooks/wake.tsx`, a new `hooks/wake-prompts.ts(x)`,
> `hooks/register.tsx`, `hooks/answer.tsx` `accountRowCells`, `hooks/notes.ts`, `plugin.json` version 1.18.0, tests), `README.md`,
> `research/module_tests.md`. Parent: the mod at `b3b3039` (1.16.2); it lands after 1.17.0 (the key list) and takes its version
> number at merge time if the order changes.

## Plan changes

> Epoch 1 · approved 2026-12-05 · by owner · state: closed

  (The owner, 2026-12-05, ask 4 of five; merges allowed, questions to the consultants.)
  (coai plan round 1, 2026-12-05: the sent wake texts kept in the store, WP7b and WP7c added; the copy-proof finding rejected.)
  (Review fixes, round 1 and round 2, 2026-12-05, coai code round and Opus review: the stored list is validated as a whole at the boundary; a send checks the session and the wake again before it submits; a timed-out store write holds the change queue; a text is stored as sent only after acceptance (one in flight is known in memory); an unfinished edit survives a close; the "wake: on" message tells what the stored list sends; a claimed wake that meets the person's activity before its submit sends nothing; in-flight markers are scoped to their session and dropped when the submission is lost or the session ends; the last 50 sent texts are kept; the add field waits for the loaded list; tests R3-R13 in `tests/wake-review.test.tsx`; the docs in `research/module_marketplace.md`. Implementation details, no design change.)

## Owner's ask (2026-12-05)

"The wake button needs a dropdown with the prompts that are sent at a wake event, and a way to add them as in tasks (CRUD), plus a
pause/play button. The prompt that is sent now must be there too; it is the default (show it). It cannot be changed, but it can be
paused."

## Design

- **The button.** `wake in 59m ▾` / `wake 1h ▾` (the `▾`/`▴` pattern of `login ▾` and `restart ▾`). A press opens or closes the
  list; it no longer turns the wake on or off. It joins the mutual closing of the other openers (`closeFor…` in
  `hooks/register.tsx`), and `accountRowCells` counts its new width.
- **The list** (under the account row, like the tasks view):
  1. `[ ● wake: on ]` / `[ wake: off ]`: the on/off toggle that the button press was before (same state, same store mark
     `wake/off/<sid>`), and the time to the next wake.
  2. The default row: `[ ⏸ ] default · <WAKE_TEXT>` (play `▶` when paused). No edit, no delete, no move.
  3. One row per user prompt: `[ ⏸/▶ ] <text>` with `edit`, `↑`, `↓`, `delete` (the tasks row pattern: inline `Input` for edit).
  4. An add `Input` and an `add` button; `Close`.
- **Storage.** Per session, like tasks: store key `wake/prompts/<sid>` = `{items: [{id, text, isPaused}], nextId, isDefaultPaused}`.
  One edit queue (the tasks `changeNotes` pattern); limits 20 prompts and 4000 characters each. A missing or broken value is the
  default: the default prompt active, no user prompts.
- **What a wake sends.** All active prompts in list order (the default first), joined with a blank line, in ONE `$.prompt.submit`
  (one turn, as today). The consultants (2026-12-05, codex) agree: one message keeps the one-turn wake; separate messages queue
  turns, and a rotation hides an active prompt for hours. When every prompt is paused, the wake sends nothing and the list says
  `all prompts paused: a wake sends nothing`; the timer still runs.
- The old transcript texts (`WAKE_TEXTS`) still count as wake prompts for the activity check. Each joined text that a wake sends
  is also kept in the store (`wake/sent/<sid>`, the last 50 texts since round 2 of the review), so after a restart of the mod or an edit of the list the
  activity check still knows that transcript prompt was a wake, not the user.

### Version and docs

- Version 1.18.0: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line; README: `wake ▾`; `research/module_tests.md`: the new tests.

## Tests (RED first, against 1.16.2)

- **WP1**: the button press opens the list (label `▴`) and does not change the wake's on/off; the `wake: on` row turns it off and
  writes `wake/off/<sid>`.
- **WP2**: a wake with only the default sends `WAKE_TEXT` once (today's behaviour).
- **WP3**: add two prompts, pause one: a wake sends `WAKE_TEXT\n\n<active one>` in one submit.
- **WP4**: the default paused, one user prompt active: only that prompt is sent.
- **WP5**: all paused: nothing is sent; the note is shown; the timer moves on.
- **WP6**: edit, move and delete a user prompt; the default row has no edit/delete; limits refuse a 21st prompt and a too-long
  text.
- **WP7**: a broken stored value reads as the default.
- **WP7b**: change the list (add, edit, move, pause), drop the band's copy and read it again from the store: the same list, and
  the next wake sends the same joined text.
- **WP7c**: a wake sent, then the mod restarted and the list edited: the activity check still treats that transcript prompt as
  the wake (it does not restart the hour as user activity).
- **WP8**: opening `wake ▾` closes tasks, messages, login, restart lists and the other way round.

## Definition of done

- The tests fail on 1.16.2 and pass; all mod tests and tools tests pass; the type baseline holds.
- An Opus code review and a coai code round; findings answered.
- PR merged after green checks. Release waits for the owner's approval of the promotion.
