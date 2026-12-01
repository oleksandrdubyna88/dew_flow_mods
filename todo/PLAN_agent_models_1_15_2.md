# PLAN — agent-models mod 1.15.2: a key login moves to the next key — at its limit, and under 5% left

> Status: **APPROVED 2026-12-01 (the owner); in review.** Scope: `plugins/agent-models/` (`hooks/auto-restart.tsx`, `hooks/keys.tsx`,
> `hooks/keys-rules.ts`, `hooks/restart.tsx`, `hooks/register.tsx`, `hooks/notes.ts`, version 1.15.2, the mod's tests), `README.md`,
> `research/module_tests.md`, `research/module_marketplace.md`, `todo/README.md`. Parent: the mod at `0c20316` (1.15.1). The owner
> said "yes, plan and do" (2026-12-01). A merge waits while a promotion waits.

## Plan changes

> Epoch 1 · approved 2026-12-01 · by owner · state: open

  (The owner: "yes, plan and do" (2026-12-01). The coai and Opus plan reviews follow; their outcome is recorded here.)

## Goal (the owner, 2026-12-01)

On ai2-dev2 every login is an organization account (`orgmeter.com`, and `fasttask.net` = the organization "Global Tech"), and
for such a login Claude loads the organization's guard: "only its own mods see engine requests" (the engine's API docs). Seen with a
probe mod (2026-12-01, also with an empty config folder): Claude answers, the probe sees no `/v1/messages`. So a key cannot be put on
requests inside a session; a key works only as the login (1.15.1's restart on a key). The owner asked for the automatic step: "when a
key-login session reaches its limit, restart it on the next key with room" — "so it does the same, just logs in again with the
right key and says continue" ("тоесть оно делает тоже самое, просто перелогинивает с нужным ключем, и говорит продолжай").

## Design

### R. A key login at its own limit moves to the next key

- **The signal** is 1.15.1's (a `classic.StopFailure` `rate_limit` whose text names a usage limit, the last answer through the mod
  not the keys' own 429), now also in a session whose login is a key (`restartRun.loginKey`, set by the starter).
- **What it does:** that key is marked out until its reset — the time in the engine's text (`resets 11:40am (UTC)`, `resets Dec 3,
  5pm`), read as the next such time; none readable: 1 hour (as 1.11's fallback) — then the next key is chosen and taken by the usual
  rules without it (out keys and the 3-then-6 cap hold), and the same restart on that key runs (the marker's `login`, the starter,
  `restored on key …`, `продолжай автономно` once). The background-work checks of 1.15.1 hold; it waits and says why.
- **No loop:** a key marked out is never chosen again before its reset; no key left → it says `no key left` with the soonest reset and
  does nothing.

### F2. Under 5% left, also for a key login (the owner's rule)

- When the mod cannot see the requests (the guard: `keysView.hidden`) and the login is a key, it reads that key itself: one probe
  (a 1-token request, as 1.11's) every 10 minutes (counted in the 2 s tick).
- Under 5% left and another key with a confirmed 5% or more: the same restart on that key — only with `auto` on in the login list,
  and only when the session is quiet by the auto restart's full checks (2 minutes with no turn; nothing in the background; an empty
  prompt box), so work is never cut.

### S. The key login counts as a session on its key

- After a restart on a key the session takes that key's place (`takeKey`, the lease renewed by the tick), so the shared folder's
  counts and the cap hold while the mod sees no requests. A failed take: the session still runs; the next choice counts it once a
  request is seen.

### The rest

- Linux and WSL (the starter), as 1.15.1. Version 1.15.2: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `keys: a key login moves
  to the next key at its limit or under 5% left, and goes on`.

## Tests

- **R1** a key login at its limit: the key is out until the reset read from the text (and 1 hour with no time); the marker names the
  next key; `exit` runs; with every key out it says `no key left` and ends nothing.
- **R2** `parseResetText`: `resets 11:40am (UTC)` → the next 11:40 UTC; `resets Dec 3, 5pm` → that day; nothing → undefined.
- **F2** a hidden key login: the probe runs every 10 minutes; under 5% with a high key, `auto` on and quiet → the restart; `auto` off,
  a turn running, or no high key → nothing.
- **S1** after a restart on a key the session holds that key (its entry), and the tick renews it.

## Owner checks (after the release, on ai2-dev2)

1. A session on a key login reaches that key's limit: it restarts on another key by itself and goes on.
2. With `auto` on, a key login under 5% left moves to another key when the session is quiet.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner checks
recorded; this plan moved to `research/` as IMPLEMENTED.
