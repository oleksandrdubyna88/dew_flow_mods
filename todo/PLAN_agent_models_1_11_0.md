# PLAN — agent-models mod 1.11.0: sign-in with long-lived keys, a login list, and automatic key rotation at the limit

> Status: **DRAFT 2026-11-30, for review.** Scope: `plugins/agent-models/` (the login list, the key readings, the switch at
> the limit, version 1.11.0, the mod's tests), a new key tool `plugins/agent-models/bin/claude-keys.mjs` (the helper, the
> wrapper and the state, with its own tests), `research/` (the measured facts), `todo/README.md`. The release goes the normal
> way (the promotion with the owner's approval click). Parent: the mod at `8b0fe4d` (1.10.0).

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

## What was measured (2026-11-30, Claude Code 2.1.332; temp HOME, throw-away probes, all deleted)

The tokens are from `claude setup-token`.

**A token in `CLAUDE_CODE_OAUTH_TOKEN`:**
- `claude auth status` gives `loggedIn: true` and `authMethod: oauth_token`, with NO email.
- A prompt works.
- `/api/oauth/usage` and `/api/oauth/profile` answer 403: the token lacks the `user:profile` scope.
- A `/v1/messages` answer (Bearer and the `oauth-2025-04-20` beta) carries the `anthropic-ratelimit-unified-*` headers:
  `7d-utilization`, `7d-reset`, a status. That one answer had no 5-hour header.
- `/v1/messages/count_tokens` carries no such headers.

**`apiKeyHelper` (a settings command whose output Claude uses as the key):**
- It accepts these tokens. `auth status` gives `api_key_helper`; a prompt works; the value is sent as Bearer (the same token
  as `x-api-key` is refused with 401).
- With `CLAUDE_CODE_API_KEY_HELPER_TTL_MS=1000`, one session called the helper before each of its 4 requests, alternating two
  keys, and finished its work. **A running session switches keys in place.**
- The helper runs under `sh`, whose parent is the `claude` process. Its environment carries no session id.
- An empty helper answer fails every request ("apiKeyHelper failed: did not return a value"). There is no fallback to the
  normal login, and none to `CLAUDE_CODE_OAUTH_TOKEN`: the helper wins.
- An interactive helper session asks no approval. Its header says "API Usage Billing", and `$.session.usage().rateLimits`
  stays empty: the engine keeps no subscription windows for helper auth. The server still answers with the unified headers,
  so the token is used as the subscription's.

**The engine and the normal login:**
- A mod ends its own session with `$.command.run({ command: 'exit' })` (exit code 0). `$.prompt.submit` refuses a text that
  begins with `/`.
- A mod sees a turn that died on an API error: `classic.StopFailure` with `error` `rate_limit` or `authentication_failed`.
- The normal login (`~/.claude/.credentials.json`) holds an access token that ends within hours. Normal sessions refresh
  it. A helper session would not.

## Design

### A. The pieces

| Piece | Where | What |
|---|---|---|
| Keys file | `~/.config/claude-tokens/keys.json` (0600) | `[{ label, account, token }]`. `claude-keys sync` writes it from the vault entry through `creds config -` (the key in `~/.config/claude-tokens/key`); it can also be edited by hand. Never in git. |
| State file | `~/.config/claude-tokens/state.json` (0600), lock `state.json.lock` (a directory, `mkdir`) | per key: the last reading; per slot: its mode and key. See B. |
| `claude-keys.mjs` | `plugins/agent-models/bin/` (Node, no package), copied by the mod at session start to `~/.local/share/agent-models/bin/` when it changed (a stable path for the settings) | the commands below |
| The mod | `plugins/agent-models/hooks/keys.tsx` (new), `register.tsx`, `answer.tsx`'s row | the login list, the readings, the switch |

**The commands of `claude-keys`** (every state write takes the lock):

- **`run [claude args]`** — the wrapper.
  - It makes a slot id (a UUID), and the slot lives as long as the wrapper.
  - It starts `claude` as its child, with `AGENT_MODELS_SLOT=<slot>` in the environment.
  - In a key or `auto` mode it also passes `--settings '{"apiKeyHelper":"<path> helper"}'` and
    `CLAUDE_CODE_API_KEY_HELPER_TTL_MS=15000`. In `normal` mode it passes neither.
  - When the child exits, it reads `restart.<slot>.json`. If that file exists, it starts
    `claude --resume <session id>` in the new mode. Otherwise it exits with the child's code.
  - The owner makes `claude` an alias of it once (a line in `~/.bashrc`, given in the README).
- **`helper`** — the `apiKeyHelper`.
  - It reads `AGENT_MODELS_SLOT` and prints the token of the slot's key.
  - In `auto` mode with no key yet, it picks one (C).
  - It never prints an empty answer while any key is usable. With no usable key, it prints the slot's last key (the request
    then fails with the limit, which the mod reports).
