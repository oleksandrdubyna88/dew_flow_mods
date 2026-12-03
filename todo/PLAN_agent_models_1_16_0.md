# PLAN — agent-models mod 1.16.0: relogin on a key by hand, one press for all idle sessions, a low-limit notice

> Status: **plan only, nothing implemented yet, 2026-12-03.** Scope: `plugins/agent-models/` (`hooks/keys.tsx`, `hooks/restart.tsx`,
> `hooks/auto-restart.tsx`, `hooks/register.tsx`, `hooks/notes.ts`, `types/index.d.ts`, version 1.16.0, the mod's tests), `README.md`,
> `research/module_tests.md`, `todo/README.md`. Parent: the mod at `22274ee` (1.15.6).

## Plan changes

> Epoch 1 · approved 2026-12-03 · by owner · state: open

  (The owner asked for the relogin button and, after the consultants' ideas, chose all three extras: the low-limit notice, the
  login source in the account row, and "relogin all idle sessions", spread over keys, for all 3 OS users (2026-12-03).)

## Goal (the owner, 2026-12-03)

On an organization login (Team) Claude seats the organization's guard, which hides the engine's model requests from this mod. The
in-place key switch (`keysFetch`, `hooks/keys.tsx:693`) then cannot work; the key list says `GUARD_HIDDEN` (`hooks/keys.tsx:630`) and
a key row press only shows that note (`pickKey` → `isHiddenNow`, `hooks/keys.tsx:917`). A restart of the session with a key's token
as the login does work (the starter's `login` marker field, `hooks/restart.tsx:262`, `bin/claude-run.sh:120-150`). Today it runs only
by itself: at Claude's own usage limit (1.15.1) and, with `auto` on, under 5% left (1.15.2). The owner saw it once, pressed Escape, and
does not know how to do it again. He asks: "add a button on each key, left of its text — relogin (it restarts the session with that
key as the login) … let it be a manual step, just in case".

The consultants (coai `cons` gpt-6.2-astra; `consask` 1 of 2 rows answered, 2026-12-03) added: bind the 10 s confirmation to the
chosen key (today it holds only a deadline, `hooks/restart.tsx:238`); take the new key's place before the exit and give it back when
the exit is refused; a label the starters cannot read (a personal-folder label with a space: `isFileLabel` is checked only for the
shared folder, `hooks/keys.tsx:833`; both starters accept only `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`) dims the button; a way back to the
normal login (today a restart keeps the key login, `hooks/restart.tsx:254`); the guard note must point to relogin; show the login's
source; a low-limit notice in place of an automatic move when `auto` is off. About Escape: if the message `restored on key …` came,
the login already changed and Escape stopped only the continue prompt (`hooks/restart.tsx:113-120`).

## Design

### A. `relogin` on each key row

- A separate button `relogin` before the row's text, on every key row, whether the guard hides the requests or not. The row's own
  press (the in-place pick) stays as it is.
- **The press** goes through one function in `restart.tsx`, `pressRelogin($, target)`, `target` = a key label or `normal`. It has the
  restart button's checks (`pressRestart`, `hooks/restart.tsx:216`): no starter → `NO_STARTER`; a turn runs → `relogin: a turn runs —
  press again when it ends`; running agents → a second press of the SAME target within 10 s (the confirmation keeps `{ until, target }`;
  a press of another target asks again). `pressRestart` calls it with the current login (one road in).
- **Before the exit** the key is read again: out → it says so; no room → it says so. It takes the key's place (`takeKey`); the marker
  carries `login` and `keysFile`, no `goOn` (no continue prompt). A refused exit or a marker that cannot be written gives the place back
  (the session's earlier entry is put back, or removed when it had none).
- **Dim, with the reason in the note on press** (the owner's rule): no starter; the key is out (`out until …`); no room
  (`fullText`); this session's login is already that key; the label cannot be read by the starter (`BAD_LABEL`, now for both folders).
- `claude-as` started sessions: the starter keeps its own key (`bin/claude-run.sh:139`), so relogin is dim there with that reason.

### B. Back to the normal login

- In a session whose login is a key (`restartRun.loginKey`), the `normal login` row gets the same `relogin` button: a restart without
  `login`. In a session on the normal login it is not shown.

### C. The guard note

- `GUARD_HIDDEN` becomes: `the organization's guard hides model requests from this mod: keys cannot switch inside this session —
  press relogin on a key to restart this session on it`.

### D. The login source in the account row

- A session started on a key login (`restartRun.loginKey`) shows in the account row `key login · <label> · <account>` with that key's
  last reading (the shared readings), so the owner sees that a relogin worked. A session on the normal login shows its email as today.

### E. The low-limit notice

- In the 10-minute tick of the 5% move (`lowMoveTick`, `hooks/auto-restart.tsx:469`): when the login has under 5% left and the move
  does not run (`auto` off), and another key has a confirmed 5% or more, a message: `login <label|normal> has under 5% left — press
  relogin on a key with room`. The login's reading: a key login from `isLoginKeyLow`; the normal login from the limits line's last
  reading (5-hour or weekly window under 5%). Told once per login and window; again only after it went back over 5%.

### F. `relogin all idle sessions` (spread over keys, all OS users of the folder)

- A row in the key list, under `auto`: `relogin all idle sessions onto keys`. A press writes one request file in the keys folder's
  `state/` (`relogin-all.json`: `{ id, at, user }`, written as the other shared files, `writeShared`); the shared folder reaches
  root, dev2 and dev3; the personal folder reaches this OS user only. The press says `relogin all: sent — idle sessions on the normal
  login move to keys within 10 minutes`.
- **Each session** reads that file every 10 s (5 ticks of the 2 s tick). It acts on a request once (the seen id in its store) while the
  request is under 10 minutes old, when ALL hold: it runs under the starter, not as `claude-as`; its login is the normal login (no
  `loginKey`); the guard hides its requests (`keysView.hidden`: a session that can switch keys in place does not need it); it is
  quiet by the full checks of the 5% move (`busyReason(..., 'move')`: 2 minutes with no turn, nothing in the background, an empty
  prompt box). Not quiet: it looks again at the next read, until the request is 10 minutes old.
- **Its key**: a key with a confirmed 5% or more, chosen and taken by the usual rules (`nextKey`, the 3-then-6 cap); a wait of 0-20 s
  (random) first, so 40 sessions do not take at the same moment; no key with room → it stays and says `relogin all: no key with room`.
  Then the same restart as A (no continue prompt).
- **Growth**: one request file, overwritten by each press; one seen id per session in the store. Nothing else is kept.
- **Interrupted**: a request older than 10 minutes is ignored; a session that ends mid-move leaves only the starter's marker (2-minute
  life, as today).
- **Who can press**: everyone who can write the keys folder (the `claude-keys` group): they share the keys already; a restart resumes
  the same session in its folder.

### The rest

- Linux, WSL and Windows: the starters already read `login`; nothing in `bin/` changes. Version 1.16.0: `plugin.json`, `MOD_VERSION`, a
  `WHATS_NEW` line `keys: relogin — restart this session on a key (or back on the normal login); relogin all idle sessions; a
  low-limit notice`. README: the key list section.

## Tests

- **RL1** a key row's relogin: the marker names that key with no `goOn`, the session holds the key's place before `exit`; a refused exit
  puts the earlier entry back.
- **RL2** checks: no starter, a running turn, running agents (a second press of the same key within 10 s ends it; another key asks
  again), an out key, a full key, the current login key, a bad label (personal folder) → no exit, the reason in the note.
- **RL3** in a key-login session the normal row's relogin writes a marker with no `login`; in a normal-login session the button is not shown.
- **RL4** the guard note's new text; the row's in-place pick is unchanged (its tests stay green).
- **AR1** the account row of a key login: `key login · <label> · <account>` and its reading.
- **LN1** auto off, a login under 5%, another key with 5% or more: one notice; not again in the same window; nothing with auto on (the
  move runs) or with no high key.
- **RA1** relogin all: a press writes the request; a quiet hidden normal-login session under the starter restarts on a key with room
  once; a busy one waits and moves later within 10 minutes; an old request, a key login, a not-hidden session, `claude-as` or no
  starter do nothing; a seen id is not acted on again; no key with room → it says so and stays.

## Owner checks (after the release)

1. On an organization login: press `relogin` on a key → the session comes back on that key (`restored on key …`, the account row says
   `key login`).
2. Press `relogin` on `normal login` in that session → it comes back on the normal login.
3. Press `relogin all idle sessions onto keys` with several idle sessions → they come back on keys, at most 3 per key.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner checks
recorded; this plan moved to `research/` as IMPLEMENTED.
