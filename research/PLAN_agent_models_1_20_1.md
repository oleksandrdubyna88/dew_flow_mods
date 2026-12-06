# PLAN — agent-models mod 1.20.1: `tasks (n) ▾` opens and closes the notes list

> Status: **IMPLEMENTED, 2026-12-05.** Merged as PR #50 (`f63d97d`); released as 1.20.1 on 2026-12-05 (tag `agent-models--v1.20.1`). Installed on AI1 and AI2 (root, dev2, dev3), WSL and Windows on 2026-12-05. Deviations: K7 and K17 press twice (in Design); no Opus or coai review (a small change, reviewed by the agent); AI1 and AI2 were reached over the Windows host's SSH settings, because the vault was not connected. Owner check (2026-12-06): "всё работает" (everything works). Scope: `plugins/agent-models/` (`hooks/tasks.tsx`, `hooks/notes.ts`, `plugin.json` version
> 1.20.1, `tests/tasks.test.tsx`, `tests/tasks-kept.test.tsx`, `tests/tasks-race.test.tsx`, `tests/tasks-send.test.tsx`),
> `README.md`, `research/module_tests.md`, `todo/README.md`. Parent: the mod at `2a556af` (1.20.0).

## Plan changes

> Epoch 1 · approved 2026-12-05 · by owner · state: closed

  (The owner, 2026-12-05, after 1.20.0 was installed: "the tasks need open/close too. Now to open it you press tasks, and to close it
  the Close button. There must be an arrow, and a second press on tasks must close it.")

## Symptom

The account row's `tasks (n)` button only opens the notes list; a second press does nothing visible, and only the list's `Close`
closes it. The other drop-downs of the row (`messages ▾`, `wake ▾`, `restart ▾`, `login ▾`) show an arrow and close on a second press.

## Design

- The button's label is the count and an arrow: `tasks (n) ▾` while the list is closed, `tasks (n) ▴` while it is open; before the
  store was read, `tasks (…) ▾` / `tasks (…) ▴`. The arrow is in the label, as `wake ▾` does (1.18.0), so the account row's width
  (`accountRowCells`, fed by `taskButtonLabel`) counts it.
- A press reads the list's open flag at the press (not the drawn one, which can be a draw old): open → `closeTasks` (the same as
  `Close`: the typed draft and an edit are kept as `Close` keeps them); closed → `openTasks` (as today: the viewer closes first, the
  notes are read). A refused read of the flag opens, as every press did before (opening an open list changes nothing).
- `Close` stays in the list, unchanged.
- A press on the open list no longer reads the notes again (before 1.20.1 every press opened and read). After a refused read the list
  reads again on a close and an open (two presses) or on the next draw's load; no text of the mod names a press on `tasks` as the way
  to read again. K7 and K17 (`tests/tasks-kept.test.tsx`) press twice for it.

## Tests (RED first, against 1.20.0)

- TT1: the button reads `tasks (0) ▾` (label and drawn text) on both surfaces; after a press `tasks (0) ▴` and the list is drawn.
- TT2: a second press on the button closes the list (no `Tasks (n)` header, label `tasks (0) ▾`); a third press opens it again.
- TT3: text typed in the add field, then a press on the button to close it, then a press to open it: the text is still in the field
  (the same as `Close`).
- The existing label checks compare the count only (their helper drops the arrow); T10 and T19 check the label with the arrow.

## Definition of done

- TT1-TT3 green; the full mod suite, the tools tests (with the Windows job) and the type baseline green in CI.
- `MOD_VERSION`, `plugin.json` and the first `WHATS_NEW` entry say 1.20.1.
- README (the tasks section: the arrow and the second press) and `research/module_tests.md` updated (`research/module_marketplace.md`
  has no row for the tasks list).
- Released (the owner says so) and installed on AI1 and AI2 (root, dev2, dev3), WSL and Windows.
