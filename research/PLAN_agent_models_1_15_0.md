# PLAN — agent-models mod 1.15.0: native Windows — the restart, the auto restart, the keys and the shared folder

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.15.0 on 2026-12-01 (PR #21, `d4f32cb`, tag `agent-models--v1.15.0`). Deviations: 2 changes after approval, each recorded with its cause under `Plan changes` below (with the review records). Owner checks: not reported back one by one. (Before: APPROVED 2026-12-01 (epoch 1, by reviewers: the coai plan round and the Opus plan review); built, in review (PR #21).) Scope: `plugins/agent-models/` (`hooks/platform.ts` new, `hooks/procs.ts` new,
> `hooks/restart.tsx`, `hooks/auto-restart.tsx`, `hooks/keys.tsx`, `hooks/keys-store.ts`, `hooks/keys-rules.ts`, `hooks/register.tsx`,
> `bin/claude-run.ps1` new, `bin/claude-run-setup.ps1` new, `bin/claude-keys-sync.ps1` new, `hooks/notes.ts`, version 1.15.0, the mod's tests), `tools/` (the
> PowerShell starter and set-up tests), `.github/workflows/ci.yml` (a Windows job), `README.md`, `research/module_tests.md`,
> `research/module_marketplace.md`, `todo/README.md`. Parent: the mod at `3386c92` (1.14.0). The owner allowed building, merging
> and deploying autonomously (2026-11-30); a merge waits while a promotion waits (it tags only main's tip).

## Plan changes

> Epoch 1 · approved 2026-12-01 · by reviewers · state: closed

  (The coai plan round (proceed, 5 findings): accepted the apostrophe in a profile path, an explicit Git Bash (never the WSL
  `bash.exe`) and the sync script in scope, null process fields, and an owner check on Windows before the click; declined the
  copy proof (the mod's home is this repo since 1.6.0). The Opus plan review (5 blockers, all accepted, most confirmed on the
  owner's Windows, read-only): the check's own `powershell.exe` is left out and `cmd.exe` children (MCP servers) do not hold the
  auto restart; scripts run with `-ExecutionPolicy Bypass -File` and no profile block is written while the policy blocks
  profiles (the owner's is Undefined, so Restricted); the shared folder's ACL is the owner's group only (ProgramData lets every
  user read by default) and the mod checks it; absolute paths for `powershell.exe`; `USERNAME` on Windows. Also accepted: the
  children's age from their creation time, lease-only liveness on Windows (no process call per entry), `[IO.File]::Replace` for
  the shared write, the Claude version from `claude.exe --version` when the file changes, `USERPROFILE` first, the starter with
  Push-Location and try/finally and `claude.exe` only, UTF-8 reads and a UTF-8 BOM profile, each host's own `$PROFILE`, a
  case-blind guard with Windows roots, a real `.exe` fake in CI under both shells, a 5.1 random source. Facts seen: no Git and
  no `creds` on the owner's Windows, `bash.exe` on PATH is WSL's, `pwsh` is a store stub, the profile is in OneDrive.)

  Change 1 (2026-12-01, the owner, after trying 1.13.3: "auto on/off must be inside the restart menu, like login or last
  answer: I press it, it opens, there are 2 buttons — restart now, and auto mode on/off"): `restart` is always a list
  (`restart ▾`, ▴ open; the mark `restart ↑ <v> ▾`). With the starter it holds `restart now` and the auto row
  (`auto: off` / `● auto: on`, as the login list's auto row); without the starter the set-up rows, as before. The separate
  `auto` button leaves the account row. Test U6.

  Change 2 (2026-12-01, the code reviews: the coai code round and the Opus code review; a second change, so a full re-review of
  the plan and the code follows before the merge): a failed Win32_Process query ends the call (never an empty list, so busy);
  the shared folder's rights by an allow-list (Administrators, SYSTEM, CREATOR OWNER and the user's own groups) on the folder,
  `state` and `keys.json`, an empty answer refused, the README's `icacls` by SID; PowerShell 7 only by its install path; every
  PowerShell call in UTF-8 both ways (a Cyrillic or OneDrive profile path, non-ASCII stdin); the policy without the call's own
  Bypass; a failed platform question never kept as "not Windows" (the environment's `OS` decides meanwhile); the curly quotes
  doubled in PowerShell words; the set-up reads a UTF-16 profile by its byte order mark; the starter's ids end with `\z` and its
  variables get their earlier values back; a Windows CI test runs the five fixed scripts for real (`tools/win-snippets.test.mjs`).
  Declined: the fixture cast, the fixture's length and the catalogue's counts (the repo's standing patterns); 8.3 short names
  and backtick escapes in the guard (a best-effort fence, as on Linux); the 5.1 policy also deciding the pwsh profile (noted).

  The full re-review of Change 2 (the coai code round 2, proceed): the allow-list keeps only Administrators, SYSTEM, CREATOR
  OWNER, this user and this user's account groups (`S-1-5-21-…`, never Domain Users/Guests/Computers), so a broad group the user is
  in (Users, Everyone, INTERACTIVE) never passes — seen on the owner's ProgramData; a failed platform question falls back to the
  environment, then to this mod's own folder (a drive letter is Windows), never to a guess of Linux; a personal sync clears
  `CLAUDE_KEYS_OUT`; a failed `claude.exe --version` is asked again; copy refuses when no profile was found; the test's `pwsh`
  probe has a timeout. Declined again: the fixture cast and length. The Opus re-review (2 blockers, both fixed): the account
  groups need a number of 1000 or more (never Domain Users); the owner is checked for the folder and `state` only, so a
  `keys.json` a user synced keeps the folder usable; also the agents' message names `restart now`, and with no policy set a
  Windows server reads as RemoteSigned. Not this version's: `prompts.ts` starts `node` by name (from before; on Windows a
  `node.exe` in the project folder could answer first) — a follow-up. The Windows CI job then showed that Windows PowerShell 5.1
  cannot load its own modules (`Get-Acl`, `Get-ExecutionPolicy`) under PowerShell 7's `PSModulePath` (a runner, or Claude started
  from pwsh): every 5.1 call now gets 5.1's own module path.)

## Goal (the owner's words, 2026-12-01, translated from Russian)

"Add Windows support after the releases of 1.14.0 and 1.13.3." Asked for the scope, the owner chose **"Everything on
Windows"**: the restart with a PowerShell starter (the `restart ▾` list sets it up, or copies the lines with an instruction),
plus the auto restart's background-job check, the key session counts and the shared keys folder on native Windows. Earlier
(2026-12-01): "or in the drop-down a button — copy the bash script (PowerShell for Windows) — and an instruction what to do".

## What is Linux-only today (the inventory)

| Part | Linux-only piece | File |
|---|---|---|
| Starter check, auto restart | parent pid and start time from `/proc/<pid>/stat`; children by `ps --ppid` | `restart.tsx`, `auto-restart.tsx`, `keys-store.ts` |
| Restart | the starter is `bash` (`claude-run.sh`); the marker in `$XDG_RUNTIME_DIR` or `~/.cache`; the set-up edits `~/.bashrc` | `restart.tsx`, `bin/` |
| Restart mark | the launcher version by `readlink -f ~/.local/bin/claude` (a link on Linux) | `restart.tsx` |
| Keys | `HOME`; liveness by `/proc`; the host by `/etc/machine-id` and `readlink /proc/self/ns/pid` | `keys-store.ts` |
| Shared folder | `/home/claude-keys`; writes by `sh` (`umask`, `chmod`, `mv`); removes by `rm` | `keys-store.ts` |
| Guard | path patterns with `/` only; the PowerShell tool not guarded | `keys.tsx` |
| `/keys-sync` | a `bash` script with `creds` and `jq` | `register.tsx`, `bin/` |

Facts seen on the owner's machine (read-only, 2026-12-01): `%USERPROFILE%\.local\bin\claude.exe` is a real file (no link); the
versions are folders in `%USERPROFILE%\.local\share\claude\versions` (`2.1.310`, `2.1.331`); Windows PowerShell 5.1 is there;
`Get-CimInstance Win32_Process` answers a process's parent and creation time.

## Design

### A. The platform (`hooks/platform.ts`, new)

- `isWindows($)`: `$.session.info().platform === 'windows'` (cast: absent from the pinned 2.1.330 types), else
  `$.session.machine().sysname === 'Windows_NT'`, else (not kept) the environment's `OS`, else this mod's own folder (a drive
  letter is Windows); an answer is kept per process (Change 2).
- `homeOf($)`: Windows `USERPROFILE` first (Git Bash may set `HOME=/c/Users/x`), else `HOME`; Linux `HOME` as today.
- `userOf($)`: Windows `USERDOMAIN\USERNAME` (made safe for a file name); Linux `USER`/`LOGNAME` as today.
- `runtimeDir($)`: Linux as today; Windows `%LOCALAPPDATA%\agent-models` (the starter uses the same).
- `POWERSHELL` = `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` (absolute: never a `powershell.exe` found in
  the project folder). Every mod call: `-NoProfile -NonInteractive -ExecutionPolicy Bypass`, a fixed script, data in environment
  variables or on stdin, never in the script text; 15 s timeout.
- Paths are joined with `/` for the engine's fs; a path shown to the person uses `\` on Windows (`restoredNote` too).

### B. Process facts (`hooks/procs.ts`, new)

- **Linux:** `/proc/<pid>/stat` and `ps -ww --ppid`, moved here unchanged (the Linux tests stay as they are).
- **Windows:** one PowerShell call (A) answers in one JSON line: the process (`ParentProcessId`, `CreationDate` as UTC ticks) or its
  children (`ProcessId`, `CreationDate`, `CommandLine`, `Name`), plus the call's own `$PID`. A process that exits meanwhile or a
  field that is null gives `null` in the JSON, never a broken line. Children older than the parent are left out (Windows does
  not reparent: a reused parent pid). The call's own process is left out. Any failure is "not known" (busy).

### C. The restart on Windows

- **The starter `bin/claude-run.ps1`** (Windows PowerShell 5.1 and PowerShell 7; no `param()`, so `-p`/`-r` stay in `$args`):
  the contract of `claude-run.sh`: `AGENT_MODELS_RUN` (16 hex from `RNGCryptoServiceProvider`), `AGENT_MODELS_RUN_PID` (`$PID`),
  `AGENT_MODELS_RESUMED`, `AGENT_MODELS_PREV_RUN`; the marker `%LOCALAPPDATA%\agent-models\restart\<run>.json` read with
  `[IO.File]::ReadAllText` (UTF-8), fresh for 2 minutes; Push-Location to the marker's folder and Pop-Location in `finally`;
  the environment variables set before and removed in `finally` (the starter runs in the person's own shell); the allow-list of
  arguments (relative paths full against the launch folder); `--resume <id>`, or plain when the session had no turn; a resume
  that fails within 5 s stops; it refuses to run itself. The real Claude is `claude.exe` (`Get-Command claude.exe -CommandType
  Application`); a `claude.cmd` (npm) is refused with the reason (a `cmd.exe` between them breaks the parent check). Known limit of
  5.1, written in the README: it drops empty arguments and does not escape an inner `"`.
- **The starter check** in the mod: the parent of `CLAUDE_PID` (B) is `AGENT_MODELS_RUN_PID` (the shell that ran the starter).
- **The set-up `bin/claude-run-setup.ps1 <profile> <claude-run.ps1>`**, run as `powershell.exe -NoProfile -ExecutionPolicy Bypass
  -File …`: the rules of `claude-run-setup.sh` (all checks first; the marked block with `function claude { & '<path>' @args }` and
  `function claude-run { & '<path>' @args }`, each `'` in the path doubled; added, replaced by a temp file and a move, a first
  backup, an unclosed block refused; `added` / `updated` / `already`); the profile written as UTF-8 with BOM. The profiles are each
  host's own `$PROFILE.CurrentUserAllHosts` (asked of Windows PowerShell, and of `pwsh` only when it really runs: OneDrive may
  hold Documents).
- **The execution policy:** the set-up reads each host's effective policy (`Get-ExecutionPolicy`, and `-List` for
  MachinePolicy/UserPolicy). When it blocks the profile (`Restricted`, `AllSigned`), no block is written and it says why: set by
  Group Policy (nothing to do here), or the one line `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` to run by hand. The mod
  never changes the policy.
- **The `restart ▾` list on Windows:** `set up: add claude-run to the PowerShell profile`, `copy the PowerShell line (to run in
  PowerShell)` (the same `powershell.exe -NoProfile -ExecutionPolicy Bypass -File '<setup.ps1>' '<profile>' '<claude-run.ps1>'`, each
  value single-quoted with `''`), and the policy note when it applies. The scripts come from the marketplace copy
  (`%USERPROFILE%\.claude\plugins\marketplaces\dew-flow-mods\plugins\agent-models\bin`).
- **The restart mark on Windows:** when `%USERPROFILE%\.local\bin\claude.exe` changes (its size and time, read each minute), the mod
  runs `claude.exe --version` once (10 s) and compares it with the loaded Claude; the mod's installed record as on Linux.

### D. The auto restart on Windows

The checks of 1.13.3 stay. The process check (B) reads the children of `claude.exe`, without the check's own process and without
children older than `claude.exe`: a child whose command line holds `shell-snapshots`, or a `bash.exe`, `sh.exe`,
`powershell.exe` or `pwsh.exe` child, is a command that may be running in the background: busy. `cmd.exe` children are not
(Windows MCP servers start as `cmd /c npx …`). The pids a Bash, PowerShell or Monitor call left are followed by their creation
time after the call's start (B gives it as an age). A failed check is busy.

### E. The keys on Windows

- The personal folder: `%USERPROFILE%\.config\claude-tokens\keys.json`.
- **Liveness on Windows is by the lease only** (the `at` under 3 minutes, renewed each minute while fresh), for every entry, this
  user's too: no process call per entry. A crashed session of this user stops counting within 3 minutes.
- **The shared folder on Windows** is `%ProgramData%\claude-keys`. The owner sets it up (the README gives the lines): a dedicated
  local group; `icacls` with `/inheritance:r`, the group Modify, Administrators and SYSTEM Full, nobody else; `state\` inside.
  **The usability check** also reads the rights of the folder, `state` and `keys.json` (one PowerShell call): every allow entry
  must be Administrators, SYSTEM, CREATOR OWNER, this user, or one of this user's account groups (`S-1-5-21-…`, number 1000 or
  more; never Users, Everyone, Authenticated Users, INTERACTIVE, Domain Users); the folder and `state` must be owned by
  Administrators or SYSTEM (`keys.json` is made by whoever syncs); else the shared row is dim with the reason (Change 2).
- **A shared write on Windows:** one PowerShell call with the text on stdin: `[IO.File]::WriteAllText` to a temp file in `state\`
  (it takes the folder's inherited ACL), then `[IO.File]::Replace` over the old file (one step; `Move` when there is none). A remove
  is `[IO.File]::Delete`. The error words that mean "cannot be used" include Windows' (`Access to the path`, `Could not find a part
  of the path`). The rules of 1.14.0 (the cap 3 then 6, the order, the labels) are the same.
- Cloned machines share a MachineGuid: not used (the lease does not need a host on Windows).

### F. The rest

- **The guard** is case-blind on Windows paths, matches `\` as well as `/` (`.config\claude-tokens`, `ProgramData\claude-keys`),
  refuses a Grep or Glob over `C:\`, `C:\Users\<u>`, `C:\ProgramData`, and guards the PowerShell tool like Bash.
- **`/keys-sync` on Windows** is `bin/claude-keys-sync.ps1` (no Git Bash, no `jq`: `ConvertFrom-Json`): `creds` must be on PATH,
  else it says so and how to copy `keys.json` by hand; the vault key stays in the personal folder; the shared target keeps the
  folder's ACL; it names the folder it wrote. Never the WSL `bash.exe`.
- **CI:** a job `mods · windows` on `windows-latest` runs `tools/claude-run-ps1.test.mjs` under `powershell.exe` and `pwsh`, with a
  fake `claude.exe` built by `Add-Type -OutputType ConsoleApplication` (a real process: the parent check and the argument passing
  are those of an exe); the real `claude` is never reached.
- **Before the click:** the owner may try the branch on Windows (`claude --plugin-dir <branch>\plugins\agent-models`) and record it;
  the promotion waits for the owner either way.
- Version 1.15.0: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `Windows: restart (PowerShell starter), auto restart, keys and
  the shared folder C:\ProgramData\claude-keys`.

## Tests

- **W1** platform: Windows by `info().platform`, else `machine().sysname`, else Linux; `USERPROFILE` before `HOME`; `USERDOMAIN\USERNAME`;
  the runtime folder; the absolute `powershell.exe`.
- **W2** process facts: the Linux path unchanged; the Windows JSON (one process, children, none, a null field); the check's own pid
  and older children left out; the pid in the environment, never in the script; a failed call is not known.
- **W3** the restart on Windows: the starter check; the marker under `%LOCALAPPDATA%`; the list's rows; the copied line with `''`;
  the policy note (Restricted, Group Policy); the mark from `claude.exe --version` only after the file changed.
- **W4** the auto restart on Windows: a snapshot child, a `powershell.exe` child and a failed check each hold it; a `cmd.exe` (MCP)
  child and the check's own process do not.
- **W5** the keys on Windows: lease-only liveness; the shared folder path; the ACL check (Users or Everyone → dim, owner not
  Administrators → dim); the write and remove calls; the guard with `\`, case-blind, the Windows roots, the PowerShell tool.
- **S2** (tools, Windows CI, both shells) `claude-run.ps1`: no marker → one start and the child's code; a marker → `--resume` in its
  folder with the allowed arguments; a stale or emptied marker; a fast failed resume stops; PREV_RUN and RESUMED; the shell's folder
  and environment unchanged after; a Cyrillic folder in the marker; it refuses itself and a `claude.cmd`.
- **U5** (tools, Windows CI, both shells) `claude-run-setup.ps1`: added / already / updated, an apostrophe in the path, the backup, an
  unclosed block refused, a read-only profile refused, a Restricted policy writes nothing and says why.
- **K26** (tools, Windows CI) `claude-keys-sync.ps1` with a fake `creds`: the personal file, the shared target, no `creds` → the reason.
- The Linux tests stay green.

## Owner checks (after the release, on Windows)

1. `restart ▾` → `set up` adds the block to the PowerShell profile; a new PowerShell window; `claude`; `restart` brings the
   session back (`restored`).
2. `auto on`: a newer Claude installed → `auto in 1 minute`, then the restart; a running background command holds it.
3. Keys: `login ▾` shows the folder row; with `C:\ProgramData\claude-keys` set up, two Windows users see the same counts.

## Definition of done

The tests GREEN in CI (Linux and Windows); the reviews resolved; the PR merged on green checks; the promotion approved by the
owner; the owner checks recorded; this plan moved to `research/` as IMPLEMENTED.
