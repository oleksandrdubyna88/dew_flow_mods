# PLAN — agent-models mod 1.15.0: native Windows — the restart, the auto restart, the keys and the shared folder

> Status: **DRAFT 2026-12-01; for review.** Scope: `plugins/agent-models/` (`hooks/platform.ts` new, `hooks/procs.ts` new,
> `hooks/restart.tsx`, `hooks/auto-restart.tsx`, `hooks/keys.tsx`, `hooks/keys-store.ts`, `hooks/keys-rules.ts`, `hooks/register.tsx`,
> `bin/claude-run.ps1` new, `bin/claude-run-setup.ps1` new, `hooks/notes.ts`, version 1.15.0, the mod's tests), `tools/` (the
> PowerShell starter and set-up tests), `.github/workflows/ci.yml` (a Windows job), `README.md`, `research/module_tests.md`,
> `research/module_marketplace.md`, `todo/README.md`. Parent: the mod at `3386c92` (1.14.0). The owner allowed building, merging
> and deploying autonomously (2026-11-30); a merge waits while a promotion waits (it tags only main's tip).

## Plan changes

> Epoch 1 · draft 2026-12-01 · state: open

  (First draft.)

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
  `$.session.machine().sysname === 'Windows_NT'`; asked once per process.
- `homeOf($)`: `HOME`, else (Windows) `USERPROFILE`. Paths are joined with `/` (the engine's fs takes them on Windows); a path
  shown to the person is shown with `\` on Windows.
- `runtimeDir($)`: Linux as today; Windows `%LOCALAPPDATA%\agent-models` (the starter uses the same).

### B. Process facts (`hooks/procs.ts`, new)

One place answers "this pid's parent and start" and "this pid's children (pid, start, command line)":
- **Linux:** `/proc/<pid>/stat` and `ps -ww --ppid`, as today (moved here, unchanged).
- **Windows:** one `powershell.exe -NoProfile -NonInteractive -Command <fixed script>` with the pid in an environment variable
  (`AM_PID`; never in the script text), 15 s timeout: `Get-CimInstance Win32_Process` for the process (`ParentProcessId`,
  `CreationDate` as UTC ticks) or for its children (`ProcessId`, `CreationDate`, `CommandLine`), printed as one JSON line. A
  failed or slow call is "not known" (busy, as on Linux).
- The start time is an opaque string per platform (`/proc` field 22, or the ticks); entries compare it only for equality.

### C. The restart on Windows

- **The starter `bin/claude-run.ps1`** (Windows PowerShell 5.1 and PowerShell 7), the same contract as `claude-run.sh`:
  `AGENT_MODELS_RUN` (random hex), `AGENT_MODELS_RUN_PID` (`$PID`), `AGENT_MODELS_RESUMED`, `AGENT_MODELS_PREV_RUN`; the
  marker `%LOCALAPPDATA%\agent-models\restart\<run>.json`, fresh for 2 minutes; it goes to the marker's folder; the allow-list
  of arguments (relative paths made full against the launch folder); `--resume <id>`, or plain when the session had no turn; a
  resume that fails within 5 s stops; it refuses to run itself; `claude-run claude-as <label>` keeps the first command. The real
  `claude` is `Get-Command claude -CommandType Application` (never a function or alias of the same name). The variables are set
  for the child only and removed after.
- **The starter check** in the mod: the parent of `CLAUDE_PID` (B) is `AGENT_MODELS_RUN_PID`.
- **The set-up `bin/claude-run-setup.ps1 <profile> <claude-run.ps1>`**: the same rules as `claude-run-setup.sh` — all checks
  first; a marked block (`# >>> agent-models claude-run (the restart button) >>>` … `# <<< agent-models claude-run <<<`) with
  `function claude { & '<path>' @args }` and `function claude-run { & '<path>' @args }`; a new block added, an old block with
  another path replaced (temp file and move), a first backup `<profile>.agent-models-backup`; an unclosed block refused; it
  prints `added`, `updated` or `already`. The profile is `$PROFILE.CurrentUserAllHosts` of Windows PowerShell
  (`Documents\WindowsPowerShell\profile.ps1`), and of PowerShell 7 too when `pwsh` is found (`Documents\PowerShell\profile.ps1`).
- **The execution policy:** a profile and the starter run only when the user's policy allows scripts. The set-up never changes
  the policy; when `Get-ExecutionPolicy` is `Restricted` or `AllSigned`, it says so and gives the one line
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` to run by hand.
- **The `restart ▾` list on Windows:** `set up: add claude-run to the PowerShell profile`, `copy the PowerShell line (to run
  in PowerShell)`, and the policy note when it applies. The copied line runs the set-up script from the marketplace copy
  (`%USERPROFILE%\.claude\plugins\marketplaces\dew-flow-mods\plugins\agent-models\bin`), each value single-quoted for PowerShell.
- **The restart mark on Windows:** the newest version folder in `%USERPROFILE%\.local\share\claude\versions` newer than the
  loaded Claude; the mod's installed record as on Linux.

### D. The auto restart on Windows

The checks of 1.13.3 stay; the process check (B) reads the children of `claude.exe`: a child whose command line holds
`shell-snapshots` (Git Bash commands), or any `bash.exe`, `sh.exe`, `powershell.exe`, `pwsh.exe` or `cmd.exe` child, is a
command that may be running in the background: busy. The pids a Bash, PowerShell or Monitor call left are followed as on
Linux. A failed check is busy.

### E. The keys on Windows

- The personal folder: `%USERPROFILE%\.config\claude-tokens\keys.json` (the same place under the home folder).
- Liveness: this user's session on this host by its pid and start time (B); the host = the machine GUID
  (`HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid`, read in the same PowerShell call) — never removed because of another
  user's or host's pid, as in 1.14.0.
- **The shared folder on Windows** is `%ProgramData%\claude-keys` (`C:\ProgramData\claude-keys`). The owner sets it up: the
  folder and `state\` with an inherited ACL that gives the users' group Modify (`icacls`, the README gives the lines).
  A shared write is one PowerShell call with the text on stdin: a temp file in `state\`, then `Move-Item -Force` over the old
  one (the file takes the folder's inherited ACL); a remove is `Remove-Item`. The usability check and the rules of 1.14.0
  (the lease, the cap 3 then 6, the order, the labels) are the same.

### F. The rest

- **The guard** matches `\` as well as `/` in the folder patterns (`.config\claude-tokens`, `ProgramData\claude-keys`), and
  guards the PowerShell tool like Bash.
- **`/keys-sync` on Windows** runs `claude-keys-sync.sh` with Git Bash's `bash.exe` when `bash`, `creds` and `jq` are found;
  else it names what is missing. The shared target is `%ProgramData%\claude-keys`.
- **CI:** a job `mods · windows` on `windows-latest` runs the PowerShell starter and set-up tests (`tools/claude-run-ps1.test.mjs`)
  with a fake `claude.exe` (a `.cmd`) on PATH; the real `claude` is never reached.
- Version 1.15.0: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `Windows: restart (PowerShell starter), auto restart, keys and
  the shared folder C:\ProgramData\claude-keys`.

## Tests

- **W1** platform: Windows by `info().platform`, else by `machine().sysname`; the home from `USERPROFILE`; the runtime folder.
- **W2** process facts: the Linux path unchanged; the Windows path parses the PowerShell JSON (one process, children, none); the pid
  travels in the environment, never in the script; a failed call is not known.
- **W3** the restart on Windows: the starter check by the parent pid; the marker under `%LOCALAPPDATA%`; the list's rows; the copied
  line quotes each value; the policy note; the mark from the newest version folder.
- **W4** the auto restart on Windows: a snapshot command child, a `powershell.exe` child and a failed check each hold it; an MCP
  server child does not.
- **W5** the keys on Windows: liveness by ticks; the shared folder path; the write and remove calls; the guard with `\`.
- **S2** (tools, Windows CI) `claude-run.ps1`: no marker → one start and the child's code; a marker → `--resume` in its folder
  with the allowed arguments; a stale or emptied marker; a fast failed resume stops; PREV_RUN and RESUMED; it refuses itself.
- **U5** (tools, Windows CI) `claude-run-setup.ps1`: added / already / updated, the backup, an unclosed block refused, a read-only
  profile refused.
- The Linux tests stay green.

## Owner checks (after the release, on Windows)

1. `restart ▾` → `set up` adds the block to the PowerShell profile; a new PowerShell window; `claude`; `restart` brings the
   session back (`restored`).
2. `auto on`: a newer Claude installed → `auto in 1 minute`, then the restart; a running background command holds it.
3. Keys: `login ▾` shows the folder row; with `C:\ProgramData\claude-keys` set up, two Windows users see the same counts.

## Definition of done

The tests GREEN in CI (Linux and Windows); the reviews resolved; the PR merged on green checks; the promotion approved by the
owner; the owner checks recorded; this plan moved to `research/` as IMPLEMENTED.
