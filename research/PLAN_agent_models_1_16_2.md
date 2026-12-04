# PLAN — agent-models mod 1.16.2: the account row of a key login never says `limits unavailable`

> Status: **IMPLEMENTED, 2026-12-04.** Released as 1.16.2 on 2026-12-04 (PR #40, `06df16b`; tag `agent-models--v1.16.2`). Installed
> on AI1 and AI2 (root, dev2, dev3), WSL and Windows on 2026-12-04. Deviations: a test type fix in KR1 (CI's type baseline). The
> Opus code review found no bug; its notes are answered on PR #40. Owner check (2026-12-04): the account row reads
> `key login · <label>` with that key's limits ("теперь работает"). Scope: `plugins/agent-models/` (`hooks/keys-list.tsx`, `hooks/keys.tsx`, `hooks/notes.ts`,
> version 1.16.2, tests), `README.md`, `research/module_tests.md`, `todo/README.md`. Parent: the mod at `d60edc1` (1.16.1).

## Plan changes

> Epoch 1 · approved 2026-12-03 · by owner · state: closed

  (The owner, 2026-12-03, in a session that 1.16.1's relogin restarted on a key: the account row says `limits unavailable`.)

## Symptom

A session whose login is a key (the starter's relogin, the limit move, `--key`) shows `limits unavailable` in the account row.

## Cause

`keyAccountText` (`hooks/keys-list.tsx`) draws the key login's row (`key login · <label> · <account>` and its reading) only while
the organization's guard hides the model requests (`hidden`). When the mod sees the requests and no key is in use in place, the row
falls back to the normal limits line, which fetches `/api/oauth/usage` with the session's credential. A key's long-lived token has
only the inference scope: that endpoint answers 403 (`research/claude_long_tokens.md`), so the line is always `limits unavailable`.
Also, in the normal mode the fetch hook records no reading for the key login, so even a drawn row would have no fresh reading.

## Design

- `keyAccountText` and `shownReading` share one rule: a key in use in place (not the normal mode, not hidden, `current` set) draws
  that key; else a key login (`login` set) draws `key login · <label> · <account>` and the login's reading, hidden or not; else the
  normal limits line. So a key-login session never fetches the usage endpoint.
- `keysFetch`, normal mode, in a key-login process: the answer is recorded as the login key's reading (`noteAnswer`), and the row data
  is refreshed (`showLogin`); a failure there never touches the request's own answer.
- 1.16.0's AR1 said "not hidden: the login's data is not drawn". That rule is replaced by the one above (this plan).
- Version 1.16.2: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line; README: the account row of a key login.

## Tests (RED first, against 1.16.1)

- **KR1** (`tests/key-login-row.test.tsx`): a key-login session whose requests are seen, normal mode: the account row text is
  `key login · k4 · b@x` and its reading is k4's; with a key in use in place (auto on, `current` k1) that key is drawn.
- **KR2**: a model request of a key-login session in the normal mode records the answer's windows as k4's reading and the row data
  shows them; the request's own answer is returned unchanged.
- AR1 (`tests/relogin.test.tsx`) changes to the new rule.

## Definition of done

The tests GREEN in CI; a review resolved; the PR merged on green checks; the promotion approved by the owner; installed on AI1,
AI2 (6 users), WSL and Windows; the owner sees the key login's row; this plan moved to `research/` as IMPLEMENTED.
