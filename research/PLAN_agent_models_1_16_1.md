# PLAN — agent-models mod 1.16.1: relogin works on keys named by an email

> Status: **IMPLEMENTED, 2026-12-03.** Released as 1.16.1 on 2026-12-03 (PR #39, `d60edc1`; tag `agent-models--v1.16.1`). Installed
> on AI1 and AI2 (root, dev2, dev3), WSL and Windows on 2026-12-03. Deviations: the EL tests are in a new
> `tests/email-labels.test.tsx`; the Opus review's case-only label pair on Windows became a follow-up (`todo/README.md`). Owner
> check (2026-12-04): a session restarted by relogin on an email-named key (`…@fasttask.net`) runs on it. Scope: `plugins/agent-models/` (`hooks/keys-store.ts`, `hooks/keys.tsx`, `hooks/restart.tsx`,
> `bin/claude-run.sh`, `bin/claude-run.ps1`, `hooks/notes.ts`, version 1.16.1, tests), `tools/claude-run.test.mjs`,
> `tools/claude-run-ps1.test.mjs`, `README.md`, `research/module_tests.md`, `todo/README.md`. Parent: the mod at `a11debe` (1.16.0).

## Plan changes

> Epoch 1 · approved 2026-12-03 · by owner · state: closed

  (The owner, 2026-12-03, after 1.16.0 was installed: every `relogin` on a key named by an email says "the starter cannot read this
  label (letters, digits, . _ - only)"; "it must take the matching key and relogin with it".)

## Symptom

The owner's key list (personal folder): the keys are named by their email (`oleksandr.dubyna@orgmeter.com`, …). `relogin` on each
of them is dim with `the starter cannot read this label (letters, digits, . _ - only)`. Only the key named `200usd` can relogin.

## Cause

One label rule, `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`, written in five places: `isFileLabel` (`hooks/keys-store.ts`, the shared
folder's file names and the relogin check), `hooks/restart.tsx` (the key login the starter set), `bin/claude-run.sh` (`--key` and the
marker's `login`, read with `sed`), `bin/claude-run.ps1` (`$labelRx`). `@` is not in it, so a key named by an email can never be a
relogin target, and in the shared folder (1.14.0) such a key is not used at all (`BAD_LABEL`).

## Design

- One rule for all five places: `^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}$` (adds `@` and `+`, the characters of an email). Both are legal
  in Linux and Windows file names, need no escaping in JSON, in a `sed` bracket expression, in a .NET regex or as one shell argument,
  and keep `/`, `\`, `..`-only names, spaces, quotes and control characters out.
- `hooks/restart.tsx` uses `isFileLabel` instead of its own copy (one road in).
- The texts: `BAD_START_LABEL` says `letters, digits, . _ - @ + only`; README the same.
- Version 1.16.1: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line.

## Tests (RED first, against 1.16.0)

- **EL1** (`tests/email-labels.test.tsx`): `isFileLabel` accepts `a.b@c.com` and `x+y@z.com`; still rejects `my key`, `../x`, `a/b`,
  `-x`, a 65-character name; `reloginReason` for `a.b@c.com` is none.
- **EL2** (`tests/email-labels.test.tsx`): a relogin press on a key labelled `one.two@example.com` writes the marker with that `login`.
- **EL3** (`tests/email-labels.test.tsx`): the starter's `AGENT_MODELS_LOGIN_KEY=one.two@example.com` is taken as
  the key login.
- **S6** (`tools/claude-run.test.mjs`): a marker with `login` `one.two@example.com` restarts the child with that key's token; `--key
  one.two@example.com` starts on it.
- **P3** (`tools/claude-run-ps1.test.mjs`, Windows CI): the same marker restarts on that key under PowerShell.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; installed on AI1,
AI2 (6 users), WSL and Windows; the owner's relogin on an email-named key works; this plan moved to `research/` as IMPLEMENTED.
