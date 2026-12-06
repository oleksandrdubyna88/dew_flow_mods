# PLAN — agent-models mod 1.19.2: the `messages ▾` items stay visible; a gap after a wake prompt's pause button

> Status: **IMPLEMENTED, 2026-12-05.** Merged as PR #47 (`243da2a`); released in the 1.20.0 promotion on 2026-12-05 (tag `agent-models--v1.20.0`, `2a556af`). Installed on AI1 and AI2 (root, dev2, dev3), WSL and Windows on 2026-12-05. Deviations: the review fixes in Plan changes. Owner check (2026-12-06): "всё работает" (everything works). Scope: `plugins/agent-models/` (`hooks/messages-menu.tsx`, `hooks/register.tsx`,
> `hooks/wake-list.tsx`, `hooks/notes.ts`, `plugin.json` version 1.19.2, `tests/messages-menu.test.tsx`, `tests/wake-prompts.test.tsx`),
> `README.md`, `research/module_marketplace.md`, `research/module_tests.md`, `todo/README.md`. Parent: the mod at `0be0b33` (1.19.1).

## Plan changes

> Epoch 1 · approved 2026-12-05 · by owner · state: closed

  (The owner, 2026-12-05, after 1.19.1 was installed: "[ from the start ] [ from the end ] works here, but when I go in, it
  disappears. I must be able to go from from-start to from-end and back. Do not hide them when I choose; they must be visible, only
  marked somehow (underlined or else) so I see what is chosen." And on the wake list: "[ ⏸ ]123 — put a couple of spaces here, so the
  added prompt is not written right against the bracket.")
  (coai plan round 1, 2026-12-05, codex only: MM9's surfaces stated (fullscreen on both); the copy-proof finding rejected (C1 checks
  the 1.6.0 tag above 1.6.0); the L5/A7/A11b finding rejected here: they fail the same way on the 1.19.1 code, so this change does
  not cause them, and they are a tracked defect in the L5 follow-up, not excused.)
  (Opus code review and coai code round 1, 2026-12-05: the viewer's row count now includes the items row (MM10; V1, T14b, L-C15, A9,
  W12 moved by its rows); WP-GAP reads the prompt's id from the store; a refused list-flag read on `from the end` does nothing instead
  of reading as closed.)
  (coai code round 2, 2026-12-05, codex only: `from the end` reads the list flag before it closes the menu, so a refused read changes
  nothing at all, held by MM11; the L5/A7/A11b finding rejected again, no new argument.)
- re-reviewed 2026-12-05 (the whole plan read again after the second change: Symptom, Design, Tests and Done agree with the code)

## Symptom

1. A press on `from the start` or `from the end` closes the menu; the viewer or the list then has no way to the other view but
   `messages ▴` (close) and `messages ▾` (open the menu) again.
2. In the `wake ▾` list the prompt text is drawn right after the pause button: `[ ⏸ ]123`.

## Design

- The items row (`itemsRow`, `register.tsx`) is drawn while the menu, the viewer or the answer list is open (the list counts only where
  its item works, the fullscreen view). Before, the menu's row was drawn only while the menu flag was set and the viewer closed.
- The item whose view is open is marked: its label (and drawn text) begins with `● ` and the text is bold. `●` is the mark the mod
  already uses for the chosen key and for `● auto: on`; a text style such as underline is not used, because it is not known that the
  engine's `Text` draws it on both surfaces.
- A press on the other item switches: `from the end` closes the viewer (its opener closes the other views) and opens the list;
  `from the start` closes the list and opens the viewer. A press on `from the end` while its list is open keeps it open (the list's
  open is a toggle; without the check the marked item would close its own view). A press on `from the start` while the viewer is open
  reads the messages again from the first one, as its name says.
- `messages ▴` still closes the menu, the viewer and the list, and with them the items.
- The viewer counts the rows above its page to say `(scroll for more)`: the items row is now one of them (`itemsRowCells`, the drawn
  width, wrapped at the band's columns, passed to `viewerFixedRows`). `from the end` reads the list's flag first: a refused read
  changes nothing, not even the menu (the list's open is a toggle); the next press tries again.
- Wake list: two spaces (`GAP`) between the pause button and the text, on the default row and on every user row.

## Tests (RED first, against 1.19.1)

- MM3, MM4 (changed): after `from the start` / `from the end` both items are drawn and the open one is labelled `● from the start` /
  `● from the end`, the other unmarked.
- MM9 (new): viewer → `from the end` (the viewer closes, the list opens, marked) → `from the end` again (the list stays) →
  `from the start` (the list closes, the viewer opens, marked) → `messages ▴` (the view and the items close). On both surfaces
  (terminal and desktop), each in the fullscreen view, where the list works; on the main screen `from the end` stays dim with its
  reason and does nothing (MM5, unchanged), so there the items row only ever marks `from the start`.
- WP-GAP (new): in the drawn tree the node after `wake-pause-default` and after `wake-pause-1` is a `Text` of two spaces.
- MM10: the items row's width (38 cells in the fullscreen view; the reason added on the main screen); the viewer-height tests V1,
  T14b, L-C15, A9 and W12 count that row. MM11: a refused read of the list flag on `from the end` leaves the menu open and opens no
  list; the next press opens it.
- RED: with the 1.19.1 hooks, MM3, MM4, MM9 (both surfaces) and WP-GAP fail.

## Definition of done

- The new and changed tests green; the full mod suite, the tools tests (with the Windows job) and the type baseline green in CI.
  Tests that fail only in the full local run on a loaded machine (L5, A7, A11b on unchanged code) are in the L5 follow-up of
  `todo/README.md`, not called flakes.
- `MOD_VERSION`, `plugin.json` and the first `WHATS_NEW` entry say 1.19.2; README and research docs updated.
- Released (the owner approves the `release` environment) and installed on AI1, AI2, WSL and Windows.
