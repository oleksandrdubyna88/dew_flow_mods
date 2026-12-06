# PLAN — agent-models mod 1.20.0: global wake prompts — shared by every session of this OS user, `on in all sessions`

> Status: **IMPLEMENTED, 2026-12-05.** Merged as PR #48 (`5564482`); released as 1.20.0 on 2026-12-05 together with 1.19.2 (tag `agent-models--v1.20.0`, `2a556af`). Installed on AI1 and AI2 (root, dev2, dev3), WSL and Windows on 2026-12-05. Deviations: the review fixes in Plan changes; the concurrent-move race stays the stated limit of the read-back. Owner check (2026-12-06): "всё работает" (everything works). Scope: `plugins/agent-models/` (`hooks/wake-prompts.ts`, `hooks/wake-global.ts` (new),
> `hooks/wake-list.tsx`, `hooks/wake.tsx`, the wake types in `types/index.d.ts`, `hooks/notes.ts`, `plugin.json` version 1.20.0,
> tests), `README.md`, `research/module_marketplace.md`, `research/module_tests.md`, `todo/README.md`. Parent: the mod at `243da2a` (1.19.2).

## Plan changes

> Epoch 1 · approved 2026-12-05 · by owner · state: closed

  (The owner, 2026-12-05, on the `wake ▾` list of 1.19.1: "add buttons for which of them are global. By default all are local (within
  the session). If I press global, they are available in all sessions on the PC. Plus on global a drop-down, and in it `enable for
  all` (then it is activated in all sessions on the PC)." And asked whether the wake prompts survive a PC restart: they do, per session
  (`$.store` on disk, `wake/prompts/<session id>`), when that session is resumed; a new session starts with the default only. Global
  prompts are the way to have a prompt in new sessions too.)
  (coai plan round 1, 2026-12-05, codex only: `on in all sessions` is a version mark on the global prompt, so no other session's key
  is rewritten; a move between the two keys writes in a safe order and a wake sends a text once; every write to `wake/global` is read
  back and redone once when another session's write took it away; `make local` with a full local list is refused before any write.
  The copy-proof finding rejected: C1 checks the tag `agent-models--v1.6.0` above 1.6.0.)
  (code review round 1, 2026-12-05, Opus + coai: `make local` keeps this session's state of the prompt in its first write, so a failed second
  write cannot turn a paused prompt on; `onRev`, a revision counter, replaces the time `onForAllAt` (no clock in the rule: a pause in the same ms
  or with the clock moved back no longer wins wrongly); a refused re-read of `wake/global` at the open keeps the rows and says so; an open list
  re-reads `wake/global` on the 2 s tick, at most once every 2 s; a diagram of the storage in `research/module_marketplace.md`; the read-back's
  limit is stated: it narrows a lost write, it cannot rule it out.)
- re-reviewed 2026-12-05 (the whole plan read again after the review round: Design, Tests and Done agree with the code)
  (code review round 2, 2026-12-05, coai: a retry of `global` after a half-done move reuses the global prompt with the same text (no second copy); a
  refused read of `wake/global` at a wake shows a message; the edit draft of a global prompt that another session deleted goes to the add field; the
  concurrent-move race rejected again as the stated limit of the read-back.)

## Today (1.19.x)

A session's wake prompts are stored under `wake/prompts/<session id>`: the default's pause flag and the person's own prompts
(`{ id, text, isPaused }`, at most 20, each at most 4000 characters). A wake reads that key at the send and sends every active text,
joined by a blank line, in one message.

## Design

**What "global" means.** `$.store` belongs to one OS user, so "all sessions on the PC" is every session of this OS user on this
machine (on AI1 and AI2 each of root, dev2 and dev3 has its own global list; WSL and Windows are separate machines). A session never
reads another OS user's prompts.

**Store.**
- New key `wake/global`: `{ items: [{ id, text, onRev }], nextId }`; `onRev` is a revision counter: 0 until `on in all sessions` is pressed, then
  it goes up by one at each press (no clock). Same rules as a session list (at most 20 items, a text of at
  most 4000 characters, not blank, positive unique ids, `nextId` above every id); a broken value reads as empty, as a session list does.
- A session list gains `global: { [id]: { isPaused, rev } }` — this session's own pause state of a global prompt and the prompt's `onRev`
  when it was set. The state counts only while `rev >= onRev`; otherwise (no entry, or one older than the last `on in all sessions`) the
  prompt is active when `onRev > 0` and paused when it is 0. So `on in all sessions` takes effect in every session by one write of
  `wake/global`, and a later pause in one session (its `rev` is the new `onRev`) pauses it there only. No clock is read by this rule. An
  old 1.19 value with no `global` reads as an empty map; ids that are no longer global are ignored, and an entry is dropped at a write that
  has read `wake/global` (`global`, `make local`, pause/play).
