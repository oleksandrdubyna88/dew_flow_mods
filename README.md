# dew_flow_mods

Claude Code mods of the dew_flow family, served as a plugin marketplace.

## Install

```bash
claude plugin marketplace add https://github.com/oleksandrdubyna88/dew_flow_mods.git#release
claude plugin install agent-models@dew-flow-mods
```

## agent-models

A row above the prompt: each running subagent with its model, the signed-in account with its limits (the 5-hour and the
weekly reset times), a login button, the session's tasks list (kept on disk for each session, so a resume after a PC restart shows it; a
note goes away only when you delete, apply or put it in the prompt box; its `tasks (n) ▾` button opens the list and a second press
closes it, `▴` while it is open, 1.20.1), a pin under each text answer of Claude, a `messages ▾`
button (1.19.0) whose menu opens the messages of this session `from the start` (paged, the first message first) or `from the end` (a list of
the last three questions, newest first, then the pinned answers; each a press away from its place in the transcript; only in the fullscreen
view: elsewhere the item is dim and says `jumps to an answer need the fullscreen view`), a `wake ▾` button, and a `restart` button. While the menu, the messages or the list is open the
button reads `messages ▴`, and a press on it closes whichever is open. The two items stay under the row while the messages or the list is
open (1.19.2): the open one is marked `● ` (and bold), and a press on the other one switches to it.

The wake (1.12.0) is on when a session starts. After one hour with no turn and no prompt it sends `проверь, что все начатое
делается как нужно и продолжай автономно все что можешь`. A running turn is not quiet. A `-p` run has no wake.

`wake ▾` (1.18.0) opens a list of the wake prompts of this session (kept on disk per session, like the tasks):
- `● wake: on` / `wake: off`: the toggle that the button's press was before, with the time to the next wake;
- the default prompt (the text above): `⏸`/`▶` pauses and plays it; it cannot be edited, moved or deleted;
- your own prompts (up to 20, 4000 characters each): `⏸`/`▶` pause and play, `edit`, `↑`, `↓`, `delete`, and an add field.
- global prompts (1.20.0), below your own: a `global` button on each of your own prompts makes it global, shared by every session of this
  OS user (its own `$.store`; on AI1 and AI2 each user has its own list; another machine or another OS user has none). A global row shows
  `global · ` before its text and a `global ▾` button that opens a small list under the row: `on in all sessions` (the prompt is then active
  in every session now and in every session started later) and `make local` (it comes back into this session's list, its state kept, and
  the other sessions lose it). Until `on in all sessions` is pressed, a global prompt shows in the other sessions as paused: `▶` there plays it
  in that session only, and `⏸` pauses it there only. A global row also has `edit` (the new text is everyone's), `↑`, `↓` (the order among the
  global prompts) and `delete` (gone from every session). Up to 20 global prompts, beside your 20 per session.
