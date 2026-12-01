# PLAN — agent-models mod 1.14.0: the shared keys folder `/home/claude-keys`, and 3 sessions per key (6 when none has room)

> Status: **DRAFT 2026-12-01; for review.** Scope: `plugins/agent-models/` (`hooks/keys.tsx`, `hooks/keys-rules.ts`,
> `hooks/keys-store.ts` new, `hooks/keys-rows.tsx` or the list's draw, `hooks/notes.ts`, `types/index.d.ts`, version 1.14.0, the
> mod's tests), `README.md`, `research/module_tests.md`, `research/module_marketplace.md`, `todo/README.md`. Parent: the mod at
> `f3d92f8` (1.13.3). The owner allowed building, merging and deploying autonomously (2026-11-30); a merge waits while a
> promotion waits (it tags only main's tip).

## Plan changes

> Epoch 1 · draft 2026-12-01 · state: open

  (First draft.)

## Goal (the owner's words, translated from Russian)

- 2026-12-01: "at most 3 sessions per key — if there is something to take. If there is nothing left to take, up to 6 sessions per
  key are allowed."
- 2026-12-01, on one Linux or several WSL distributions: "It does not matter. The point is that there is a shared folder. Just
  work with the folder by default; I will sort it out."

## Design

### A. Which folder

- **The shared folder** is `/home/claude-keys`. It is used by default when its `keys.json` can be read. Otherwise the personal
  folder `~/.config/claude-tokens` is used, as today.
- **The login list** gets a first row, before `normal login`: `keys: shared /home/claude-keys` or `keys: personal
  ~/.config/claude-tokens`. A press switches between the two for this OS user (`$.store` `keys/folder`: `shared` or
  `personal`; none = the default above). The shared row is dim, with the reason, when its `keys.json` cannot be read.
- **A switch** gives back this session's key in the old folder; a session in `auto` then takes a key from the new folder at its
  next request; a session on a picked key goes to `auto` when the new folder has no key of that label.
- The owner sets the folder up (the README gives the lines): a group for the users, the folder `2770` with that group, no
  sticky bit, `keys.json` `0640`. The mod never changes owners or modes.

### B. What is shared

With the shared folder, the state that more than one OS user must see moves from `$.store` (per OS user) to files in
`<folder>/state/` (made by the mod when missing):

- `reading.<label>.json`: the key's last reading (the windows, an out). Written by any user.
- `probing.<label>.json`: the probe mark (one session probes a key at a time).
- `session.<user>.<session id>.json`: one live session on a key: `{ pid, pidStart, host, key, at }`. Written by its own session
  only; removed by any session that finds it dead.

Each write goes to a temporary file in `state/` and is renamed over the old one, so a reader never sees half a file. A file that
cannot be parsed is: a reading, none; a probe mark, none; a session, live while its file is younger than 10 minutes (it counts,
so a broken file never lets a 7th session in). The session's own choice (`keys/mode/<sid>`) stays in `$.store`: it is this
user's. With the personal folder, everything stays in `$.store` as in 1.11-1.13.

### C. A live session, also across WSL distributions

- `host` = `<WSL_DISTRO_NAME or empty>@<hostname>`. A session of this host is live while its pid runs with the same start time
  (`/proc`, as today).
- A session of another host (another WSL distribution sees another `/proc`) is live while its `at` is under 3 minutes old. A
  session on a key writes its `at` again every minute (the 2 s tick), so its entry stays fresh while it runs.

### D. How many sessions per key (the owner's rule)

- A key **has room** while fewer than 3 live sessions use it (not counting the session that chooses).
- **While any usable key has room**, only keys with room are taken (at most 3 each).
- **When no usable key has room**, a key with fewer than 6 sessions is taken.
- No key under 6: the normal login, as today (`normal login (no key has room)`).
- The list rows show `n/3`, or `n/6` while no key has room. A manual pick follows the same limits.

### E. The order

1. Keys with no reading.
2. Then the key with the most left (100 − the larger used window, as today).
3. A tie goes to the key with fewer sessions, then to the keys file's order.

### F. The rest

- **The guard:** tools never read `/home/claude-keys` either (Read, Grep, Glob, Edit, Write, Bash, …), as for
  `~/.config/claude-tokens`.
- **`/keys-sync`** writes `keys.json` into the folder in use (the shared one needs the user's write right; else it says why).
- Version 1.14.0: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `keys: the shared folder /home/claude-keys by default; 3
  sessions per key, 6 when none has room`.

## Tests

- **K20** the folder: the shared one by default when its `keys.json` reads; the personal one when not; the press switches and
  stores per user; a dim shared row says why.
- **K21** the shared state: two OS users (two `$.store`s, one folder) see each other's readings and sessions; a write is a temp
  file and a rename; a broken session file counts while it is under 10 minutes old.
- **K22** liveness: a session of this host by `/proc`; of another host by its `at` (under 3 minutes); the minute refresh.
- **K23** the cap: 3 while any key has room; then up to 6; none under 6 → the normal login; a pick follows the same limits.
- **K24** the order: no reading first; the most left; a tie by fewer sessions, then file order.
- **K25** the guard refuses tool access to `/home/claude-keys`; `/keys-sync` writes the folder in use.
- The existing K-tests stay green (the personal folder is unchanged).

## Owner checks (after the release)

1. With `/home/claude-keys/keys.json` readable, the login list's first row says `keys: shared /home/claude-keys`.
2. Two OS users on the shared folder see the same readings and the same session counts.
3. With 3 sessions on each key, a 4th session takes a key (up to 6).

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner checks
recorded; this plan moved to `research/` as IMPLEMENTED.