- **`status --json`** — the keys with their readings and their live session count, and the slots. Never a token.
- **`use <label|auto|normal> --slot <id>`** — the mode for a slot.
- **`reading <label> ...`** — records a reading.
- **`out --slot <id> --reason <rate_limit|auth>`** — marks the slot's key as out.
- **`pick --slot <id>`** — moves an `auto` slot to the next key (C).
- **`probe <label>`** — one `/v1/messages` request with `max_tokens: 1` on the smallest model, Bearer and the oauth beta. It
  records the unified headers as the key's reading. A 401 records `out: auth`. This is the only way to read a key's limits
  in a helper session, and it costs one tiny request.
- **`sync`** — fills the keys file from the vault (`--list` shows the labels).

### B. State (`state.json`)

- **Keys:** `keys: { <label>: { at, fiveHour?: { used, resetsAt }, sevenDay?: { used, resetsAt }, out?: { reason, until? } } }`.
  - `used` is 0–100.
  - `out.until` is the reset time of the window that ran out. An `auth` out has no `until`; the owner clears it with
    `sync` or `use`.
- **Slots:** `slots: { <slot>: { wrapperPid, mode: 'normal' | 'auto' | <label>, key?: <label>, sessionId?, at } }`.
- **A slot is live** while its `wrapperPid` runs (`kill -0`). Dead slots are dropped at each write.
- **"Sessions on a key"** = the live slots whose `key` is that label.

### C. Choosing a key (`pick`, and `helper` in `auto` with no key)

- **The usable keys:**
  - present in the keys file;
  - not out, or out with an `until` that has passed;
  - fewer than 3 live slots on it, not counting the slot that is choosing.
- **Order:**
  1. Keys with no reading.
  2. Then the key with the most left, where "left" = 100 − the larger of `fiveHour.used` and `sevenDay.used`.
  3. A tie goes to the keys file's order.
- **The current key is never chosen again** by `pick`.
- **No usable key:** the slot keeps its key; `pick` answers `none`.

### D. The mod (1.11.0)

**The `login ▾` list** (the `login` button becomes a list; the normal `/login` stays its first row):
1. **`normal login`**
   - In a key or `auto` slot, it switches the slot to `normal`: the session ends and the wrapper resumes it without the helper,
     a restart of a few seconds.
   - In a `normal` slot, or a session without a slot, it runs `/login` as today.
2. **One row per key:** `200usd · <account> · 5h 40% · week 86% · 2/3`, or `… · out until Dec 1 21:00`, or `… · no reading`.
   - A press makes the slot use that key, in place when the slot is already a key or `auto` one (the helper answers the new
     key within 15 s), or by the same restart when the slot is `normal`.
   - A key that already has 3 sessions is dim, with the reason.
3. **`auto`**, marked when on. A press turns it on or off for this slot. Off keeps the current key.

- **The row of the current choice is marked.**
- **A session without a slot** (started as plain `claude`) shows the key rows and `auto` dim, with the reason
  `start Claude with claude-keys run to use keys`. Nothing is ever hidden without saying why.
- **Opening the list** runs `probe` for each key whose reading is older than 10 minutes, at most once per open, and shows
  `reading…` until they come back.

**The account row:**
- In a key slot it shows `<label> · <account>` in place of the email. The token has no email; the account comes from the
  keys file.
- The limits line shows the current key's reading, with its age.

**At the limit** (`classic.StopFailure`, the main loop only):
1. With `error` `rate_limit` in an `auto` slot:
   - `claude-keys out --slot <slot> --reason rate_limit` (it first runs `probe` on that key for the reset time);
   - then `pick`;
   - then the mod waits 16 s (one helper TTL);
   - then it submits `продолжай автономно` (the wake text) so the stopped work goes on.
   - A toast says `200usd is out until …; now claude-2`.
