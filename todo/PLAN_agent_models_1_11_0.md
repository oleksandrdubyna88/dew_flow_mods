# PLAN — agent-models mod 1.11.0: sign-in with long-lived keys, a login list, and automatic key rotation at the limit

> Status: **DRAFT 2026-11-30, revised after the Opus review and probes 2–6, for review.** Scope: `plugins/agent-models/`
> (the `http.fetch` key switch, the login list, the key readings, version 1.11.0, the mod's tests), a sync script
> `plugins/agent-models/bin/claude-keys-sync.sh`, `research/` (the measured facts), `todo/README.md`. The release goes the
> normal way (the promotion with the owner's approval click). Parent: the mod at `8b0fe4d` (1.10.0).

## Goal (the owner's words, 2026-11-30, translated from Russian)

1. "Can we add long-lived tokens and log Claude in locally with them, not through Google?" The tokens are in the vault entry
   "claude long tokens".
2. "There must be an auto script that:
   - tracks the current session and, when it is at the limit, logs it in again with the nearest key: first a key with no
     readings, or, if all have readings, the one with the most left;
   - if the new key gives 'out', writes the reading that it is out and tries the next one;
   - counts sessions: I may run up to 12 Claudes, so it tracks how many sessions use each key and takes the best key that has
     fewer than 3 sessions.

   There must be a file with the keys."
3. "In the interface, a dropdown list on login that shows the key labels: I can pick one by hand, and turn on the automatic
   tracking of keys running out."
4. "The normal login must also stay possible, if needed."
5. "When the login key changes, the other sessions must not be thrown out."

## What was measured (2026-11-30, Claude Code 2.1.332; throw-away probes, all deleted)

The tokens are from `claude setup-token`. Probes 1–4 used a temp HOME; probe 6 ran in a real session.

1. **A token alone** (`CLAUDE_CODE_OAUTH_TOKEN`):
   - `claude auth status` gives `loggedIn: true` and `authMethod: oauth_token`, with NO email.
   - A prompt works.
   - `/api/oauth/usage` and `/api/oauth/profile` answer 403, because the token lacks the `user:profile` scope.
   - A `/v1/messages` answer carries the `anthropic-ratelimit-unified-*` headers: `5h-utilization`, `7d-utilization`, their
     resets and a status. `/v1/messages/count_tokens` carries none.
2. **A mod sees every model request of the engine.** An `http.fetch` hook gets each `/v1/messages` send with
   `next.origin.plugin === 'engine'` and `Authorization: [redacted]`.
   - Replacing `Authorization` with `Bearer <another key>` works: status 200, and the session answered.
   - The answer's headers were the OTHER key's (5h 23%, week 4%; the base key's week was 86%).
   - The answer reaches the hook as `{ value: { status, headers, … } }`.
3. **A second `next()` in the same hook works.** A first try with a bad key got 401; a second try with another key got 200,
   and the turn answered. So a key can be replaced **inside the same request**: the turn never fails.
4. **With no login at all, the engine sends nothing** ("Not logged in · Please run /login"), so the hook has nothing to
   rewrite. A session needs a base login: the normal one, or a token in `CLAUDE_CODE_OAUTH_TOKEN`.
5. **The mod's process environment** (`$.process.hookEnv()`) holds `CLAUDE_CODE_SESSION_ID` and `CLAUDE_PID`.
6. **In a real session of the owner** (an observe-only dev mod, deleted after), the hook saw the engine's `/v1/messages`.
   The organization's guard does not hide the requests here.

(Measured too, and not used: an `apiKeyHelper` also switches keys in place, but it has no fallback to the normal login,
labels the session "API Usage Billing" and leaves `$.session.usage().rateLimits` empty. The first draft of this plan was
built on it; the Opus review pointed at the `http.fetch` hook, and probes 2–3 proved it.)

## Design

### A. The pieces

| Piece | Where | What |
|---|---|---|
| Keys file | `~/.config/claude-tokens/keys.json` (0600) | `[{ label, account, token }]`. Written by `sync`, or by hand. Never in git. The mod reads it with `$.fs.read`; a token stays in the mod's memory only. |
| `sync` | `plugins/agent-models/bin/claude-keys-sync.sh` (also usable as the mod's command `/keys-sync`) | reads the vault entry "claude long tokens" through `creds config -` (the key in `~/.config/claude-tokens/key`) and writes the keys file as tmp + rename, mode 0600. |
| Shared state | `$.store` (the engine's store file: each set locks the file and changes one key) | the readings and the sessions, below. |
| The mod | `hooks/keys.tsx` (new), `hooks/keys-rules.ts` (new, pure), `register.tsx`, the account row | the hook, the login list, the readings. |

### B. Shared state (`$.store` keys; values never hold a token)

- **`keys/reading/<label>`** = `{ at, fiveHour?: { used, resetsAt }, sevenDay?: { used, resetsAt }, out?: { reason, until? } }`.
  - It is written from the headers of every answer that used that key, so the readings are live and cost nothing.
  - It is also written by a probe (D).
  - A window whose `resetsAt` has passed counts as 0% used.
- **`keys/session/<session id>`** = `{ pid, pidStart, mode: 'normal' | 'auto' | <label>, key?: <label>, at }`.
  - Written only by its own session.
  - `pid` is `CLAUDE_PID`; `pidStart` is field 22 of `/proc/<pid>/stat`, so a reused pid never keeps a dead session alive.
  - The key is deleted at `session.end`.
- **A session is live** while `/proc/<pid>/stat` exists with the same start time. Dead entries are deleted by the next session
  that counts.
- **"Sessions on a key"** = the live session entries whose `key` is that label.
- **The 3-session rule under races.** `$.store` has no compare-and-set, so a session writes its own entry first, then counts
  again. If it is the 4th, it removes itself and takes the next key. If none is left, it stays on its old key (or the base
  login) and says so. Two sessions pressing at the same moment can briefly make 4; the later one moves within one request.

### C. Choosing a key

- **The usable keys:**
  - in the keys file;
  - not out, or out with an `until` that has passed;
  - fewer than 3 live sessions on it, not counting this session.
- **Order:**
  1. Keys with no reading.
  2. Then the most left, where "left" = 100 − the larger of the two windows' `used`.
  3. A tie goes to the keys file's order.
- **Never** the key that just ran out.
- **Before a choice,** a candidate whose reading is older than 10 minutes is probed (D), once across all sessions: a
  `keys/probing/<label>` mark with a time stops a second session from probing the same key within a minute.

### D. The mod (1.11.0)

**The `http.fetch` hook** (main-loop and subagent model requests; any `next.origin.plugin === 'engine'` request to
`/v1/messages`):

- **`normal` session:** the request goes on untouched. The normal login works and refreshes itself as today.
- **Key or `auto` session:**
  1. It replaces `Authorization` with `Bearer <the key's token>` and the `anthropic-beta` header keeps `oauth-2025-04-20`.
  2. After `next()`, it writes the answer's unified headers as the key's reading.
  3. **At the limit**, which means an answer of 429 whose `anthropic-ratelimit-unified-status` is `rejected`:
     - the key gets `out: { reason: 'rate_limit', until: <the reset header of the representative claim> }`;
     - without a reset header, `until` = `retry-after`, else now + 1 hour;
     - in `auto` it chooses the next key (C) and sends the same request again with it, inside the same hook. A toast says
       `200usd out until Dec 1 21:00 → claude-2`.
     A 429 without `rejected` (a short throttle) is passed on as it is; the engine retries it as usual.
  4. **A 401** marks the key `out: auth` (no `until`; it clears only when the keys file changes) and, in `auto`, tries the
     next key the same way.
  5. **At most one retry per key** in one request. When no usable key is left, the last answer goes back to the engine as
     it is, and a toast says `no key left: the soonest reset is …`.
  6. **In a session fixed on one key** (not `auto`), steps 3–4 only mark and toast, and the answer goes back as it is.
- **A failed hook.** The hook carries a `.catch`. In a key or `auto` session the catch answers `{ deny: 'agent-models: the key
  switch failed: <reason>' }`, so a request never goes out on the base login unseen. In a `normal` session the catch passes
  the request on.

**The `login ▾` list** (the `login` button becomes a list):
1. **`normal login`.** A press sets the session to `normal`. When the session is already `normal`, a press runs `/login` as
   today.
2. **One row per key:** `200usd · <account> · 5h 40% · week 86% · 2/3`, or `… · out until Dec 1 21:00`, or `… · no reading`.
   - A press fixes the session on that key, at the next request.
   - A key with 3 live sessions is dim, with that reason.
   - A key that is out is dim, with its time.
3. **`auto`.** A press turns automatic switching on for this session: it takes the best key now (C), then moves at each
   limit.

- **The current choice is marked.**
- **Opening the list** probes the stale keys (C's 10-minute and once-across-sessions rules) and shows `reading…` on those rows
  until they come back.
- **A broken or missing keys file:** the key rows are replaced by one dim row that says why (`no keys file: run /keys-sync`,
  or `keys file unreadable: <reason>`). A key or `auto` session then falls back to `normal`, with a toast.
- **The mode is kept for the session** in `keys/session/<id>`, so a resume (same session id) comes back in its mode.

**The account row:**
- In a key or `auto` session it shows `<label> · <account>` in place of the email.
- The limits line shows that key's live reading and its age.
- In a `normal` session it shows the normal login and limits, as today.

**Probes** (the one way to read a key that no session uses):
- a `$.http.fetch` POST `/v1/messages` with `max_tokens: 1` on the smallest model, Bearer and the oauth beta;
- only the headers are kept, and the token is never logged;
- an error line never holds a header.

**Other sessions are never thrown out:**
- A key change writes only its own session's entry.
- Nothing restarts.
- The normal `/login` still rewrites the shared login file, as today: that touches only the sessions in `normal`.

### E. What is not in this plan

- No wrapper, no `apiKeyHelper`, no restarts.
- No change to the vault entry.
- No probes of keys nobody looks at.
- The tokens never pass through `$.state`, `$.store`, the transcript, a toast or a command line.
- A session with no base login at all cannot use keys (the engine sends nothing). The list says so and points at `/login`,
  or at starting with `claude-as <label>` (a token as the base login).

## Files

| File | Change |
|---|---|
| `plugins/agent-models/hooks/keys.tsx` (new) | the hook, the list, the readings, the probes, the session entry |
| `plugins/agent-models/hooks/keys-rules.ts` (new) | pure: parse the keys file, read the headers, live/dead, choose (C), the row texts |
| `plugins/agent-models/hooks/register.tsx` | the hook, the list in the account row, the session entry at start and end |
| `plugins/agent-models/hooks/prompts.ts` | the account label of a key session |
| `plugins/agent-models/bin/claude-keys-sync.sh` (new) | `sync` |
| `plugins/agent-models/types/index.d.ts` | the list's state, the store values |
| `plugins/agent-models/.claude-plugin/plugin.json` | 1.11.0, the description |
| `plugins/agent-models/tests/keys*.test.tsx` (new) | the cases below |
| `research/claude_long_tokens.md` (new) | the measured facts |
| `README.md`, `research/module_tests.md`, `todo/README.md` | the keys, the sync, the cases |

## Build order

1. The pure rules and their tests.
2. The hook and its tests. The kit's `http.fetch` hooks stand in for the engine and the API; `next.origin` is set by the test.
3. The list and the account row, with their tests.
4. `sync` and a test with a fake `creds`.
5. The whole suite GREEN; the CI set as in 1.10.0.

## Tests

- **K1 Order** (C): no reading first, then most left, then the file order. A passed reset counts as 0%.
- **K2 Sessions:** live/dead by pid and start time. The 3-session rule, with the write-then-count retreat.
- **K3 A `normal` session:** every request goes on untouched, also when the keys file is broken.
- **K4 A key session:** `Authorization` is replaced, the beta header is kept, and the reading is written from the answer's
  headers. The token never appears in state, store, toast or log.
- **K5 `auto` at the limit:** a 429 `rejected` marks the key out with the reset time, the same request goes again with the
  next key, and the turn gets the 200.
- **K6** A 429 without `rejected` is passed on unchanged and marks nothing. A 401 marks `out: auth` and, in `auto`, retries.
- **K7** No key left: the last answer goes back, and the toast tells the soonest reset. At most one try per key.
- **K8** A session fixed on a key, at its limit: mark and toast, no switch.
- **K9** A hook that throws in a key session denies the request. In a `normal` session it passes the request on.
- **K10 The list:** the rows, the marks, the dim reasons (3/3, out, no keys file), the probe on open (stale keys only, once
  across sessions), and `normal login` running `/login` only when already `normal`.
- **K11 Resume:** a session entry with mode `auto` brings the session back in `auto`.
- **K12 The account row** of a key session: the label, the account, and the key's reading with its age.
- **K13 `sync`** with a fake `creds`: writes 0600 as tmp + rename; a refused read leaves the old file.

## Owner checks (after the release)

1. Run `/keys-sync` once (with the vault key in place). `login ▾` shows `normal login`, your keys with readings, and `auto`.
2. Pick a key: the account row shows its label. Work goes on with no restart.
3. Turn on `auto` in a few sessions: they spread over the keys, at most 3 per key.
4. When a key reaches its limit, the session moves to the next key inside the same request, and a toast says so.
5. Changing the key in one session leaves the other sessions as they were. `normal login` gives back your normal login.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner
checks recorded; this plan moved to `research/` as IMPLEMENTED.
