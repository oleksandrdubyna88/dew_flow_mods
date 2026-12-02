# PLAN — agent-models mod 1.15.6: the key switch and the restart check work again on Claude Code 2.1.334

> Status: **IMPLEMENTED, 2026-12-02.** Released as 1.15.6 on 2026-12-02 (PR #33, `b188df4`; the conventions pin #34; tag `agent-models--v1.15.6` = `36fa4cf`). Deviations: none in the code; the release needed the pin bump #34 (the pin check went red on main after #33). Owner check on WSL: 1.15.6 installed, "seems to work" (2026-12-02). Scope: `plugins/agent-models/` (`hooks/procs.ts` `processInfo`,
> `hooks/notes.ts`, version 1.15.6, tests), `research/module_tests.md`, `research/module_marketplace.md`, `todo/README.md`.
> Parent: the mod at `60fc440` (1.15.5).

## Plan changes

> Epoch 1 · approved 2026-12-02 · by owner ("merge") · state: closed

## Symptom

Reported by the owner (2026-12-02), on WSL with Claude Code 2.1.334 (installed 2026-12-01 23:15): every API request of a session
on keys is stopped with

`A mod's http.fetch hook stopped this request: agent-models: the key switch failed: agent-models: $.fs.read(/proc/2327/stat) failed: UNHELD`

pid 2327 is the session's own `claude` process (`ps`: `2327 claude`, the parent of the session's Bash).

## Cause (verified in the 2.1.334 binary)

2.1.334 refuses a mod's `$.fs` call on a `/proc/<n>/…` path when `<n>` is a thread of the Claude process itself
(`/proc/self/task/<n>` exists): it throws `code: "UNHELD"`, message `it names this process`, surfaced as
`$.fs.read(<path>) failed: UNHELD`. Reading another process's `/proc/<n>/stat` is not refused.

The mod reads its own process's `stat` in two places, both through `processInfo` (`hooks/procs.ts:46-56`):

- `selfOf` (`hooks/keys-store.ts:230-249`): this process's start time (field 22), the identity of its session entries. It throws,
  so `liveCounts` and the key switch fail, and the `http.fetch` hook stops the request (fail-closed by design).
- `detectStarter` (`hooks/restart.tsx:107-110`): this process's parent pid, to prove the `claude-run` starter. It throws, so the
  restart button says the starter could not be checked.

`liveness` (`hooks/keys-store.ts:301`) reads other sessions' processes and is not affected.

## Design

- `processInfo` on Linux keeps the `$.fs.read` of `/proc/<pid>/stat` first (older Claude, other processes). When that read is
  refused with a message ending `failed: UNHELD`, it reads the same file through a child process:
  `$.process.run(['cat', '/proc/<pid>/stat'], { timeoutMs: 5000 })` — the same text, so `parentPid` and `procStart` parse it
  unchanged and the start time keeps its format (field 22, clock ticks). Same format matters: a session on an older mod or an older
  Claude writes its entry with that value, and `liveness` compares it by equality.
- The child process reads the stat of its parent; the engine's guard is about the mod's in-process `$.fs` reach into the Claude
  process (its fds, its memory). `stat` holds no secret. The mod already runs `ps` and `readlink /proc/self/ns/pid` this way.
- `cat` exit 0 → the text; a non-zero exit whose stderr says `No such file or directory` → `undefined` (gone, as ENOENT today);
  any other failure (another exit, a timeout, a throw, empty output) → rejects, as a failed read does today (not known).
- `pid` is checked as digits before it is put in the argv (it is the engine's `CLAUDE_PID` or a pid from a session entry).
- No other change: Windows (Win32_Process) and the `ps` children list are untouched.
- Version 1.15.6: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `keys and restart work on Claude Code 2.1.334`.

## Tests (RED first: each written against the 1.15.5 code and seen failing with the real message)

- **P1** `processInfo`: the engine refuses `$.fs.read('/proc/4242/stat')` with `… failed: UNHELD` → the parent and the start come
  from `cat` and equal those parsed from the same text; the argv is exactly `['cat', '/proc/4242/stat']`.
- **P2** `processInfo` after UNHELD: `cat` says `No such file or directory` → `undefined`; `cat` exits 1 with another message, or
  times out, → rejects; another `$.fs.read` error (EACCES) does not start `cat`; a non-digit pid never reaches `cat`.
- **P3** the key switch: with the keys world's own pid refused as UNHELD (the 2.1.334 engine), a request on keys is sent with a
  key (no `the key switch failed`), and the session entry's `pidStart` equals the value read through `/proc` before.
- **P4** the restart check: with the own pid refused as UNHELD, `detectStarter` finds the starter (the parent equals
  `AGENT_MODELS_RUN_PID`) and no `could not be checked` reason is set.

The fakes refuse the own pid the way the real engine does (stricter than the real thing where unsure, never more permissive).

## What the tests do not prove

That the 2.1.334 engine lets `$.process.run(['cat', '/proc/<own pid>/stat'])` through, on both roads. Checked with the branch
build on WSL before the promotion, in a session started by `claude-run` on keys: a request is sent on a key, and the restart button
knows the starter (no `the starter could not be checked`).

## Definition of done

P1-P4 seen RED, then GREEN; the whole suite (`claude plugin test`, `npm test`, `plugin validate`, type baseline) GREEN locally and
in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; a session on keys with 2.1.334
sends requests again; this plan moved to `research/` as IMPLEMENTED.
