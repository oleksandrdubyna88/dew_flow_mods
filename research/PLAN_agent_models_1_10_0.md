# PLAN — agent-models mod 1.10.0: the tasks notes are kept on disk, per session, until the owner removes them

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.10.0 on 2026-11-29 (PR #11, `8b0fe4d`, tag `agent-models--v1.10.0`). Deviations: no change after approval was recorded; what the reviews changed is in the review records of this plan, where present. Owner checks: not reported back one by one. (Before: APPROVED 2026-11-29 (epoch 1, by reviewers: the Opus plan review and the Opus re-review; coai skipped by the
> owner, "skip coai", because its data drive V: was not mounted); build next.) Scope: `plugins/agent-models/` (where the tasks list keeps its notes, version
> 1.10.0, the mod's tests), `todo/README.md`, `research/module_tests.md`. The release goes the normal way of this repository
> (the promotion with the owner's approval click). Parent: the mod at `8483e44` (1.9.0; plan `research/PLAN_agent_models_1_9_0.md`).

## Plan changes

> Epoch 1 · approved 2026-11-29 · by reviewers · state: closed

  (Accepted in the plan round — the Opus review: the store is the only source (each change reads it before its set), the key
  fixed per change and taken at the press for apply and to prompt, `key: null` vs absent for the move, the id compared at
  every tick, notes-only atom writes, `nextId` kept on an empty list, `tasks (…)` before a load, the typed text kept on a
  refusal, the other sessions counted on a full store, `$.session.id()`; the Opus re-review: presses carry the drawn key,
  `clearTasks` first and the queue wait beside the other clears, late writes guarded, a refused read clears another
  session's copy, the account row's label. Not reviewed: coai (skipped by the owner).)
- 1.1 · 2026-11-29 · agent · approach — the build and its Opus code review (all six findings accepted): a store or session id call that does not answer in 5 s is a refusal (`CALL_MS`), and a session end drops a hung load; the ended session id is not loaded again for 5 tries, because the engine moves to the new id only after the end step; Apply and To prompt take the note only from the copy of their own key; an add clears the draft only while it still holds the added text; a save the store took is never reported as not saved; K14 and K15 check what their titles say; added K19 (a hung store call) and K20 (a draw right after a session end); then the Opus re-check of those fixes (all four accepted): an add clears the draft unless a Close kept one after its press, a late dropped load never clears the newer one, a store call past its bound says a change may still land later, K19 releases only the bounds in flight, added K21 (a session end drops a hung load) and K22 (the draft at Close, a refused then shortened add). The build read unclear points one way: `tasks-store.ts` holds only the pure parts (the key, the stored value, the count of other lists), the store calls stay in `tasks.tsx` because only the file that writes an atom may read it (`tasks.tsx` 471 lines); a press while the list is not loaded does nothing and keeps the add text; a refused read that changes nothing on screen writes nothing (the 2 s tick would redraw each time); added K0 (the pure parts) and K18 (the session start loads); H7 counts two session id reads; the type baseline's one finding in `tests/answer-list.test.tsx` has new text (the `Tasks` type grew), same count

## Goal (the owner's words, 2026-11-29, translated from Russian)

"Look. Before the weekend I created 2 tasks. Now I turned it on, and it shows 0. They must survive a PC restart." Then: "They
must go away only if I deleted them myself." Asked which sessions show one list, the owner chose **per session**, and
confirmed: after a resume of the session (also after a PC restart), the notes are there ("да. то что нужно").

So:

1. A note stays until the owner removes it: the `delete` press, or `apply` / `to prompt` (the owner's own presses, which
   take the note out of the list today). Nothing else removes a note: not a PC restart, not a new process, not a resume,
   not a hot reload, not a session end.
2. One list per session. A resumed session (same session id) shows its list. A new session (a new `claude`, `/clear`) starts
   with an empty list; the old session's list stays on disk and comes back when that session is resumed.

## What the code and the engine do today (read 2026-11-29 at `8483e44`, Claude Code 2.1.332)

- `hooks/tasks.tsx` keeps the whole list in one `$.state` atom (`agent-models` / `tasks`, type `Tasks`). The engine's doc on
  `$.state`: "Named values held by the host for the session … survives a hot reload of the plugin's code … Persist through
  `$.store`." It is memory only: a new process starts it empty. The owner's 2 notes were in no file under `~/.claude`
  (searched 2026-11-29 for the list's field names): they are lost, and this plan cannot bring them back.
- `$.store` (the engine's doc): "This plugin's own key-value store, kept between sessions and hot reloads; values are JSON
  data", one JSON file of the plugin's own under `~/.claude/plugins/store/`.
- **Measured in the engine code (2.1.332):**
  - A `$.store.set` / `delete` takes a lock file (`<file>.lock`) first.
  - Under the lock it reads the file again from disk, changes only its one key (`{...file, [key]: value}`), and writes the
    whole file.
  - So two processes that write DIFFERENT keys never undo each other.
  - The whole file is limited (the engine refuses a `set` that would make it larger than its limit; the doc says 4 MiB of
    JSON text); a key is at most 256 characters.
  - A file that does not parse makes every call reject ("store file … is malformed"); the engine does not replace it.
- **The session id.** `$.session.id()` returns "the session's id (the transcript file's name)". A resume writes to the same
  file with the same id: this session `fca0c5b7` continued its file after the PC restart of 2026-11-28/29.
- **Events.**
  - `session.end` (`SessionEndInput`): "`clear` is how a hook sees a `/clear`: the conversation ends, the process goes on
    under a new session id, and no `session.start` fires for it". `sessionId` is "the ending session's id
    (`$.session.id()` until now)". The id switches after the end step, so a hook that runs before `next(e)` still sees the
    old id.
  - A resume in a new process may draw before any `session.start`; the band then starts its own 2 s timer.
  - The 2 s tick (`REFRESH_MS`) runs in both cases.
  - The end chain has one short time bound, which `next.budget` reads.

## Design

The store is the only source of the notes. The `$.state` atom is the screen's copy, and it is written only from what the
store holds.

### A. Where a note lives

- **The store key** `tasks/<$.session.id()>`.
- **The value** `StoredTasks = { items: Task[], nextId: number }`, the same `Task` as today.
  - `nextId` is kept also when the list is empty. The key is never deleted, so a note's id is never reused in the session
    (about 30 bytes per session).
- **The `$.state` atom stays.** It holds what the band draws:
  - `isOpen`, `draft`, `editing`, `note`, `isSending`, `sendingId`, as today;
  - a copy of `items` / `nextId`;
  - a new field `key?: string | null`.
- **What `key` means:**
  - a string: the store key the copy was loaded from;
  - `null`: not loaded in 1.10.0 (a new atom, or one cleared at a session end);
  - absent: an atom stored by 1.9.0 (used only by the move, B).
- **A draw reads only the atom**, as today. A draw never writes state.
- **While `key` is not a string, the button says `tasks (…)`**, not `tasks (0)`. The view says `Loading the notes…`, or the
  read refusal (B).

### B. Loading (`loadTasks`)

- **What it does:**
  1. It reads `$.session.id()`.
  2. When the atom's `key` is already `tasks/<id>`, it does nothing.
  3. Else it reads `$.store.get(key)`.
  4. It writes the atom with `update`: `items` / `nextId` from the store (none stored: `[]` / 1), `key` set, `editing`
     and `note` cleared. The other fields are kept.
- **The move from 1.9.0.** It runs only when all three are true:
  - the atom has NO `key` field (absent, not `null`), so it is a true 1.9.0 atom;
  - the atom holds notes;
  - the store has no value for the key.

  The atom's notes and `nextId` are written to the store under the key first, then the atom gets the key. So the notes of
  a running 1.9.0 session survive the update to 1.10.0. A cleared atom (`key: null`) never moves anything.
- **A refused read** (the store rejects, for example a malformed file):
  - Nothing is written to the store.
  - The atom's `key` stays as it was, and the next tick tries again.
  - The view shows `Notes could not be read: <reason>`.
  - Every change is refused with the same line until a read works. An unread list is never treated as empty.
  - When the atom holds ANOTHER session's key (or the id itself is refused), the read refusal also clears the copy's notes
    and sets `key: null`, so another session's notes are never shown as this one's.
- **When it runs:**
  - at `session.start`;
  - at each 2 s tick: one `$.session.id()` call, compared with the atom's `key`. The store is read only when they differ.
    This also catches a session switch that happened after a load;
  - first in every action of the list (add, save, apply, to prompt, edit, move, delete, open). An action waits for the load.
    If the load fails, the action is refused with the line above.
- **A press acts only on the list it was drawn from.** Every row button, the add field and the edit field carry the `key` of
  the drawn copy. When the loaded key differs (an in-process `/resume` before the redraw), the press does nothing: ids are
  counted per session, so the same id in another session is another note.
- **One load at a time** (a module promise). A second caller waits for the same promise.

### C. Writing (the change queue)

- **One queue for every change of the notes** (a module promise chain).
- **Each queued change has a fixed key**, taken when the change is asked for (see apply below).
- **Each queued change:**
  1. reads `$.store.get(key)`, so it starts from what is on disk, not from the atom;
  2. computes the new `{ items, nextId }` with the same pure functions as today;
  3. writes them with `$.store.set(key, …)`;
  4. when that set resolves, writes the atom with
     `update(t => t.key === key ? { ...t, items, nextId, note } : t)`.
     - Only the notes fields change. `isOpen`, `draft` and `editing`, which other presses write meanwhile, are kept.
     - An atom that now belongs to another session (after a session end) is not touched.
- **A refused get or set** (over the store limit, a lock that failed, a malformed file):
  - The atom keeps its old `items`.
  - The view shows `Not saved: <reason>`.
  - For an add, the text that was typed is written to `draft`, so the add field still holds it. This is also true when the
    load before the add is refused. (`addTask` clears its in-memory `typed` before it waits, so the text must go to `draft`.)

  So the list on the screen is never ahead of the list on disk.
- **When the store is full**, the refusal line also counts the other sessions' lists: `Not saved: <reason> (N other
  sessions keep notes)`, from `$.store.keys()`.
- **Changes that touch no note** (`isOpen`, `draft`, `editing`, `note`) write only the atom, as today. They do not wait for
  the queue.
- **`applyTask` and `toPrompt`:**
  - The key is taken at the PRESS, before the submit or the fill.
  - The removal of the sent note is queued after the submit or the fill, with that key and the note's `id` and `text`.
    A `/clear` or `/resume` during a long submit never removes a note of the new session.
  - When the removal is refused, the note stays in the list. The view shows `Sent, but not removed from the list: <reason>`.
  - A note is never lost because a write was refused.
- **Two writers of one key are narrowed, not closed.**
  - The two cases: an old copy's change still running after a hot reload, or one session open in two processes.
  - Each change reads the store right before its set, so the gap is the time between one get and one set.
  - The engine's lock covers only one call, not a get and a set together.

### D. Session end and switch

- **`session.end`, before `next(e)`:**
  1. `clearTasks` writes the atom as `NO_TASKS` with `key: null` at once. The store is not touched. This is safe while
     changes are still queued: each has its own key, and its atom write is guarded by that key.
  2. The queue is waited for beside the other clears (one `Promise.all`), bounded by `next.budget.remainingMs` minus a margin
     for the end step, so a change pressed just before an exit reaches the disk and the other clears are never starved.
- **Every write of a late change is guarded** by `t.key === key` (or, before a key is known, by the session-end count): its
  refusal line and the text it gives back to the add field never reach the next session's view.
- **After that**, the next tick loads the list of the session that is current then:
  - the same session after an exit and a resume;
  - a new, empty one after `/clear`;
  - the resumed one after an in-process `/resume`.
- **The old list stays in the store under its own key.**

### E. Size

- **Nothing is removed by the mod.** The store keeps each session's list until the owner deletes the notes.
- **At the store limit, an add is refused** (C). The owner deletes or applies notes.
- **A follow-up row** in `todo/README.md`: "the tasks store has no view of other sessions' lists". The owner may want one
  later to clean old sessions. Not in this plan.

### F. Version and text

- `plugin.json`:
  - version 1.10.0;
  - the description says `the session's tasks list, kept on disk until you remove a note`.
- `types/index.d.ts`:
  - the `Tasks` doc says what is kept where;
  - the new field `key?: string | null`;
  - the stored value as a type `StoredTasks`.

## Files

| File | Change |
|---|---|
| `plugins/agent-models/hooks/tasks.tsx` | `loadTasks`, the change queue, the refusal lines, the `tasks (…)` label, `clearTasks` at session end |
| `plugins/agent-models/hooks/tasks-store.ts` (new, if `tasks.tsx` grows over 400 lines) | the store read and write, and the session key |
| `plugins/agent-models/hooks/register.tsx` | `loadTasks` at `session.start`, in the tick and (one try) on a draw; `clearTasks` and the queue wait in `session.end`; the account row measured with the same `tasks (…)` label |
| `plugins/agent-models/types/index.d.ts` | `Tasks.key`, `StoredTasks`, the doc |
| `plugins/agent-models/.claude-plugin/plugin.json` | 1.10.0, the description |
| `plugins/agent-models/tests/tasks-kept.test.tsx` (new), `tests/tasks-fixtures.tsx` | tests K1–K17 and their store and session hooks |
| `research/module_tests.md` | the new cases |
| `todo/README.md` | this plan's row; the follow-up row (E) |

## Build order

1. Tests K1–K17 written first, RED against 1.9.0.
2. The code. The new tests and the whole mod suite GREEN. The existing tasks tests get a store and a session id in their
   fixtures.
3. The CI set: `plugin validate .`, `validate --json` + `tools/type-baseline.mjs`, `npm test`, `copy-proof`, `mods-gate`,
   `plan-lifecycle`.

## Tests

**How:**
- The store is answered by the test's own `store.get` / `store.set` / `store.keys` hooks over a variable, which records
  every set. Hooks can also hold a call or refuse it.
- `session.id` is answered by a hook over a variable, so a test can switch the session.
- A 1.9.0 atom is seeded with a `state.get` override until it is written (as `pins-fixtures.tsx` does).
- "A new process" is a fresh test with the store seeded. A remount inside one test keeps `$.state` and the module
  variables, so it does not prove a new process.
- A hot reload (module variables reset while an old copy is still running) cannot be modelled by the kit. C says the race
  is narrowed, not closed.

**Cases:**
- **K1** A fresh test with `tasks/S1` seeded with 2 notes: the first tick shows `tasks (2)`. Before it: `tasks (…)`.
- **K2** An add writes `tasks/S1` with the note. Delete, apply (submit resolves) and to prompt (fill resolves) remove it from
  the store. Edit, up and down change it there.
- **K3** Session id S2: `tasks (0)`. The `tasks/S1` value is unchanged.
- **K4** `session.end`, then the id switches to S2 (a `/clear`): the next tick shows an empty list. The id back to S1: the
  S1 notes come back.
- **K5** The move: a 1.9.0 atom (no `key` field) with 2 notes and an empty store. After the load, `tasks/S1` holds the 2
  notes, and the view shows them.
- **K6** A cleared atom (`key: null`) with notes left in it by a late write, and an empty store for S2: nothing is moved,
  and S2 is empty.
- **K7** A refused `store.get`: the view shows `Notes could not be read: …`, and an add is refused. The store is not written,
  and the add field keeps the text. When the read works at a later tick, the list shows.
- **K8** A refused `store.set` on add: the note is not in the list. The add field keeps the text, and the view shows
  `Not saved: …`.
- **K9** A refused set when an applied note is removed: the note stays, and the view shows
  `Sent, but not removed from the list: …`.
- **K10** Two adds pressed fast: both are in the store, in order, with ids n and n+1.
- **K11** A held set, then `session.end` and an id switch: the set goes to `tasks/S1`. The atom (now S2's) is not changed,
  and S2's store value never gets the note.
- **K12** An apply whose submit is held, then a switch to S2, where a note with the same id and text exists: the removal
  goes to `tasks/S1`. The S2 note stays.
- **K13** The last note deleted: `tasks/S1` is `{ items: [], nextId: n }`. The next add gets id n.
- **K14** Close pressed while an add's set is held: the view stays closed after the set resolves. An open edit row stays
  open.
- **K16** An in-process `/resume` from S1 to S3 (S3 has a note with id 2), and delete pressed on the drawn S1 row 2 before
  the redraw: nothing is deleted in S3 or S1.
- **K17** A load refused while the atom still holds S1's notes and the id is now S2: the copy is cleared (`tasks (…)`), and the
  refusal line shows.
- **K15** An action pressed before the first load: it waits for the load and applies to the loaded list. The store's notes
  are not replaced. Another session's key is never read or written.

## Owner checks (after the release reaches this machine)

1. Add 2 notes in a session. Exit. Resume the session (`claude --resume`): the 2 notes are there.
2. Restart the PC, then resume the same session: the 2 notes are there.
3. Start a new session in the same folder: `tasks (0)`. Resume the first session: its notes are there.
4. Delete a note: it does not come back after a resume.

## Definition of done

- The tests GREEN in CI.
- The reviews resolved.
- The PR merged on green checks.
- The promotion approved by the owner.
- The owner checks recorded.
- This plan moved to `research/` as IMPLEMENTED.
