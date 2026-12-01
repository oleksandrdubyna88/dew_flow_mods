# PLAN — agent-models mod 1.15.4: on Windows the `messages` list runs `node` by its full path

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.15.4 on 2026-12-01 (PR #26, `43f00ab`, tag `agent-models--v1.15.4`). Deviations: 1 change after approval, recorded with its cause under `Plan changes` below (with the review records). Owner checks: not reported back one by one. (Before: APPROVED 2026-12-01 (the owner); in review.) Scope: `plugins/agent-models/` (`hooks/prompts.ts`, `hooks/notes.ts`,
> version 1.15.4, a test, the comments that name the plans moved to `research/`), `research/module_tests.md`,
> `research/module_marketplace.md`, `todo/README.md`. Parent: the mod at `44427f5` (1.15.3 and the plans promoted, PR #25).

## Plan changes

> Epoch 1 · approved 2026-12-01 · by owner · state: closed

  (The owner: "yes, do 4–6" (2026-12-01); this is 6, the follow-up named in the 1.15.0 work.)

  Change 1 (2026-12-01, the coai plan review, proceed, 5 findings): no `Get-Command`: WIN_NODE walks PATH itself and takes only
  absolute folders (`C:\…` or `\\server\…`), so `.` and other relative entries (the session's folder) are never searched; the check
  has a 5 s timeout (the engine's run ends it) and a failed or empty check is no node for the process; the Windows CI job runs the
  real WIN_NODE text against a decoy `node.exe` in the current folder (`tools/win-snippets.test.mjs`). Declined: "PowerShell is
  started by name" (`powershellPath` is the full path under `SystemRoot`) and the copy proof (the mod's home is this repo).
  (Built: the printed union of one type-baseline message changed order when `prompts.ts` began to import `platform.ts`; the entry's
  text was replaced, its count unchanged.)

  (The code reviews, a record: coai proceed — accepted skipping the session's own folder and what is under it also as an absolute
  PATH entry, and keeping a failed check for the process; declined the ledger form twice (the plan checker passes it) and the test's
  cast (the mod's fake-engine pattern). Opus: the thrown check kept (a hanging UNC folder costs 5 s once), the test also refuses
  `\project` and `C:project`; the same name lookup of `claude` (the account read, the status line) is a follow-up in `todo/README.md`.)

## Goal

The `messages` list reads the session log with `node -e <script>` (`hooks/prompts.ts`, `logPrompts`), started by its name. On
Windows a program started by its name is looked for in the current folder before `PATH` (`CreateProcess`), so a `node.exe` in
the project folder of the session would run in place of the real one, with the session's rights. On Linux and macOS a name is
looked for on `PATH` only.

## Design

- On Windows the mod finds `node.exe` once per process with PowerShell's `Get-Command node.exe -CommandType Application`, which
  looks on `PATH` only (never the current folder), and keeps its full path; it starts `node` by that path. The path must be
  rooted and end in `\node.exe`; else, or when none is found or the check fails, the list reads the transcript, as it does today
  when `node` is not there. Linux and macOS: `node` by name, unchanged.
- The mod's code comments that name `todo/PLAN_agent_models_<x>.md` of the plans moved to `research/` in PR #25 name
  `research/` (a mod change needs its version, so they wait for this one).
- Version 1.15.4: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `Windows: the messages list runs node by its full path`.

## Tests

- **N1** Windows: the run gets the full path from the check (once per process: a second read runs no second check); a path that
  is not rooted, not `node.exe`, or no answer: no run (the transcript road). Linux: `node`, no check.
- **WIN_NODE** (Windows CI): the first absolute PATH folder with `node.exe`; a decoy in the current folder, `.` and relative entries
  are never taken.
- The viewer tests H6/H7 (Linux) stay as they are.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; this plan moved
to `research/` as IMPLEMENTED.