A global prompt lives in one shared store key, and `$.store` has no compare-and-set: the mod reads the key back after a write and redoes the
change once, which narrows a lost write but cannot rule it out. When two sessions change the global prompts within the same instant (B reads,
A writes and reads back, B's write lands), A's change can be lost; then change it again. An open list reads the global prompts again every
2 s, so another session's change (`on in all sessions`, an edit, a new prompt) shows without reopening it.
Pressing `global` on a prompt whose exact text is already a global prompt reuses that one (no second copy). If the global prompts cannot be read
at a wake, it sends your own prompts only and says so in a message. If another session deletes a global prompt while you edit it, your text goes
to the add field.
A wake sends all active prompts in list order, the default first, then your own, then the global ones, joined with a blank line, as ONE
message (one turn); a text that two prompts share is sent once. With every prompt paused it sends nothing (the list says so) and the timer goes on. The wake's texts
are not listed as your questions in the `last answer` list.

Your own prompts are kept on disk per session: after a restart of the PC they are back when you resume that session (`claude --resume`); a
NEW session starts with the default prompt only. A global prompt is also in new sessions (paused there until `on in all sessions` or a `▶`).

### Messages at the top right (1.13.2)

Short messages over the transcript's top right corner, 15 s each (a click takes one off), never in a `-p` run:
- the first session after an update: `agent-models updated <old> → <new>` and one line per version;
- a newer Claude Code or mod installed but not loaded: `… is installed — press restart to load it`;
- the wake: when it turns itself on at the start, and each time it sends;
- the key: the first key of a session, a pick, a switch at a limit, the normal login when no key has room;
- the automatic restart (1.13.3): one minute before it, and when it did not load the new version.

### Restart (1.13.0)

The `restart` button ends the session and starts it again on the same session (`--resume`), in the same folder. The tasks,
the key choice and the wake choice come back; the pins do not. It needs the starter `bin/claude-run.sh` as `claude`.

Set up once (1.13.1): while Claude was not started through the starter, the button reads `restart ▾`. Its list has:
- `set up: add claude-run to ~/.bashrc` (`~/.zshrc` for zsh): one press adds a marked block with the aliases `claude` and
  `claude-run` (a backup `<file>.agent-models-backup` first; a second press changes nothing; an old block is replaced);
- `copy the lines`: the same setup as one command line on the clipboard, to paste into a terminal and run.

Then open a new terminal and start `claude`. After a restart, a message at the top right says `restart: session <id> restored
in <folder>`. (`claude-run claude-as <label> …` starts with a long-lived key.) Windows
(PowerShell) is not supported yet. While a
turn runs, a press waits for the next press; with running subagents, a second press within 10 s is needed. Background shell jobs of the session (`run_in_background`) end
with the restart, with no question: start long jobs detached (for example `systemd-run --user`). When a newer Claude
Code or a newer version of this mod is installed, the button says `restart ↑ <version>`. Linux and WSL only (it reads `/proc`).

### Windows (1.15.0)

The mod works in Claude Code on native Windows too.

- **Restart.** On Windows the `restart ▾` list offers `set up: add claude-run to the PowerShell profile` and `copy the PowerShell
  line`. Set-up adds a marked block with the functions `claude` and `claude-run` to each PowerShell's own profile
  (`$PROFILE.CurrentUserAllHosts`; Documents may be in OneDrive). Then open a new PowerShell window and start `claude`.
  - PowerShell runs no profile while scripts are off. Windows' default for every scope is `Undefined`, which means
    `Restricted`. The set-up then writes nothing and says so. Run once:
    ```
    Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
    ```
    The mod never changes the policy. When Group Policy sets it, the set-up says that too.
  - The starter needs `claude.exe` (the native installer). A `claude.cmd` from npm is refused, because `cmd.exe` between them
    breaks the check that the starter started this Claude.
  - Windows PowerShell 5.1 drops empty arguments and does not escape a `"` inside an argument (for example, inline JSON for
    `--mcp-config`); use a file path there.
- **Auto restart.** It works as on Linux. A `bash`, `sh`, `powershell` or `pwsh` child of `claude.exe` holds it; a `cmd.exe`
  child (an MCP server) does not.
- **Keys.** The personal folder is `%USERPROFILE%\.config\claude-tokens`. On Windows every session on a key counts while it
  renews its entry (each minute; 3 minutes of lease).
- **The shared keys folder** on Windows is `C:\ProgramData\claude-keys`. By default ProgramData lets every local user read
  what is in it, so the owner sets the rights once, in an administrator PowerShell (`claude-keys` is the group of the users who
  share the keys):
  ```
  New-LocalGroup claude-keys; Add-LocalGroupMember claude-keys -Member <user>     # for each user; then log in again
  New-Item -ItemType Directory C:\ProgramData\claude-keys\state -Force
  icacls C:\ProgramData\claude-keys /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "claude-keys:(OI)(CI)M"
  icacls C:\ProgramData\claude-keys /setowner "*S-1-5-32-544" /T      # SIDs: Administrators, SYSTEM (any Windows language)
  ```
  The mod uses the folder only when Administrators (or SYSTEM) own it and its rights, and those of `state` and `keys.json`, let in only
  Administrators, SYSTEM and groups the user is in. Otherwise the folder row says why.
- **`/keys-sync`** on Windows runs `bin\claude-keys-sync.ps1`; it needs the `creds` CLI on PATH. Without it, copy `keys.json` by hand.

### Automatic restart (1.13.3)

With the starter, `restart ▾` opens a list (1.15.0): `restart now`, and `auto: off` / `● auto: on`; a press on the auto row
turns it over for every session of this OS user. With `auto on`, when a newer Claude Code or mod is installed, a session restarts by itself (the same restart as the button) only
when it is quiet at two minute checks in a row:
- no turn runs, and the last one ended 2 minutes ago or more;
- the engine's own list of background work is empty (background commands, subagents, monitors, workflows) and no wake-up,
  cron or `/loop` is scheduled;
- no agent or teammate is alive, no command shell of the session is running, the wake is not due within 10 minutes;
- the tasks view is closed with no typed note waiting, and the prompt box is empty (read last, right before the exit).

At the first quiet check it tells `restart: auto in 1 minute — … is installed; press auto to stop`. A restart that did not
load the new version (another `claude` on the PATH, another copy of the mod) is not tried again for that version. If the engine
does not send its list (a turn stopped by hand), it says that auto waits until the next answered turn. A countdown that was
told and then held (a draft, a new command) says why.

### Shared keys folder (1.14.0)

Several OS users can share the keys: the folder `/home/claude-keys` is used by default when its `keys.json` can be read and its
`state/` folder can be written; else the personal `~/.config/claude-tokens`, as before. The first row of the `login ▾` list says
which (`keys: shared /home/claude-keys`, or `keys: personal … (shared: <why not>)`); a press switches for this OS user.

The owner sets it up once (as root; `claude-keys` is the group of the users who share the keys):

```
groupadd claude-keys && usermod -aG claude-keys <user>     # for each user; then log in again
mkdir -p /home/claude-keys/state
chgrp -R claude-keys /home/claude-keys
chmod 2770 /home/claude-keys /home/claude-keys/state       # setgid, no sticky bit
```

Then `/keys-sync` (or a copy by hand) writes `/home/claude-keys/keys.json` as 0660 (the first sync fills the set-up folder). Every process of every group member can read
the tokens. Not on a Windows drive (`/mnt/c`: drvfs without `metadata` shows every file as 0777) and not in `/mnt/wsl` (cleared
at `wsl --shutdown`). The readings, probe marks and the sessions on each key are files in `state/`, written group-readable.

- **3 sessions per key** while any key has room; when none has room, up to **6** per key; none under 6: the normal login.
- **Under 5% left** (1.15.1): in `auto` a key with less than 5% left is left for another key at the next request, before it runs out.
- **Claude's own limit** (1.15.1): when your normal login is at its own 5-hour wall, Claude Code stops every prompt itself, even in a
  session on a key with room (it checks the logged-in account). A session on keys started with `claude-run` then restarts by itself
  on a key as its login (the starter reads the token from the keys file), says `restored on key …` and sends `продолжай автономно`.
  It waits while background work runs. A later `restart now` keeps the key login (1.15.2). Without the starter: start Claude as
  `claude-as <key>`. On Windows since 1.15.3. As with `claude-as`, the key's token is then in Claude's environment, so its own
  commands (Bash, MCP servers) inherit it.
- **A key login moves on** (1.15.2): on an organization login the engine's security mod hides the model requests from mods, so
  keys work there only as the login. Start Claude on a key with `claude-run --key <label>` (or `claude --key <label>` through the
  alias), or let the limit restart above put it on one. At that key's own limit the session restarts on another key (never the
  same one), says `restored on key …` and sends `продолжай автономно`. With the login list on `auto`, a key login under 5% left
  moves to a key with 5% or more when the session is quiet (no continue prompt). The session holds its key's place, so the cap
  of 3 (then 6) counts it. The limit is read from the transcript (the engine skips the mod's `classic` hooks on such logins).
  On Windows (1.15.3) the same with `claude -Key <label>` (also `--key`) through the PowerShell starter.
- The order: keys with no reading, then the most left; a tie goes to fewer sessions, then the file order.
- A session of another user or another WSL distribution counts while it renews its entry (every minute; 3 minutes of lease).
- After the update, restart the sessions still on 1.13 (their entries are in their own user's store); `auto on` (1.13.3) does it.

### Relogin on a key (1.16.0)

On an organization login Claude seats the organization's guard, which hides the model requests from this mod, so the in-place key
switch cannot work there (the list says so). A restart of the session with a key's token as its login does work, and 1.16.0 puts
it on a button. It needs the `claude-run` starter (the press restarts the session; the starter reads the token from the keys file, the
mod never sees it).

- **`relogin`** before each key row of the `login ▾` list: the session ends when it is idle and comes back (the same session, resumed)
  on that key as its login, saying `restored on key …`. The account row then reads `key login · <label> · <account>` with that
  key's reading (1.16.2: also when the mod sees the requests; a key's token cannot read the usage endpoint, and each answer updates
  that reading), unless a key from the list is in use in place. A turn that runs makes the press say so (press again when it ends); running agents need a second press of the same
  key within 10 s. The key's place counts the moment the session leaves (the starter holds it across the exit), and goes back if the
  exit is refused. A session with no answered turn yet starts as a new one.
- **`relogin` before `normal login`** (only in a session whose login is a key): the session comes back on the normal login. `restart
  now` in a key-login session keeps the key, as before.
- **Dim, with the reason in the note when pressed**: no starter, a session whose login is its own token (`claude-as <key>`, or
  `CLAUDE_CODE_OAUTH_TOKEN` set before Claude started: that token stays the login), a key that is out (1.17.0: a key whose places are all taken is not a reason; relogin takes the place over the cap and the row then reads `4/3`, also after the restart (the new process adopts the place the starter held); `relogin all` and the in-place row press keep the cap), the key this session is already logged in with, a label the starter
  cannot read (up to 64 letters, digits, `.`, `_`, `-`, `@`, `+`, the first a letter or digit, so an email works; the in-place pick of that key still works).
- If the starter fell back to the normal login (no token for the key in the file, or no `jq`), the new session says `relogin on <label>
  failed: the starter read no token for it (jq, the keys file) — on the normal login`.
- **`relogin all idle sessions onto keys`** (under `auto`): one press asks every session of the keys group to restart on a key. The
  request is one file, `state/relogin-all.json` in the shared folder (every OS user of the folder reads it; in the personal folder
  only this OS user's sessions do). A session acts on it within 10 minutes, once, when it is on the normal login behind the guard
  (the mod saw the guard hide its requests, or an earlier process of that account did), has the starter, is not a `-p` run and is
  quiet (no turn, no agent, no background command, no draft). It restarts on a key with 5% or more left by the usual rules, at
  most 3 per key (never the 6 of a full house). A request older than 10 minutes, or written before the session started, does nothing.
  No key with room: it says so once. An error is told once for the request.
- **A low-limit notice**: every 10 minutes, with another key at 5% or more, a key login under 5% left with `auto` off says `login
  <label> has under 5% left — press relogin on a key with room` (with `auto` on the 5% move already restarts it), and so does a
  normal login the guard hides, once its 5-hour or weekly window is under 5% (its limits are fetched when the last fetch is over 10
  minutes old); only with the starter, since the notice points to a button that needs it, and only when a key has room (3). Told once
  per login until it went back over 5%.
- One restart runs at a time: the `restart` button, `relogin`, `relogin all`, the 5% move, a limit move and the automatic version
  restart share one claim, and a press while another runs says so. A turn that starts after the key's place was taken stops the exit
  and gives the place back.

### Manual only keys and row colours (1.17.0)

- **`manual only`** on the right of each key row (off by default; on it shows `● manual only`): the mod never switches to that key by
  itself, only by your hand (the `relogin` button, the row press, `claude-run --key`). Every automatic choice skips it: a request in
  `auto`, the retry at a limit, the 5% move, the move of a key login at its limit, `relogin all`, and the low-limit notice (which never
  points to it). The cap of 3 (then 6) is counted over the other keys. With no other key to take, an automatic choice acts as when no key
  has room. A session already on the key keeps it (until its limit: the next automatic choice then skips it). The flag is shared like the
  keys: in the shared folder it is the file `state/manual.<label>.json` (every user of the folder sees it; 1.19.1: an upper-case letter
  of the label is written there as `^` and the letter, so names that differ only in case keep their own files on Windows); in the personal folder it is
  in this OS user's store. A label that cannot stand in a file name cannot be flagged. A flag that cannot be read (a real error, not a
  missing file) counts as set: the mod does not switch to that key by itself.
- **Row colours**: a key that is used up (out) or unusable is grey; a key whose places are all taken is grey-blue (label, reading and
  count; its reason stays in brackets).

### Long-lived keys (1.11.0)

The `login ▾` button opens a list:
- `normal login`: your normal login (a press logs in again when the session already uses it);
- one row per key, with its readings and how many sessions use it (`200usd · <account> · 5h 40% · week 86% · 2/3`);
- `auto: on/off` (1.12.0: on by default when there is more than one key; a `-p` run keeps the normal login);
- 1.17.0: a `manual only` button after each key row (see Manual only keys and row colours).
- 1.16.0: a `relogin` button before each key row and before `normal login`, and `relogin all idle sessions onto keys` (see Relogin on a key).

How it works:
- A session on a key sends each model request with that key, in place, with no restart.
- With `auto` on, a key at its limit is marked out until its reset, and the same request goes again with the next key: first
  a key with no reading, then the one with the most left, at most 3 sessions per key.
- Other sessions are never touched.

Setup, once:
1. In VS Code, right-click the vault entry "claude long tokens", choose **Enable Code Access…**, and save the key:
   `read -rs k && umask 077 && mkdir -p ~/.config/claude-tokens && printf '%s' "$k" > ~/.config/claude-tokens/key && unset k`
2. Run `/keys-sync` in Claude (VS Code open, vault unlocked). It writes `~/.config/claude-tokens/keys.json` (0600).
   Without the vault, write that file by hand instead: `[{"label": "200usd", "account": "<email>", "token": "sk-ant-oat01-…"}]`,
   then `chmod 600` it. The mod reads only this file.
3. Optional, so that no tool reads the keys: add to `permissions.deny` in `~/.claude/settings.json`:
   `"Read(~/.config/claude-tokens/**)"`, `"Bash(*claude-tokens*)"`. The mod refuses such tool calls too.

A session needs a base login (the normal one), because the engine sends nothing without one. Under an organization's login whose
guard is on, the mod cannot see the model requests, so keys cannot be used there; the list says so (1.11.1). The facts behind the design are in
[research/claude_long_tokens.md](research/claude_long_tokens.md).

The mod came from the folder `mods/agent-models` of
[dew_flow_conventions](https://github.com/oleksandrdubyna88/dew_flow_conventions) at commit `69adc1e` (version 1.6.0),
copied byte for byte; `node tools/copy-proof.mjs` proves that start against the tag `agent-models--v1.6.0`. It is
developed here since then: 1.6.1, 1.7.0 (the wake button, [research/PLAN_agent_models_1_7_0.md](research/PLAN_agent_models_1_7_0.md))
and 1.8.0 (the last three questions, [research/PLAN_agent_models_1_8_0.md](research/PLAN_agent_models_1_8_0.md)).

Licence: MIT, see [LICENSE](LICENSE).

## The release gate

`release` is the ref every machine loads. The design asks that it move only by the workflow `promote-release`, run from `main` by
the owner. That is what the settings below request; until the observations O1-O7 are run, nothing says GitHub enforces it.
Replace `YOUR_FULL_SHA` with the full 40-character sha of the commit on `main` to publish:

```bash
gh workflow run promote-release.yml --repo oleksandrdubyna88/dew_flow_mods --ref main -f sha=YOUR_FULL_SHA -f reason="what changed"
```

The job `verdict` is a dry run: it prints the compare URL, the plugins that changed and the commit the gate runs at.
When `release` is already the sha, the verdict says so, the job `push` is skipped, and no approval is asked.
The job `push` is set to wait for the owner's approval in the `release` environment (requested, not yet observed), refuses to
run when its commit is not the current tip of `main`, then pushes `release` and the tag `<plugin>--v<version>` in one
atomic push with the deploy key. The judgement ([tools/promote-release.mjs](tools/promote-release.mjs),
[tools/mods-gate.mjs](tools/mods-gate.mjs)): the sha is on `main`, its `ci` push run is green, the move is forward, the
layout of the catalog is exact, and every plugin folder that differs from `release` has a higher `plugin.json` version.
Nothing here has been applied to GitHub or observed there yet: the settings and what they achieve are requests until the
observations are run.

The settings GitHub holds are data: `.github/rulesets/*.json` and `.github/settings.json`.
`node .github/scripts/repo-settings.mjs` reads them back (exit 0 when equal), `--apply --dry-run` prints the calls an
apply makes, `--apply` writes the rulesets and the environment. The deploy key and its secret are the owner's, made in
the owner's own terminal, and the one setting the API may not show is set by hand. See
[research/module_marketplace.md](research/module_marketplace.md).
