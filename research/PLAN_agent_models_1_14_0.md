# PLAN — agent-models mod 1.14.0: the shared keys folder `/home/claude-keys`, and 3 sessions per key (6 when none has room)

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.14.0 on 2026-12-01 (PR #20, `3386c92`, tag `agent-models--v1.14.0`). Deviations: 2 changes after approval, each recorded with its cause under `Plan changes` below (with the review records). Owner checks: not reported back one by one. (Before: APPROVED 2026-12-01 (epoch 1, by reviewers: the coai plan round and the Opus plan review); build next.) Scope:
> `plugins/agent-models/` (`hooks/keys.tsx`, `hooks/keys-rules.ts`, `hooks/keys-store.ts` new, `bin/claude-keys-sync.sh`, `hooks/keys-rows.tsx` or the list's draw, `hooks/notes.ts`, `types/index.d.ts`, version 1.14.0, the
> mod's tests), `README.md`, `research/module_tests.md`, `research/module_marketplace.md`, `todo/README.md`, `tools/` (the sync test, a two-user test). Parent: the mod at
> `f3d92f8` (1.13.3). The owner allowed building, merging and deploying autonomously (2026-11-30); a merge waits while a
> promotion waits (it tags only main's tip).

## Plan changes

> Epoch 1 · approved 2026-12-01 · by reviewers · state: closed

  (The coai plan round (proceed, 6 findings): accepted a session paused over 3 minutes taking its key again before it sends,
  group access for the state files, a `keys.json` group members can sync, and safe labels in file names; declined a lock for the
  take (write-then-count already bounds it: two racing sessions both give the key back, never a 7th) and an exclusive probe
  mark (a double probe costs one 1-token request). The Opus plan review (5 blockers, all accepted): `$.fs.write` makes a file
  its owner's alone (0600), so shared files are written through `sh` with `umask 007`, `chmod 660` and `mv`; `/keys-sync`
  keeps the shared file group-readable; the owner makes `state/`; the host is the machine id and the pid namespace (WSL
  distributions share a hostname); the guard matches `/home/claude-keys` as a path only. Also accepted: the cap a take checks
  (3 or 6) said; the other sessions of a user follow a folder switch at their next request; the newest `out` kept; another
  user's session judged by its `at` only (`hidepid`); one lifetime of 3 minutes; temp files never counted; a two-user test in
  CI; the README on the folder's place and who can read the tokens.)

  Change 1 (2026-12-01, during the build): `$.fs.remove` is not in the pinned 2.1.330 engine, so a shared remove is `rm -f`
  through `$.process.run`, like the write; a probe-mark path is built only for a label fit for a file name (a bad label could
  have named a path outside `state/`); a reading that cannot be read only sets the cap and never refuses a request; the lease
  tick counts ticks (the 2 s tick asks the clock only when a shared key is held).

  Change 2 (2026-12-01, the code reviews: the coai code round and the Opus code review; a second change, so a full re-review of
  the plan and the code follows before the merge): the tick never renews a lapsed lease (a paused session takes its key again at
  its next request, under the cap); the take computes its cap from the count after its own write, over the folder's usable keys
  (never over the keys a lost race skipped); room counts the real entries only (a broken file still counts on every key at the
  take); a removal reads the entry again and keeps one its owner renewed; a passing write failure (a timeout) never moves the
  folder; `/keys-sync` fills a set-up shared folder (`state/` there, no personal choice) before its first `keys.json` and names
  the folder it wrote; a pick missing from the new folder after a switch goes to `auto`; the session's entry is removed in the
  folder it was taken in; the guard matches the folder's name anywhere (relative paths, `//`, `..`, globs); a refusal names the
  cap. Declined: the fixed `sh` line as an argv-only chain (no data in the script text; four processes per write), the probe
  mark's swallowed removal (a 60 s hint), the fixture casts (the repo's pattern), parallel reads (3 keys).

  The full re-review of Change 2 (the coai code round 2, proceed; the Opus re-review: no blocker, plan and code match): the
  session that presses the folder row also moves a missing pick to `auto`; the minute renewal reads the entry again and never
  writes an old key back; a full disk or quota moves to the personal folder; a sync that wrote the shared file makes the folder
  usable at once; the turn's and the normal login's removals use the folder the key was taken in. Declined: a removal or an
  out merge made atomic across OS users (no compare-and-set exists across them; a removed live entry is taken again under the
  cap at the session's next request, and a lost out is written again by the next 429), more guard spellings (`claude?keys`,
  `/home/*/`: the personal guard has the same limits; the guard is a best-effort fence, as in 1.11).)

## Goal (the owner's words, translated from Russian)

- 2026-12-01: "at most 3 sessions per key — if there is something to take. If there is nothing left to take, up to 6 sessions per
  key are allowed."
- 2026-12-01, on one Linux or several WSL distributions: "It does not matter. The point is that there is a shared folder. Just
  work with the folder by default; I will sort it out."

## Design

### A. Which folder

- **The shared folder** is `/home/claude-keys`. It is used by default when its `keys.json` can be read **and** its `state/`
  folder can be written (a test file is written and removed; asked again every minute, and at once after a sync). Otherwise the personal folder
  `~/.config/claude-tokens` is used, as today.
- **The login list** gets a first row, before `normal login`: `keys: shared /home/claude-keys` or `keys: personal
  ~/.config/claude-tokens`. A press switches between the two for this OS user (`$.store` `keys/folder`: `shared` or
  `personal`; none = the default above). The shared row is dim, with the reason, when it cannot be used (no `keys.json`, not
  readable, no `state/`, `state/` not writable).
- **A switch** applies to every session of this user: each session gives back its key in the old folder at its next keyed
  request and takes one in the new folder (a session on a picked key goes to `auto` when the new folder has no key of that
  label).
- **The owner sets the folder up** (the README gives the lines): a group for the users; the folder and `state/` `2770` with
  that group, no sticky bit; `keys.json` `0660`. Every process of every group member can read the tokens (as with the
  personal file and its user). Not on a Windows drive (`/mnt/c`, drvfs without `metadata` shows every file as 0777) and not
  in `/mnt/wsl` (cleared at `wsl --shutdown`). One WSL distribution, or a folder every distribution mounts: the owner's
  choice. The mod never changes owners or the folder's mode.

### B. What is shared

With the shared folder, the state that more than one OS user must see moves from `$.store` (per OS user) to files in
`<folder>/state/`:

- `reading.<label>.json`: the key's last reading (the windows, an out). Written by any user. A write keeps the newer `out`
  (by `since`) of the file and its own, so a stale read never clears another user's out.
- `probing.<label>.json`: the probe mark (a cost hint: a double probe costs one 1-token request).
- `session.<user>.<session id>.json`: one live session on a key: `{ pid, pidStart, host, user, key, at }`. Written by its own
  session only; another user's entry stops counting when its lease lapses and is removed 12 minutes after (read again first).
- **A label in a file name** must match `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`; a key with another label is shown dim in the
  shared folder (`label not usable in a file name`) and never taken there.
- **A write**: `$.fs.write` would make the file its owner's alone (0600), so every shared write runs one `sh` with the text on
  stdin: `umask 007`, a temp file `.<name>.tmp.<random>` in `state/`, `chmod 660`, `mv -f` over the old one. A reader never
  sees half a file; every group member can read and replace it. Temp files are never counted; one older than 10 minutes is
  removed.
- **A read** that fails (EACCES, not JSON): a reading, none; a probe mark, none; a session, live while the file is under 3
  minutes old (by its mtime), so a broken file never lets one more session in.
- The session's own choice (`keys/mode/<sid>`) and the folder choice stay in `$.store`: they are this user's. With the
  personal folder, everything stays in `$.store` as in 1.11-1.13.

### C. A live session

- `host` = `/etc/machine-id` and the pid namespace (`/proc/self/ns/pid`): WSL distributions share the Windows hostname but
  not these. Unknown parts make the host unknown.
- **This user's session on this host** is live while its pid runs with the same start time (`/proc`, as today); a missing
  `/proc` entry means gone.
- **Any other session** (another user: `hidepid` may hide its pid; another host; an unknown host) is live while its `at` is
  under 3 minutes old. It is never removed because of this `/proc`.
- **The lease:** a session on a key writes its `at` again every minute (the 2 s tick), only while its own last write is under 2
  minutes old. Before a keyed request, a session whose own last write is older (a paused or suspended process) takes its key
  again (the take below); a refused take moves it like a key with no room.

### D. How many sessions per key (the owner's rule)

- A key **has room** while fewer than 3 live sessions use it (not counting the session that chooses).
- **While any usable key has room**, only keys with room are taken, and the take checks against 3.
- **When no usable key has room**, a key with fewer than 6 sessions is taken, and the take checks against 6.
- No key under 6: the normal login, as today (`normal login (no key has room)`).
- **The take is write-then-count** (as in 1.11): the session writes its own entry, then counts the other live entries, computes
  the cap from that count (over the folder's usable keys), and gives the key back when the count is not under it. Two sessions racing for the last place both see the
  other and both give it back (retried at the next request): never one too many.
- Sessions 4-6 on a key stay there when another key gets room (as today a session never moves without a reason).
- The list rows show `n/3`, or `n/6` while no key has room. A manual pick follows the same limits. `NO_KEY_LEFT` says "6".

### E. The order

1. Keys with no reading.
2. Then the key with the most left (100 − the larger used window, as today).
3. A tie goes to the key with fewer sessions, then to the keys file's order.

### F. The rest

- **The guard:** tools never read the shared folder either: a path or a Bash command that names `/home/claude-keys` as a path
  (not followed by `-` or a word character, so `bin/claude-keys-sync.sh` stays readable).
- **`/keys-sync`** writes `keys.json` into the folder in use, or into a set-up shared folder (its `state/` exists, the user did
  not choose the personal one) before its first `keys.json`; in the shared folder with `umask 007` and mode 0660 (the personal
  file stays 0600). A user without write access is told why; the output names the folder.
- **The upgrade:** sessions still on 1.13 keep their entries in their user's `$.store`, which 1.14 in the shared folder does
  not see; the README says to restart them (1.13.3's `auto on` does it by itself).
- The keys file cache is keyed by path and mtime.
- Version 1.14.0: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `keys: the shared folder /home/claude-keys by default; 3
  sessions per key, 6 when none has room`.

## Tests

- **K20** the folder: the shared one by default when `keys.json` reads and `state/` takes a write; the personal one when not;
  the press switches for the user; the dim shared row says why; another session of the user follows at its next request.
- **K21** the shared state: two OS users (two `$.store`s, one folder) see each other's readings and sessions; every write is one
  `sh` with `umask 007`, `chmod 660`, `mv`; the newer `out` is kept; a broken session file counts while under 3 minutes old;
  temp files are not counted; a bad label is never taken.
- **K22** liveness: this user and host by `/proc`; another user or host by `at` only, never removed by `/proc`; the minute
  refresh; a session whose own `at` is over 2 minutes old takes its key again before it sends.
- **K23** the cap: 3 while any key has room; then up to 6; none under 6 → the normal login; two racing takes at 3 and at 6 both
  give back; a pick follows the same limits.
- **K24** the order: no reading first; the most left; a tie by fewer sessions, then file order.
- **K25** the guard refuses `/home/claude-keys` (Read path, Bash command) and lets `bin/claude-keys-sync.sh` through.
- **T1** (tools, CI only: it needs `sudo` to make a second user) the shared write's `sh` line run as two real users in one
  `2770` folder: each reads and replaces the other's file; `claude-keys-sync.sh` into the shared folder leaves 0660.
- The existing K-tests stay green (the personal folder is unchanged).

## Owner checks (after the release)

1. With `/home/claude-keys/keys.json` readable, the login list's first row says `keys: shared /home/claude-keys`.
2. Two OS users on the shared folder see the same readings and the same session counts.
3. With 3 sessions on each key, a 4th session takes a key (up to 6).

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner checks
recorded; this plan moved to `research/` as IMPLEMENTED.
