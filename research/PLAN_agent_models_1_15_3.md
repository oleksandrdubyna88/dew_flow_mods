# PLAN — agent-models mod 1.15.3: the key login on Windows (the limit restart, the key-login moves, `-Key`)

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.15.3 on 2026-12-01 (PR #24, `a95d500`, tag `agent-models--v1.15.3`). Deviations: 1 change after approval, each recorded with its cause under `Plan changes` below (with the review records). Owner checks: not reported back one by one. (Before: APPROVED 2026-12-01 (the owner); in review.) Scope: `plugins/agent-models/` (`bin/claude-run.ps1`,
> `hooks/auto-restart.tsx`, `hooks/notes.ts`, version 1.15.3, the mod's tests), `tools/claude-run-ps1.test.mjs`, `README.md`,
> `research/module_tests.md`, `research/module_marketplace.md`, `todo/README.md`. Parent: the mod at `f3151de` (1.15.2). A merge
> waits while a promotion waits.

## Plan changes

> Epoch 1 · approved 2026-12-01 · by owner · state: closed

  (The owner: "yes, plan and do 1.15.3" (2026-12-01), after "is the Windows part ready too?".)

  Change 1 (2026-12-01, the plan reviews: coai proceed, 5 findings; Opus, 6 findings):
  - A start without a key login keeps the calling shell's own `CLAUDE_CODE_OAUTH_TOKEN` (as `claude-run.sh`); only the two
    `AGENT_MODELS_*` login variables are cleared, on every start (the first too). Linux too: the first start passes them empty.
  - The key lookup matches the property names `label` and `token` exactly (case-sensitive, as jq and the mod) and walks only
    objects and arrays; a missing, unreadable or broken keys file is no token (the normal login, told).
  - On Windows a PowerShell this mod started itself (its scripts begin with `PS_UTF8`) is not background work (the lease write
    and the shared-folder check run beside the limit retry and the 5% move).
  - The mod tells once when its login key is not in its keys file (`-Key` may read the shared file while the mod uses the personal
    one): the moves cannot follow that key.
  - Tests: Windows versions of L1 and F2 (W1, W3), the mod's own PowerShell child (W1), P1 with the marker's forward-slash path, a
    label differing only in case, a token set before the run, and `claude --key` through the profile function (P2).
  - Declined: the copy proof (the mod's home is this repo since 1.6.0); the rights check of the shared folder in the starter (the
    mod does it; a mismatch is told).

  (The code reviews, a record: coai proceed — accepted the catalogue naming P1, P2 and a stricter test for the mod's own PowerShell
  (the start of its command line); declined the ledger form (the plan checker passes it, as 1.15.1/1.15.2), a never-rejecting
  note's catch (the mod's hook pattern) and "the starter is not changed" twice (bin/ is not in coai's shaped diff). Opus, no
  high finding; fixed: no cmdlet sees a token (Module Logging records cmdlet parameters: the variables are set and the keys file
  is parsed by method calls), an empty `--key=` stops with a message, the case test puts `K4` first, labels 1 to 64 characters
  in both starters as in the mod.)

## Goal (the owner, 2026-12-01)

1.15.1 (the restart on a key at Claude's own limit) and 1.15.2 (a key login moves to the next key at its limit or under 5% left;
`--key`) work on Linux and WSL only: on Windows the mod says "on Windows a restart on a key is not there yet", the 5% move is off,
and the PowerShell starter `claude-run.ps1` cannot start on a key. 1.15.3 brings the same to Windows.

## Design

### W1. The PowerShell starter starts on a key

- `claude-run.ps1` reads the marker's `login` (a label `^[A-Za-z0-9][A-Za-z0-9._-]*$`), `keysFile` and `goOn` (as `claude-run.sh`).
  With a login it finds the token in the keys file (`ConvertFrom-Json`, the first object at any depth whose `label` is the login
  and whose `token` is a string) and starts the child with `CLAUDE_CODE_OAUTH_TOKEN`, `AGENT_MODELS_LOGIN_KEY` and, after a
  marker with `goOn`, `AGENT_MODELS_GO_ON=1`. A restart without `login` starts on the normal login again (the three are removed).
  No token for the label: it resumes on the normal login and says so (`no continue prompt is sent`).
- `-Key <label>` / `--key <label>` / `--key=<label>` as the first argument starts on that key: the keys file is the shared one
  (`%ProgramData%\claude-keys\keys.json`) when it can be read, else `%USERPROFILE%\.config\claude-tokens\keys.json`;
  `AGENT_MODELS_SHARED_DIR` replaces the shared folder (for tests only). No token: it says so and exits 2. With `claude-as` the
  key option is not used (its own key is the login).
- The token is only in the environment the child inherits: never an argument, never printed, never in the marker. The script
  runs in the person's own shell, so — as with the four run variables since 1.15.0 — the three variables get back the value they
  had before (or are removed again) in `finally`.

### W2. The mod's Windows stops are removed

- `limitStop` no longer stops on Windows (`LIMIT_WINDOWS` goes); `lowMoveTick` no longer skips Windows. Everything else of 1.15.1
  and 1.15.2 is platform-free already (the marker under `%LOCALAPPDATA%\agent-models\restart`, the keys file path, the transcript
  scan, the child-process check of 1.15.0).

### The rest

- Version 1.15.3: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `Windows: the restart on a key at the limit, the key-login moves
  and claude-run -Key`. README: the Windows lines of 1.15.1/1.15.2 updated.

## Tests

- **P1** (Windows only, `tools/claude-run-ps1.test.mjs`, both shells): a marker with `login` starts the next run with the token in
  the child's environment and `AGENT_MODELS_LOGIN_KEY`; `goOn` gives `AGENT_MODELS_GO_ON=1` to that start only; a restart without
  `login` is the normal login; the token is in no argument and no output; after the script the calling shell has none of the
  three variables.
- **P2** `-Key k1` / `--key=k1` start on k1 (the shared file when readable); an unknown label exits 2 and says why.
- **W1, W2, W3** the mod on Windows: the normal login at its limit restarts on a key; a key login at its limit moves on; a hidden
  key login under 5% left moves when quiet; the mod's own PowerShell child is no background work.

## Owner checks (after the release, on Windows)

1. `claude --key <label>` in PowerShell starts on that key; at its limit the session moves to another key and goes on.

## Definition of done

The tests GREEN in CI (the Windows job runs P1, P2); the reviews resolved; the PR merged on green checks; the promotion approved
by the owner; the owner check recorded; this plan moved to `research/` as IMPLEMENTED.
