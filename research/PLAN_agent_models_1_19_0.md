# PLAN — agent-models mod 1.19.0: one `messages ▾` button — "from the start" and "from the end"

> Status: **IMPLEMENTED, 2026-12-05.** Merged as PR #44 (`4e01edb`); released in the 1.19.1 promotion on 2026-12-05 (tag `agent-models--v1.19.1`, `0be0b33`). Installed on AI1 and AI2 (root, dev2, dev3), WSL and Windows on 2026-12-05. Deviations: the review fixes in Plan changes; 1.19.2 then keeps the menu items drawn while a view is open. Owner check (2026-12-06): "всё работает" (everything works). Scope: `plugins/agent-models/` (`hooks/register.tsx`, `hooks/answer.tsx`, `hooks/prompts.ts`,
> `hooks/notes.ts`, `plugin.json` version 1.19.0, tests), `README.md`, `research/module_tests.md`. Parent: the mod at `b3b3039`
> (1.16.2); it lands after 1.17.0 and 1.18.0 and takes its version number at merge time if the order changes.

## Plan changes

> Epoch 1 · approved 2026-12-05 · by owner · state: closed

  (The owner, 2026-12-05, ask 5 of five; merges allowed, questions to the consultants.)
  (coai plan round 1, 2026-12-05: the close action on `messages ▴`, MM7 and the rebase run added; the copy-proof finding
  rejected.)
  (Review fixes, 2026-12-05, coai and Opus code review: the menu flag's read never aborts the band's draw (MM8); the reason text is
  `jumps to an answer need the fullscreen view` (`isAnswerShown` is false whenever Claude Code is not in fullscreen mode); tests that the
  menu fixture made vacuous reworked (L8, L8b, L8c, a press on `messages ▴` while Loading, W12); `research/module_marketplace.md` row.)

## Owner's ask (2026-12-05)

"Merge `messages` and `last answer`. Keep only `messages`; a press opens it (from the start, from the end). From the start works as
`messages` does now; from the end as `last answer` does now (it also opens)."

## Design

- **The button.** `messages ▾` / `messages ▴` (the first cell of the account row, as `messages` is now). A press opens or closes a
  small menu under the row with two buttons: `from the start` and `from the end`. It joins the mutual closing of the other
  openers.
- **`from the start`** closes the menu and opens today's message viewer (`openViewer`), unchanged: paged, First/Prev/Next/Last,
  Close.
- **`from the end`** closes the menu and opens today's last-answer list (`toggleAnswerList` → `answerList`: the recent questions,
  pins, scroll on press), unchanged.
- **The `last answer ▾` button is removed** from the account row; `accountRowCells` drops its cell and counts the new
  `messages ▾` width.
- Where the last-answer list cannot work today (`isAnswerShown(viewport)` false, the main screen), `from the end` is drawn dim with
  the reason `jumps to an answer need the fullscreen view` and does nothing; `from the start` works everywhere, as `messages`
  does.
- Closing: while the menu, the viewer or the answer list is open, the button reads `messages ▴`, and a press on it closes
  whichever of them is open (the viewer also keeps its own Close). So the answer list keeps a close action after its own button
  is gone.

### Version and docs

- Version 1.19.0: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line; README: the `messages ▾` button replaces `messages` and
  `last answer ▾`; `research/module_tests.md`: the new tests.

## Tests (RED first, against 1.16.2)

- **MM1**: the account row has `messages ▾` and no `last answer ▾`.
- **MM2**: a press opens the menu with `from the start` and `from the end`; a second press closes it.
- **MM3**: `from the start` opens the viewer (the same state as today's `messages` press) and closes the menu.
- **MM4**: `from the end` opens the answer list (recent questions and pins) and closes the menu.
- **MM5**: on the main screen `from the end` is dim with its reason and a press does nothing.
- **MM6**: opening the menu closes the tasks, login, restart (and wake, if present) lists, and the other way round.
- **MM7**: `from the end`, then a press on `messages ▴`: the answer list closes; the same for the viewer.
- The RED run is against 1.16.2; before merge the branch is rebased on the merged 1.17.0 and 1.18.0 and the whole suite runs
  there.
- Existing viewer and answer-list tests keep passing, with their entry press changed to the menu.

## Definition of done

- The tests fail on 1.16.2 and pass; all mod tests and tools tests pass; the type baseline holds.
- An Opus code review and a coai code round; findings answered.
- PR merged after green checks. Release waits for the owner's approval of the promotion.
