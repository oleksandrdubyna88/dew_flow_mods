# PLAN — agent-models mod 1.16.0: relogin on a key by hand, one press for all idle sessions, a low-limit notice

> Status: **IMPLEMENTED, 2026-12-03.** Released as 1.16.0 on 2026-12-03 (PR #36, `b951173`; the conventions pin #37; tag
> `agent-models--v1.16.0` = `a11debe`). Installed on 2026-12-03 on AI1 and AI2 (root, dev2, dev3), WSL and Windows. Deviations: the
> key list drawing moved from `hooks/keys.tsx` to a new `hooks/keys-list.tsx` (no behaviour change, keys.tsx was over the size
> limit) and the presses live in a new `hooks/relogin.tsx`; `bin/` unchanged, as planned; the release needed the pin bump #37 (the
> pin check went red on main after #36). CI: the starter test S1 failed once on the PR (run 47124913590, attempt 1) and passed on
> the re-run; the cause is a test bug, not this change (`todo/README.md`, follow-ups). The load flake L5 (`account.test.tsx`, a
> 10 s budget) failed in some full local runs under load and passes alone. Owner checks 1-3: open. Scope: `plugins/agent-models/` (`hooks/keys.tsx`, `hooks/keys-store.ts`,
> `hooks/restart.tsx`, `hooks/auto-restart.tsx`, `hooks/register.tsx`, `hooks/limits.tsx`, `hooks/notes.ts`, `types/index.d.ts`,
> version 1.16.0, the mod's tests), `README.md`, `research/module_tests.md`, `tools/claude-run.test.mjs`, `todo/README.md`. Parent:
> the mod at `22274ee` (1.15.6).

## Plan changes

> Epoch 1 · approved 2026-12-03 · by owner · state: closed

  (The owner asked for the relogin button and, after the consultants' ideas, chose all three extras: the low-limit notice, the
  login source in the account row, and "relogin all idle sessions", spread over keys, for all 3 OS users (2026-12-03).)

  Change 1 (2026-12-03, the plan reviews: coai proceed, 1 of 2 reviewers, 5 findings, 4 accepted; Opus, 18 findings, all
  accepted): the place on a key survives the exit (the starter's pid); a guarded login is remembered per account; `claude-as`
  is detected; F lives in the auto-restart tick with its guard and no random wait; the normal login's notice fetches its limits;
  the key login's account row has its own data; a starter fallback is told; `pressRestart` stays as it is; the tests below.
  (coai's "copy proof" finding declined: the mod's home is this repo since 1.6.0, `tools/copy-proof.mjs` proves tag v1.6.0.)

## Goal (the owner, 2026-12-03)

On an organization login (Team) Claude seats the organization's guard, which hides the engine's model requests from this mod. The
in-place key switch (`keysFetch`, `hooks/keys.tsx:693`) then cannot work; the key list says `GUARD_HIDDEN` (`hooks/keys.tsx:630`) and
a key row press only shows that note (`pickKey` → `isHiddenNow`, `hooks/keys.tsx:917`). A restart of the session with a key's token
as the login does work (the starter's `login` marker field, `hooks/restart.tsx:262`, `bin/claude-run.sh:120-157`). Today it runs only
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

### The shared parts (keys.tsx, restart.tsx)

- **`reloginTo($, run, target, text)`** in `restart.tsx`, `target` = a key label or `normal`: the marker (`prepareRestart` with or
  without `login`, never `goOn`), a `relogin/want/<sid>` store entry with the target, and the exit (`commitRestart`). On any throw
  or a refused exit the marker is emptied, the place is given back and the store entry removed (a `finally`, as `lowMoveTick`).
  The restart button's `pressRestart` (`hooks/restart.tsx:216`) stays as it is.
- **The place on the key** (`keys.tsx`, new export `takeLoginPlace($, label)` → `{ restore }` or a reason): the key is read again
  (out → the reason; no room → the reason), its place is taken (`takeKey`, `hooks/keys.tsx:140`: the entry is written first, the
  others counted again, given back over the cap — two takes at once leave a key short, never over). While a relogin is armed,
  `keepLoginKey` (`hooks/keys.tsx:519`) does not run. Before the exit the entry gets the STARTER's pid and its start (the
  starter lives across the restart: `/proc` keeps it live; Windows: the lease), and `endKeysSession` (`hooks/keys.tsx:270`) keeps
  an entry handed over this way. The new process takes it over (`holdLoginKey` writes its own pid). `restore` puts the session's
  earlier entry back (or removes it), only while the entry is still the one it wrote. The starter's pid comes from
  `AGENT_MODELS_RUN_PID`, kept in `RestartRun` as `runPid`. The same hand-over serves the 1.15.x limit and 5% moves.
- **Back to the normal login**: no place is taken; `endKeysSession` removes the entry as today; a refused exit keeps it.
- **A starter that fell back** (no token, or no `jq`, `bin/claude-run.sh:150-157`): the new process compares `relogin/want/<sid>`
  with `AGENT_MODELS_LOGIN_KEY` and says `relogin on <label> failed: the starter read no token for it (jq, the keys file) — on the
  normal login`; the entry is removed either way.
- **`claude-as`**: the starter keeps its own key (`bin/claude-run.sh:147-148`, `bin/claude-run.ps1:316-317`) and tells the mod nothing.
  `detectStarter` marks `run.asToken` when `CLAUDE_CODE_OAUTH_TOKEN` is set (its presence only) and `AGENT_MODELS_LOGIN_KEY` is
  empty. Relogin is dim there (`this session's login is its own token (claude-as)`), and F skips it.

### A. `relogin` on each key row

- A separate button `relogin` before the row's text, on every key row, whether the guard hides the requests or not. The row's own
  press (the in-place pick) stays as it is. `keysList` gets `run` and a `relogin` callback from `register.tsx` (as `startLogin`):
  `restart.tsx` already imports `keys.tsx`.
- **The press** (`pressRelogin`): no starter → `NO_STARTER`; a `-p` run → nothing; a turn runs → `relogin: a turn runs — press again
  when it ends`; running agents → a second press of the SAME target within 10 s (the confirmation keeps `{ until, target }`, its own
  field beside `confirmUntil`; another target asks again); another restart path busy (`isPressing`, a limit move waiting) → it says
  so. Then `takeLoginPlace` and `reloginTo` with `relogin: the session ends and comes back on <label>`.
- **Dim, the reason in the note on press** (the owner's rule): no starter; `claude-as`; the key is out (`out until …`); no room
  (`fullText`); this session's login is already that key (by `run.loginKey`, never by `isCurrent`, which can be an in-place pick);
  a label the starter cannot read (`isFileLabel` false, now in both folders — it dims only `relogin`, the in-place pick stays).

### B. Back to the normal login

- In a session whose login is a key (`run.loginKey`), the `normal login` row gets `relogin`: `reloginTo(..., 'normal')`. In a session on
  the normal login it is not shown. `restart now` in a key-login session keeps the key, as today.

### C. The guard note

- With the starter: `the organization's guard hides model requests from this mod: keys cannot switch inside this session — press
  relogin on a key to restart this session on it`. Without: `… — start Claude with claude-run, then relogin on a key restarts it on
  that key`.

### D. The login source in the account row

- `keysView.login = { label, account, reading }` for a key-login session, filled by `keysTick` every minute from the keys file and
  `readingOf(loginKey)` (the shared readings), drawn before the `hidden` check: the account row shows `key login · <label> ·
  <account>` and that reading. A session on the normal login shows its email as today.

### E. The low-limit notice

- In `lowMoveTick` (`hooks/auto-restart.tsx:469`, every 10 minutes), with another key at a confirmed 5% or more:
  - a key login under 5% (`isLoginKeyLow`) while the login list's `auto` (`isHiddenAuto`, `hooks/keys.tsx:592`) is off — on, the
    move runs;
  - a normal login whose requests are hidden (the guard; it has no automatic 5% move): its limits are fetched when the last fetch is
    over 10 minutes old (`fetchLimits`, `hooks/limits.tsx:183`), and a 5-hour or weekly window under 5% counts, whatever `auto` is.
- The message: `login <label|normal> has under 5% left — press relogin on a key with room`. Told once per login and window; again
  only after it went back over 5%.

### F. `relogin all idle sessions` (spread over keys, all OS users of the folder)

- A row in the key list, under `auto`: `relogin all idle sessions onto keys`. A press writes one request: the shared folder's
  `state/relogin-all.json` (`writeShared`; `state` is 2770 with `umask 007`/`chmod 660`/`mv -f`, so each group member can replace
  it), or the store key `keys/relogin-all` in the personal folder (this OS user only). `{ id: 16 hex, at: ms, user }` — read
  strictly; no field becomes a path or a label; `user` is only shown. Anyone in the keys group can so restart the idle sessions of
  root, dev2 and dev3 (they share the keys already; the session comes back in its folder). The press says `relogin all: sent — idle
  sessions on the normal login move to keys within 10 minutes`.
- **The tick** (in `auto-restart.tsx`, every 10 s, under the same `isPressing`, skipped while a limit move waits): the request is
  acted on when `0 <= now - at <= 10 min`, its `at` is after this process started, its id was not acted on in this process (memory
  only), and ALL hold: interactive (no `-p`); the starter; not `asToken`; no `loginKey`; the login is guarded — `keysView.hidden`, or
  the stored mark `keys/guarded/<account>` (set when `hidden` is set, removed when a request of that account is seen: a fresh
  process has no turn yet); quiet by `busyReason(..., 'move')`. Not quiet: looked at again next time, until the request is 10 minutes old.
- **Its key**: `moveTarget($, '', true)` (`hooks/keys.tsx:555`: a key with a confirmed 5% or more, the usual rules, taken). Then the
  marker is written, the full checks run again (the prompt box last), the place is handed over and the exit runs (the `lowMoveTick`
  pattern); anything not quiet any more → the marker is emptied and the place given back. No key with room → `relogin all: no key with
  room`, once per request.
- **Growth**: one request file or store key, overwritten by each press; one `keys/guarded/<account>` per account (a handful).
- **Interrupted**: a request over 10 minutes old is ignored; a session that ends mid-move leaves only the starter's marker (2-minute life).

### The rest

- Linux, WSL and Windows: the starters already read `login`; nothing in `bin/` changes. Version 1.16.0: `plugin.json`, `MOD_VERSION`, a
  `WHATS_NEW` line `keys: relogin — restart this session on a key (or back on the normal login); relogin all idle sessions; a
  low-limit notice`. README: the key list section.

## Tests

- **RL1** a key row's relogin: the marker names that key with no `goOn`; the entry is on that key with the starter's pid before
  `exit`, and is still counted after the session-end handler; a refused exit, or a throw after the take, empties the marker and puts
  the earlier entry back; `keepLoginKey` does not run while armed.
- **RL2** checks: no starter, `-p`, a running turn, running agents (a second press of the same key within 10 s ends it; another key
  asks again), another restart path busy, an out key, a full key, the current login key, `claude-as`, a bad label (personal folder:
  relogin dim, the in-place pick still works) → no exit, the reason in the note. `restart now` in a key-login session still keeps the key.
- **RL3** in a key-login session the normal row's relogin writes a marker with no `login`, and the session-end handler removes the
  entry; in a normal-login session the button is not shown.
- **RL4** the guard note's two texts.
- **RL5** a starter that fell back: the new process with `relogin/want` = k4 and no `AGENT_MODELS_LOGIN_KEY` says it failed.
- **AR1** the account row of a hidden key login: `key login · <label> · <account>` and its reading.
- **LN1** a key login under 5%, auto off, another key high: one notice, not again in the window; auto on → the move, no notice; no
  high key → nothing. A hidden normal login: its limits are fetched when stale, a window under 5% → the notice.
- **RA1** relogin all: a press writes the request (shared file; personal store); a fresh hidden normal-login process (no turn yet,
  the account's guarded mark) that is quiet restarts on a key with room once; a busy one moves later within 10 minutes; one that turns
  busy between the marker and the exit does not exit; an old or future request, a request from before the process started, a key
  login, an unguarded login, `claude-as`, `-p` or no starter do nothing; a malformed request is ignored; no key with room → told once.
- **S5** (`tools/claude-run.test.mjs`, a fake `claude`): a marker with `login` restarts the child with that key's token and
  `AGENT_MODELS_LOGIN_KEY`; the next marker without `login` restarts it with neither.

## Owner checks (after the release)

1. On an organization login: press `relogin` on a key → the session comes back on that key (`restored on key …`, the account row says
   `key login`; a session with no answered turn yet starts as a new session).
2. Press `relogin` on `normal login` in that session → it comes back on the normal login.
3. Press `relogin all idle sessions onto keys` with several idle sessions → they come back on keys, at most 3 per key.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner checks
recorded; this plan moved to `research/` as IMPLEMENTED.
