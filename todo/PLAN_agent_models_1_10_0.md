# PLAN — agent-models mod 1.10.0: the tasks notes are kept on disk, per session, until the owner removes them

> Status: **DRAFT 2026-11-29, for review.** Scope: `plugins/agent-models/` (where the tasks list keeps its notes, version
> 1.10.0, the mod's tests), `todo/README.md`, `research/module_tests.md`. The release goes the normal way of this repository
> (the promotion with the owner's approval click). Parent: the mod at `8483e44` (1.9.0; plan `todo/PLAN_agent_models_1_9_0.md`).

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
- **The session id.** `$.session.info().transcriptPath` is `<projects>/<project>/<session id>.jsonl`. A resume writes to
  the same file with the same id: this session `fca0c5b7` continued its file after the PC restart of 2026-11-28/29.
- **Events.**
  - A `/clear` and an in-process `/resume` raise `session.end` but no `session.start` (`hooks/register.tsx` comments,
    1.6.0–1.9.0).
  - A resume in a new process may draw before any `session.start`; the band then starts its own 2 s timer.
  - The 2 s tick (`REFRESH_MS`) runs in both cases.

## Design

### A. Where a note lives

- **The store key** `tasks/<session id>`, the session id being the transcript file's name without `.jsonl`.
- **The value** `{ items: Task[], nextId: number }`, the same `Task` as today. `nextId` is kept, so a note's id is never
  reused in the session.
- **The `$.state` atom stays.** It still holds what the band draws: `isOpen`, `draft`, `editing`, `note`, `isSending`,
  `sendingId`, and a copy of `items` / `nextId`.
- **New field `key?: string`.** It is the store key that the copy was loaded from. `undefined` means not loaded.
- **A draw reads only the atom**, as today. A draw never writes state.
- **No transcript file** (`transcriptPath` empty): the list works in memory as in 1.9.0, and the view shows one dim line:
  `Notes are not kept on disk in this session.`

### B. Loading (`loadTasks`)

- **What it does.** It reads the session id. When the atom's `key` is already that key, it does nothing. Else it reads
  `$.store.get(key)`. Then it writes the atom: `items` / `nextId` from the store, `key` set, and `editing` and `note`
  cleared.
- **The move from 1.9.0.** The store has no value for the key, and the atom holds notes while its `key` is `undefined`
  (a session that ran 1.9.0, now hot-reloaded to 1.10.0). The atom's notes are written to the store under the key first,
  then the key is set. The notes the owner has now are not dropped.
- **A refused read** (the store rejects, for example a malformed file):
  - Nothing is written. The key stays unset, and the next tick tries again.
  - The view shows `Notes could not be read: <reason>`.
  - Adds and changes are refused with the same line until a read works. An unread list is never treated as empty, so it
    can never be written over.
- **When it runs:**
  - at `session.start`;
  - at each 2 s tick, but only while `key` is unset (one `info()` call; no store read once loaded);
  - first in every action of the list (add, save, apply, to prompt, edit, move, delete, open). An action waits for the load.
    If the load fails, the action is refused with the line above.
- **One load at a time** (a module flag). A second caller waits for the same promise.

### C. Writing (`changeTasks`, `applyTask`, `toPrompt`)

- **One queue for every change of the list** (a module promise chain).
- **Each change in the queue:**
  1. reads the atom;
  2. computes the new `items` / `nextId` with the same pure functions as today;
  3. writes them with `$.store.set(atom.key, { items, nextId })`;
  4. only when that set resolves, writes the atom.
- **A refused set** (over the store limit, a lock that failed, a malformed file):
  - The atom keeps its old `items`.
  - The refused text stays in the add field, as for a refusal today.
  - The view shows `Not saved: <reason>`.

  So the list on the screen is never ahead of the list on disk.
- **Changes that touch no note** (`isOpen`, `draft`, `editing`, `note`) write only the atom, as today. They do not wait for
  the queue.
- **`applyTask` and `toPrompt` keep their flow.** Only the final removal of the sent note goes through the queue.
  - When that removal's set is refused, the note stays in the list. The view shows
    `Sent, but not removed from the list: <reason>`.
  - A note is never lost because a set was refused.
- **The key of a change is the atom's `key` when the change starts.** A `session.end` during the change (B) does not move
  the write to the new session's key.

### D. Session end and switch

- **`session.end`.** `clearTasks` sets the atom to `NO_TASKS` (with `key` unset). The store is not touched. The next tick
  then loads the list of the session that is current now:
  - the same session after an exit and a resume;
  - a new empty one after `/clear`;
  - the resumed one after `/resume`.
- **The old list stays in the store under its own key.**

### E. Size

- **Nothing is removed by the mod.** The store holds every session's list until the owner deletes the notes. A session with
  no notes left removes its key (`$.store.delete`), so an empty list costs nothing.
- **At the store limit, an add is refused** with `Not saved: <reason>` (C). The owner deletes notes or applies them.
- **A follow-up row** in `todo/README.md`: "the tasks store has no view of other sessions' lists". The owner may want one
  later to clean old sessions. Not in this plan.

### F. Version and text

- `plugin.json`:
  - version 1.10.0;
  - the description says `the session's tasks list, kept on disk until you remove a note`.
- `types/index.d.ts`:
  - the `Tasks` doc says what is kept where;
  - the new field `key?: string`;
  - the stored value as a type `StoredTasks`.

## Files

| File | Change |
|---|---|
| `plugins/agent-models/hooks/tasks.tsx` | the store key, `loadTasks`, the change queue, the refusal lines, `clearTasks` at session end |
| `plugins/agent-models/hooks/tasks-store.ts` (new, if `tasks.tsx` grows over 400 lines) | the store read/write and the session key |
| `plugins/agent-models/hooks/register.tsx` | `loadTasks` at `session.start` and in the tick; `clearTasks` in `session.end` |
| `plugins/agent-models/types/index.d.ts` | `Tasks.key`, `StoredTasks`, the doc |
| `plugins/agent-models/.claude-plugin/plugin.json` | 1.10.0, the description |
| `plugins/agent-models/tests/tasks-kept.test.tsx` (new) | tests K1–K14 |
| `research/module_tests.md` | the new cases |
| `todo/README.md` | this plan's row; the follow-up row (E) |

## Build order

1. Tests K1–K14 written first, RED against 1.9.0.
2. The code. The new tests and the whole mod suite GREEN (the existing tasks tests seed the store mock where they add
   notes).
3. The CI set: `plugin validate .`, `validate --json` + `tools/type-baseline.mjs`, `npm test`, `copy-proof`, `mods-gate`,
   `plan-lifecycle`.

## Tests (the kit's `mock.store` and `mock.session`)

- **K1** An add writes `tasks/<id>` with the note. A new mount with the same store and the same transcript path (a new process,
  a resume) shows the note after the first tick: `tasks (1)`.
- **K2** Delete, apply (submit resolves) and to prompt (fill resolves) remove the note from the store. Edit, up and down change
  it in the store.
- **K3** A new session id (another transcript path) shows `tasks (0)`. The first session's key is unchanged in the store.
- **K4** `session.end`, then the tick under a new transcript path (a `/clear`): the list is empty. Under the old path again: the
  old notes come back.
- **K5** The move from 1.9.0: the atom holds 2 notes with no `key`, and the store is empty. After the load, the store holds the
  2 notes and the view shows them.
- **K6** A refused `$.store.get`: the view shows `Notes could not be read: …`, and an add is refused. The store is not written.
  When the read works at a later tick, the list shows.
- **K7** A refused `$.store.set` on add: the note is not in the list. The add field keeps the text, and the view shows
  `Not saved: …`.
- **K8** A refused set when an applied note is removed: the note stays in the list, and the view shows
  `Sent, but not removed from the list: …`.
- **K9** Two adds pressed fast: both are in the store, in order, with ids n and n+1.
- **K10** A `session.end` while a change waits for its set: the set goes to the old key. The new session's list does not get
  the note.
- **K11** The last note deleted: the key is removed from the store.
- **K12** An empty `transcriptPath`: the list works in memory, the dim line shows, and nothing is written to the store.
- **K13** An action pressed before the first load (a resume, within the first 2 s): it waits for the load and applies to the
  loaded list. The store's notes are not replaced.
- **K14** Another key in the store (another session's list) is never read or written by this session.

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
