# PLAN — agent-models mod 1.11.0: sign-in with long-lived keys, a login list, and automatic key rotation at the limit

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.11.0 on 2026-11-30 (PR #12, `15c2c31`, tag `agent-models--v1.11.0`). Deviations: no change after approval was recorded; what the reviews changed is in the review records of this plan, where present. Owner checks: not reported back one by one. (Before: APPROVED 2026-11-30 (epoch 1, by reviewers: the Opus review, which led to the `http.fetch` design, and the
> Opus re-review of that design; coai not reviewed: its data drive V: is not mounted); build next.) Scope: `plugins/agent-models/`
> (the `http.fetch` key switch, the login list, the key readings, version 1.11.0, the mod's tests), a sync script
> `plugins/agent-models/bin/claude-keys-sync.sh`, `research/` (the measured facts), `todo/README.md`. The release goes the
> normal way (the promotion with the owner's approval click). Parent: the mod at `8b0fe4d` (1.10.0).

## Plan changes

> Epoch 1 · approved 2026-11-30 · by reviewers · state: closed

  (The first draft used a wrapper and an `apiKeyHelper`; the Opus review pointed at the `http.fetch` hook, probes 2–3 and 8
  proved it, and the plan was rebuilt on it. Accepted from the re-review: the mode kept apart from the session entry (resume,
  `/clear`), deny only before the send, probes measured and never marking `out` except to confirm a 401, the token hash that
  clears an `out`, the tool guard and the remaining risk, `auto` as a switch beside the pick, parallel 429s, the exact host and
  path, `/proc` and store reads measured, the reading write rate, the kit notes. Not reviewed: coai, unavailable.)
- 1.1 · 2026-11-30 · agent · approach — the build and its Opus code review (9 of 10 findings accepted): HOME comes from `$.env.get` (the hook environment has none: the blocker); every session takes its key through the count, also after a resume or a crash; with no usable key, or a pick the keys file no longer holds, the request is refused before the send with the reason (never sent on the base login or a used-up key), and the no-key line names the soonest reset; `auto: off` keeps the key in use; a 200 clears an out only for a request that began after it; a refused pick keeps the old entry; only ENOENT means a session is dead; the tool guard also refuses a cut-short name, a token search and a Grep or Glob over a folder above the keys. Rejected: a blanket `.catch` on the hook registration (it would turn a normal session's network errors into 403s, which the engine would no longer retry; the hook body guards every path itself). Then the Opus re-check of those fixes (no blocker or major; 5 of 6 minor accepted): a refused take restores only its own entry, the soonest reset counts only outs that count now, a refusal toast at most every 30 s, the tool guard checks paths and the Bash text only (editing this mod's own sources stays allowed), K23 really reaches the restore; kept as it is: `auto: off` with no key in use goes to the normal login (the owner's own press). The build read unclear points one way: the pinned kit's engine `$` has no `store`, `session`, `fs` or `http` nouns, so the hook body `keysFetch` is tested directly on a small fake `$` (the one-line wiring in `register.tsx` is not raised by a test); the old login tests open the `login ▾` list and press `normal login`; `auto` with no usable key probes the unread keys first, so a request is tried once when all are out (K7); the sync is the mod's `/keys-sync` running `bin/claude-keys-sync.sh`; the account line is set by the hook after an answer and drawn from the state; L5 and L1 are timing tests that fail under load on this machine, on 1.10.0 too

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

The tokens are from `claude setup-token`. Probes 1–7 used a temp HOME or the shell; probe 8 ran in a real session.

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
6. **A request the mod builds itself** (no Claude Code system prompt, Bearer + the oauth beta, `max_tokens: 1`) answers 200
   with both readings; a bad key answers 401 `authentication_error`.
7. **A mod reads `/proc/<CLAUDE_PID>/stat`** (field 22 after the last `)` is the start time); a dead pid's read fails with
   ENOENT. `$.session.id()` equals `CLAUDE_CODE_SESSION_ID`. The engine's `$.store` reads its file on every call, `get` too
   (read in the 2.1.332 code), so sessions see each other's writes.
8. **In a real session of the owner** (an observe-only dev mod, deleted after), the hook saw the engine's `/v1/messages`.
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
  - It is written from the headers of the answers that used that key, so the readings are live and cost nothing. It is written
    only when a window moved by 1 point or more, or 60 s after the last write: 12 sessions must not rewrite the store file at
    every answer.
  - `out` carries `tokenHash` (the first 8 hex of the token's SHA-256). When the keys file holds a different token for that
    label, the `out` no longer counts: a new token clears an `auth` out.
  - It is also written by a probe (D).
  - A window whose `resetsAt` has passed counts as 0% used.
- **`keys/mode/<session id>`** = `{ pick: <label> | null, auto: boolean }`: what the owner chose for the session. It is never
  swept, so a resume (same id) comes back in its mode.
  - `pick: null` with `auto: false` is `normal`.
  - A `/clear` goes on under a new session id with no `session.start`. At `session.end` with reason `clear` the mode is kept in
    memory, and the first request under a new `$.session.id()` writes it under the new id.
- **`keys/session/<session id>`** = `{ pid, pidStart, key: <label>, at }`: which key the session uses now.
  - It exists only while the session uses a key. It is written only by its own session.
  - `pid` is `CLAUDE_PID`; `pidStart` is field 22 of `/proc/<pid>/stat`, so a reused pid never keeps a dead session alive.
  - It is deleted at `session.end`, and written again by the first request after a resume.
- **The session id is read with `$.session.id()` at each request** (not once), so a `/clear` or an in-process `/resume` is
  followed.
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

**The `http.fetch` hook** (main-loop, subagent and side model requests: a `next.origin.plugin === 'engine'` request whose
URL is exactly `https://api.anthropic.com/v1/messages`, a query such as `?beta=true` allowed; any other host, such as an
`ANTHROPIC_BASE_URL` proxy, never gets a key):

- **`normal` session:** the request goes on untouched. The normal login works and refreshes itself as today.
- **Key or `auto` session:**
  1. It replaces `Authorization` with `Bearer <the key's token>` and the `anthropic-beta` header keeps `oauth-2025-04-20`.
  2. After `next()`, it writes the answer's unified headers as the key's reading.
  3. **At the limit**, which means an answer of 429 whose `anthropic-ratelimit-unified-status` is `rejected`:
     - the key gets `out: { reason: 'rate_limit', until: <the reset header of the representative claim> }`;
     - without a reset header, `until` = `retry-after`, else now + 1 hour;
     - in `auto` it chooses the next key (C) and sends the same request again with it, inside the same hook, and returns that
       answer as it is. A toast says `200usd out until Dec 1 21:00 → claude-2`.
     - When the session's key already differs from the key this request used (a parallel subagent request switched first), it
       retries with the session's current key and makes no new choice.
     A 429 without `rejected` (a short throttle) is passed on as it is; the engine retries it as usual.
  4. **A 401** is confirmed first by one probe of that key (a 401 caused by the request, not the key, must not empty the
     pool). A confirmed 401 marks the key `out: auth` (no `until`; cleared by a new token, B) and, in `auto`, tries the next key
     the same way. An unconfirmed 401 goes back to the engine as it is.
  5. **At most one retry per key** in one request. When no usable key is left, the last answer goes back to the engine as
     it is, and a toast says `no key left: the soonest reset is …`.
  6. **In a session fixed on one key** (not `auto`), steps 3–4 only mark and toast, and the answer goes back as it is.
- **A failed hook.** The hook carries a `.catch`, and it acts by when the failure came:
  - **Before the send**, in a key or `auto` session, it answers `{ deny: 'agent-models: the key switch failed: <reason>' }`, so
    a request never goes out on the base login unseen. In a `normal` session it passes the request on.
  - **After an answer came back**, the answer is always returned: the bookkeeping (the reading, the toast) has its own guard,
    and an answer already paid for is never turned into a 403.

**The `login ▾` list** (the `login` button becomes a list):
1. **`normal login`.** A press sets `pick: null` and `auto: false`. When the session is already `normal`, a press runs
   `/login` as today.
2. **One row per key:** `200usd · <account> · 5h 40% · week 86% · 2/3`, or `… · out until Dec 1 21:00`, or `… · no reading`.
   - A press sets `pick` to that key, at the next request. `auto` stays as it was.
   - A key with 3 live sessions is dim, with that reason.
   - A key that is out is dim, with its time.
3. **`auto: on` / `auto: off`**, a switch that is separate from the pick (the owner: "pick one by hand, AND turn on the
   automatic tracking").
   - With a picked key, `auto` starts on that key and moves on only at its limit.
   - With no pick, `auto` takes the best key now (C).
   - Off keeps the current key and stops the moves.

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

**Probes** (the one way to read a key that no session uses; measured, item 6):
- a `$.http.fetch` POST `/v1/messages` with `max_tokens: 1` on the smallest model, Bearer and the oauth beta;
- only the headers are kept, and the token is never logged;
- an answer that is not 200 and not 429 is "no reading" and never an `out` (except the confirming probe of a 401, D step 4);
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
- **The model's own tools** must not read the tokens. The mod adds a `tool.call` guard that refuses Read, Grep, Glob, Edit,
  Write, NotebookEdit and Bash calls that name `claude-tokens` (the keys file and the vault key are both in
  `~/.config/claude-tokens/`). The README gives the matching `permissions.deny` lines for the settings.
- **Remaining risk, written down:** any process that runs as the same user can read the file; and a plugin hook placed below
  this mod in the `http.fetch` chain may see the `Authorization` value the mod writes (the engine redacts only its own
  credential). On this machine that chain also holds the organization's plugin.
- A session with no base login at all cannot use keys (the engine sends nothing). The list says so and points at `/login`.
  A session whose base login is a token (`CLAUDE_CODE_OAUTH_TOKEN`) works like a `normal` one; its token is not counted.

## Files

| File | Change |
|---|---|
| `plugins/agent-models/hooks/keys.tsx` (new) | the hook, the list, the readings, the probes, the session entry |
| `plugins/agent-models/hooks/keys-rules.ts` (new) | pure: parse the keys file, read the headers, live/dead, choose (C), the row texts |
| `plugins/agent-models/hooks/register.tsx` | the hook, the list in the account row, the session entry at start and end |
| `plugins/agent-models/hooks/prompts.ts` | the account label of a key session |
| `plugins/agent-models/bin/claude-keys-sync.sh` (new) | `sync` |
| `tools/claude-keys-sync.test.mjs` (new) | K13, under `npm test` (the tools tests job): runs the script with a fake `creds` and a temp HOME |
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
- **K2 Sessions:** live/dead by pid and start time. The 3-session rule, with the write-then-count retreat (the store is
  pre-filled with other sessions' entries, and a held `store.set` stands in for a second session).
- **K3 A `normal` session:** every request goes on untouched, also when the keys file is broken.
- **K4 A key session:** `Authorization` is replaced, the beta header is kept, and the reading is written from the answer's
  headers. The token never appears in state, store, toast or log.
- **K5 `auto` at the limit:** a 429 `rejected` marks the key out with the reset time, the same request goes again with the
  next key, and the turn gets the 200.
- **K6** A 429 without `rejected` is passed on unchanged and marks nothing. A 401 marks `out: auth` and, in `auto`, retries.
- **K7** No key left: the last answer goes back, and the toast tells the soonest reset. At most one try per key.
- **K8** A session fixed on a key, at its limit: mark and toast, no switch.
- **K9** A hook that throws before the send in a key session denies the request; in a `normal` session it passes it on. A
  failure after an answer came back returns the answer.
- **K10 The list:** the rows, the marks, the dim reasons (3/3, out, no keys file), the probe on open (stale keys only, once
  across sessions), and `normal login` running `/login` only when already `normal`.
- **K11 Resume and /clear:** a `keys/mode` entry brings a resumed session back in its mode; after a `session.end` with
  reason `clear` and a new `session.id`, the mode moves to the new id.
- **K14** Parallel 429s: a request whose key is no longer the session's key retries with the current key and chooses nothing.
- **K15** A 401: one probe confirms it before `out: auth`; an unconfirmed 401 changes nothing. A new token clears the out.
- **K16** Only `https://api.anthropic.com/v1/messages` gets a key; another host or path goes on untouched.
- **K17** The `tool.call` guard refuses a Read or Bash that names `claude-tokens`.
- **K18** A reading is written only on a 1-point move or after 60 s.

The kit: a bottom `http.fetch` hook stands in for the API and answers by the `Authorization` header; `mock.clock` drives the
60 s and 10-minute rules; `session.id` and `process.hookEnv` hooks give the session id and the pid, and an `fs.read` hook
answers `/proc/<pid>/stat`.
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
