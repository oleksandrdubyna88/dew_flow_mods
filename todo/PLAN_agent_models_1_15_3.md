# PLAN — agent-models mod 1.15.3: the key login on Windows (the limit restart, the key-login moves, `-Key`)

> Status: **APPROVED 2026-12-01 (the owner); in review.** Scope: `plugins/agent-models/` (`bin/claude-run.ps1`,
> `hooks/auto-restart.tsx`, `hooks/notes.ts`, version 1.15.3, the mod's tests), `tools/claude-run-ps1.test.mjs`, `README.md`,
> `research/module_tests.md`, `research/module_marketplace.md`, `todo/README.md`. Parent: the mod at `f3151de` (1.15.2). A merge
> waits while a promotion waits.

## Plan changes

> Epoch 1 · approved 2026-12-01 · by owner · state: open

  (The owner: "yes, plan and do 1.15.3" (2026-12-01), after "is the Windows part ready too?".)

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
- **W2** the mod: a Windows key login at its limit moves to another key (the marker names it), as L3 on Linux.

## Owner checks (after the release, on Windows)

1. `claude --key <label>` in PowerShell starts on that key; at its limit the session moves to another key and goes on.

## Definition of done

The tests GREEN in CI (the Windows job runs P1, P2); the reviews resolved; the PR merged on green checks; the promotion approved
by the owner; the owner check recorded; this plan moved to `research/` as IMPLEMENTED.
