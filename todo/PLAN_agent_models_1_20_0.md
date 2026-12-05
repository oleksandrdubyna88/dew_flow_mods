# PLAN — agent-models mod 1.20.0: global wake prompts — shared by every session of this OS user, `on in all sessions`

> Status: **plan only**, 2026-12-05. Scope: `plugins/agent-models/` (`hooks/wake-prompts.ts`, `hooks/wake-global.ts` (new),
> `hooks/wake-list.tsx`, `hooks/wake.tsx`, the wake types in `types/index.d.ts`, `hooks/notes.ts`, `plugin.json` version 1.20.0,
> tests), `README.md`, `research/module_marketplace.md`, `research/module_tests.md`, `todo/README.md`. Parent: the mod at 1.19.2.

## Plan changes

> Epoch 1 · approved 2026-12-05 · by owner · state: open

  (The owner, 2026-12-05, on the `wake ▾` list of 1.19.1: "add buttons for which of them are global. By default all are local (within
  the session). If I press global, they are available in all sessions on the PC. Plus on global a drop-down, and in it `enable for
  all` (then it is activated in all sessions on the PC)." And asked whether the wake prompts survive a PC restart: they do, per session
  (`$.store` on disk, `wake/prompts/<session id>`), when that session is resumed; a new session starts with the default only. Global
  prompts are the way to have a prompt in new sessions too.)

## Today (1.19.x)

A session's wake prompts are stored under `wake/prompts/<session id>`: the default's pause flag and the person's own prompts
(`{ id, text, isPaused }`, at most 20, each at most 4000 characters). A wake reads that key at the send and sends every active text,
joined by a blank line, in one message.

## Design

**What "global" means.** `$.store` belongs to one OS user, so "all sessions on the PC" is every session of this OS user on this
machine (on AI1 and AI2 each of root, dev2 and dev3 has its own global list; WSL and Windows are separate machines). A session never
reads another OS user's prompts.

**Store.**
- New key `wake/global`: `{ items: [{ id, text, isOnForAll }], nextId }`. Same rules as a session list (at most 20 items, a text of at
  most 4000 characters, not blank, positive unique ids, `nextId` above every id); a broken value reads as empty, as a session list does.
- A session list gains `global: { [id]: boolean }` — this session's own pause state of a global prompt (`true` paused, `false` active).
  Absent from the map: the prompt follows the global `isOnForAll` (active when true, paused when false). An old 1.19 value with no
  `global` reads as an empty map. Ids in the map that are no longer global are ignored (and dropped at the next write of that session).
- Every change of `wake/global` goes through the list's one change queue and reads the key fresh before it writes (as the session list
  does); two sessions that change it at the same moment: the later write wins whole (the same as two windows on one session list today).

**The list (`wake ▾`).** Rows, top to bottom: the on/off row, the default, this session's local prompts, then the global prompts
(marked `global`), then the add field.
- A local prompt's row gets a `global` button (local by default). Its press moves the prompt to `wake/global` (a new global id,
  `isOnForAll: false`) and removes it from the session list; in THIS session the prompt keeps its state (its pause flag goes into the
  session's `global` map), so pressing `global` never changes what this session's next wake sends. In every other session it appears
  paused (available, not active), until that session plays it or `on in all sessions` is pressed.
- A global prompt's row shows `global ▾`; its press opens a small drop-down under the row with:
  - `on in all sessions`: sets `isOnForAll: true` and clears this prompt from the `global` map of every session list in the store
    (`$.store.keys()` with the prefix `wake/prompts/`), so it is active in every session now and in every session started later.
  - `make local`: moves the prompt back into THIS session's list (its state here kept) and removes it from `wake/global`; other sessions
    lose it.
  - A press on `global ▾` again, or on another row's button, closes the drop-down.
- A global prompt's row also has pause/play (this session only, written to this session's `global` map), edit (the global text: all
  sessions see the new text), up/down (the order within the global prompts), delete (from `wake/global`: gone in every session).
- The global list's limit is its own 20, beside each session's 20.

**The wake.** At the send it reads the session list and `wake/global` and sends, in this order: the default (unless paused), the
active local prompts, the active global prompts (active = the session's `global` map says `false`, or the map has no entry and
`isOnForAll` is true). One message, joined by a blank line, as today. A refused read of `wake/global` sends the session's own active
texts (the global ones are skipped for this wake, never guessed).

**Kept as is.** The default prompt stays per session (it cannot be made global). The on/off row and the timer are unchanged. The sent
texts (`wake/sent/<session id>`) are unchanged.

## Tests (RED first, against 1.19.2)

- GW1: a local prompt's `global` press moves it to `wake/global` and out of the session list; this session's next wake still sends it
  (active stays active, paused stays paused).
- GW2: a second session (another session id, same store) shows the global prompt paused and its wake does not send it; a play there
  sends it from that session only.
- GW3: `on in all sessions` makes it active in both sessions (the second session's pause in its map is cleared) and in a third session
  started after; a later pause in one session pauses it there only.
- GW4: `make local` moves it back into this session's list (state kept) and removes it from `wake/global`; the other session no longer
  shows or sends it.
- GW5: edit of a global prompt changes the text in both sessions; delete removes it from both; up/down moves within the global rows.
- GW6: the wake's order: default, local active, global active; one submit; every prompt paused sends nothing.
- GW7: a broken `wake/global` reads as empty; an old session value without `global` reads as an empty map; a `global` id that no longer
  exists is ignored; a refused read of `wake/global` at a wake sends the session's own active texts.
- GW8: the drop-down opens under the row on `global ▾` and closes on a second press; the global limit of 20 refuses a 21st with the
  note.
- GW9: two spaces between each row's buttons and its text (as 1.19.2's gap); the `global` mark is drawn on a global row.

## Definition of done

- GW1-GW9 green; the full mod suite, the tools tests (with the Windows job) and the type baseline green in CI. A test that fails only
  in the full local run on a loaded machine is in the L5 follow-up, not called a flake.
- `MOD_VERSION`, `plugin.json` and the first `WHATS_NEW` entry say 1.20.0; the `plugin.json` description names global prompts.
- README (the `wake ▾` section: global, `on in all sessions`, what survives a restart), `research/module_marketplace.md`,
  `research/module_tests.md` updated.
- Released (the owner approves the `release` environment) and installed on AI1 and AI2 (root, dev2, dev3), WSL and Windows.