2. With `error` `authentication_failed` in an `auto` slot: the same, with `--reason auth`.
3. When `pick` answers `none`: a toast says `no key left: <the soonest reset>`. Nothing is sent.
4. **A new key that is out at once** (the next request stops again) runs the same flow: it is marked, and the next key is
   tried. At most as many tries in a row as there are keys, then `none`.
5. **In a slot that is not `auto`** the mod only records the reading and shows a toast. It switches nothing.

**Other sessions are never thrown out:**
- A key change writes only its own slot's mode or key. Every other slot's helper keeps answering its own key.
- A `normal` ⇄ key change restarts only its own session (resume, same session id: the tasks list of 1.10.0 and the questions
  come back).
- The normal `/login` still rewrites the shared login file. That only touches `normal` sessions, as today.

### E. What is not in this plan

- No refresh of the normal login by the helper: `normal` sessions run without the helper.
- No key readings for keys nobody uses, beyond the list's probe.
- No change to the vault entry.
- The tokens never pass through the mod's state, the transcript or a command line (`probe` reads the keys file itself).

## Files

| File | Change |
|---|---|
| `plugins/agent-models/bin/claude-keys.mjs` (new) | the commands of A, the state of B, the choice of C |
| `plugins/agent-models/hooks/keys.tsx` (new) | the login list, the probe on open, the copy of the tool, the switch at the limit |
| `plugins/agent-models/hooks/register.tsx` | the list in the account row, `classic.StopFailure`, the copy at session start |
| `plugins/agent-models/hooks/prompts.ts` | the account label of a key slot |
| `plugins/agent-models/types/index.d.ts` | the list's state |
| `plugins/agent-models/.claude-plugin/plugin.json` | 1.11.0, the description |
| `plugins/agent-models/tests/keys*.test.tsx` (new) | the mod's cases |
| `tools/claude-keys.test.mjs` (new) | the tool's cases, under `npm test`, with a temp HOME, a fake `claude` and a fake API |
| `research/claude_long_tokens.md` (new) | the measured facts of this plan |
| `README.md`, `research/module_tests.md`, `todo/README.md` | the keys, the alias line, the cases |

## Build order

1. Probe P1:
   - the slot variable reaches the helper through `claude` and `sh`;
   - the mod reads it with `$.env.get`.
   A throw-away probe, as above.
2. The tool's tests, then the tool. GREEN.
3. The mod's tests, then the mod. GREEN; the whole suite GREEN.
4. The CI set, as in 1.10.0.

## Tests

**The tool:**
- K1 `pick` order: no reading first, then most left, then the file order.
- K2 The 3-session limit, counting only live slots.
- K3 An `out` whose `until` has passed is usable again.
- K4 `helper` in `auto` with no key picks one; with a key, keeps it.
- K5 `helper` never prints empty while a key is usable.
- K6 The lock under 12 writers at once: no lost slot.
- K7 `run`:
  - a restart file resumes in the new mode, with or without the helper settings;
  - no restart file exits with the child's code.
- K8 `probe` records the 5-hour and weekly headers; a 401 records `out: auth`.
- K9 `status --json` holds no token.

**The mod:**
- M1 The list rows: normal, the keys with their readings and counts, auto. A full key is dim with its reason. Without a
  slot, the key rows are dim with the `claude-keys run` reason.
- M2 A key press in a key slot calls `use` with no restart. In a normal slot it writes the restart file and runs `exit`.
- M3 `normal login` in a normal slot runs `/login`. In a key slot it restarts without the helper.
- M4 `rate_limit` in an auto slot: `out`, `pick`, the wait, the wake text, the toast. In a slot that is not auto: a toast
  only.
- M5 `pick` answers `none`: a toast, nothing sent.
- M6 Keys out in a row stop after one try per key.
- M7 The account row of a key slot shows the label and the account.
- M8 Opening the list probes only stale keys, once.

## Owner checks (after the release)

1. Add the alias line. Run `claude-keys sync`. Start Claude. `login ▾` shows `normal login`, your three keys and `auto`.
2. Pick a key by hand: the account row shows its label. Work goes on with no restart.
3. Turn on `auto`. When a key reaches its limit, the session moves to the next key by itself and goes on.
4. With several sessions open, a key change in one session leaves the others working.
5. `normal login` brings back your normal login (one short restart of that session).

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner
checks recorded; this plan moved to `research/` as IMPLEMENTED.