- Every change of `wake/global` goes through the list's one change queue and reads the key fresh just before it writes. `$.store` has
  no compare-and-set, so after the write the key is read back: when the change is not in it (another session wrote between the read and
  the write), the change is applied to the new value and written once more; still lost after that, the list says `Not saved: another
  session changed the global prompts; try again`. **Limit:** `$.store` has no compare-and-set, so the read-back narrows a lost write and
  cannot rule it out: when two sessions write `wake/global` within the same instant (B reads, A writes and reads back, B's write lands),
  A's change can be lost and A has already seen its read-back succeed. The loss is one global prompt change, never a session's own prompts.
- Moving a prompt between the keys never loses it: `global` writes `wake/global` first (the prompt added), then the session list (the
  prompt removed, its state put in the map); `make local` writes the session list first (the prompt added), then `wake/global` (removed).
  A failure between the two leaves the prompt in both places, never in none; a wake sends each distinct text once (the first
  occurrence in the order below), and the list shows both rows until one is deleted. `make local` keeps this session's state of the prompt
  in its first write (the entry goes later, once the prompt is gone from `wake/global`), so a failed second write never turns a paused prompt on.
- `make local` with 20 local prompts is refused before any write (`The list holds at most 20 prompts; delete one first.`); `global` with
  20 global prompts likewise (`The global list holds at most 20 prompts; delete one first.`).

**The list (`wake ▾`).** Rows, top to bottom: the on/off row, the default, this session's local prompts, then the global prompts
(marked `global`), then the add field.
- A local prompt's row gets a `global` button (local by default). Its press moves the prompt to `wake/global` (a new global id,
  `onRev: 0`) and removes it from the session list; in THIS session the prompt keeps its state (its pause flag goes into the
  session's `global` map), so pressing `global` never changes what this session's next wake sends. In every other session it appears
  paused (available, not active), until that session plays it or `on in all sessions` is pressed.
- A global prompt's row shows `global ▾`; its press opens a small drop-down under the row with:
  - `on in all sessions`: raises the prompt's `onRev` by one (one write of `wake/global`), so it is active in every session now
    (each session's older pause no longer counts) and in every session started later.
  - `make local`: moves the prompt back into THIS session's list (its state here kept) and removes it from `wake/global`; other sessions
    lose it.
  - A press on `global ▾` again, or on another row's button, closes the drop-down.
- A global prompt's row also has pause/play (this session only, written to this session's `global` map), edit (the global text: all
  sessions see the new text), up/down (the order within the global prompts), delete (from `wake/global`: gone in every session).
- The global list's limit is its own 20, beside each session's 20.

**The wake.** At the send it reads the session list and `wake/global` and sends, in this order: the default (unless paused), the
active local prompts, the active global prompts (active = the session's `global` map's state counts and says active, or it does not count and
`onRev > 0`). One message, joined by a blank line, as today. A refused read of `wake/global` sends the session's own active
texts (the global ones are skipped for this wake, never guessed).

**The open list.** The list reads `wake/global` again when it opens (a refused read keeps the old rows and says `Global prompts could not be
read again: <reason>; the global rows may be old`) and, while it is open, on the mod's 2 s tick at most once every 2 s, so another session's
change (`on in all sessions`, an edit, an added prompt) shows without reopening.

A `global` press on a prompt whose exact text is already a global prompt reuses that prompt (no second copy): it is also the retry after a half-done move.
A wake whose read of `wake/global` is refused says so in a message.

**Kept as is.** The default prompt stays per session (it cannot be made global). The on/off row and the timer are unchanged. The sent
texts (`wake/sent/<session id>`) are unchanged.

## Tests (RED first, against 1.19.2)

- GW1: a local prompt's `global` press moves it to `wake/global` and out of the session list; this session's next wake still sends it
  (active stays active, paused stays paused).
- GW2: a second session (another session id, same store) shows the global prompt paused and its wake does not send it; a play there
  sends it from that session only.
- GW3: `on in all sessions` makes it active in both sessions (the second session's older pause no longer counts; its key is not
  written) and in a third session started after; a later pause in one session pauses it there only.
- GW4: `make local` moves it back into this session's list (state kept) and removes it from `wake/global`; the other session no longer
  shows or sends it.
- GW5: edit of a global prompt changes the text in both sessions; delete removes it from both; up/down moves within the global rows.
- GW6: the wake's order: default, local active, global active; one submit; every prompt paused sends nothing.
- GW7: a broken `wake/global` reads as empty; an old session value without `global` reads as an empty map; a `global` id that no longer
  exists is ignored; a refused read of `wake/global` at a wake sends the session's own active texts.
- GW8: the drop-down opens under the row on `global ▾` and closes on a second press; the global limit of 20 refuses a 21st with the
  note.
- GW9: two spaces between each row's buttons and its text (as 1.19.2's gap); the `global` mark is drawn on a global row.
- GW10: a move whose second write fails leaves the prompt in both keys; the next wake sends its text once; `make local` with 20 local
  prompts is refused and the global prompt stays.
- GW11: a write of `wake/global` that another session's write overtook (the read-back lacks the change) is redone once on the new value;
  both sessions' added prompts are then in the key.

- GW10b: `on in all sessions`, paused in this session, `make local` with the `wake/global` write denied: the state is kept, the row still shows
  it paused and the next wake does not send the text.
- GW12: no clock in the rule: a pause and then `on in all sessions` in the same ms is active; `on in all sessions` and then a pause with the
  clock moved back is paused.
- GW13: a refused re-read of `wake/global` at the open keeps the rows and sets the dim note.
- GW14: an open list shows another session's `on in all sessions` and added prompt after a tick, without reopening, with one read of the key per tick.
- GW15: a retry of `global` after a half-done move (the session write denied once): one global item with that text, no local copy, the state kept.
- GW16: a wake whose read of `wake/global` is refused sends the session's own texts and shows `wake: the global prompts could not be read; this wake
  sent this session's own prompts only`.
- GW17: the edit draft of a global prompt another session deleted goes to the add field, with the note `This global prompt was deleted in another
  session; your text is in the add field.`

## Definition of done

- GW1-GW17 green; the full mod suite, the tools tests (with the Windows job) and the type baseline green in CI. A test that fails only
  in the full local run on a loaded machine is in the L5 follow-up, not called a flake.
- `MOD_VERSION`, `plugin.json` and the first `WHATS_NEW` entry say 1.20.0; the `plugin.json` description names global prompts.
- README (the `wake ▾` section: global, `on in all sessions`, what survives a restart), `research/module_marketplace.md`,
  `research/module_tests.md` updated.
- Released (the owner approves the `release` environment) and installed on AI1 and AI2 (root, dev2, dev3), WSL and Windows.
