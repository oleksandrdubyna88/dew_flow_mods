# PLAN — agent-models mod 1.13.1: the restart starter set up from the button (no hand edit of ~/.bashrc)

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.13.1 on 2026-12-01 (PR #17, `902751c`, tag `agent-models--v1.13.1`). Deviations: no change after approval was recorded; what the reviews changed is in the review records of this plan, where present. Owner checks: not reported back one by one. (Before: APPROVED 2026-12-01 (epoch 1, by reviewers: the coai plan round); build next.) Scope: `plugins/agent-models/`
> (`hooks/restart.tsx`, the list wiring in `hooks/register.tsx`, `types/index.d.ts`, version 1.13.1, the mod's tests),
> `README.md`, `research/module_tests.md`, `todo/README.md`. Parent: the mod at `eb0f252` (1.13.0). The owner allowed building,
> merging and deploying autonomously (2026-11-30); the merge waits until the 1.13.0 promotion is approved (a promotion tags only
> main's tip).

## Plan changes

> Epoch 1 · approved 2026-12-01 · by reviewers · state: closed

  (The first plan for this version was the automatic restart; it moves to 1.13.2. This version is the owner's ask of
  2026-12-01. The coai plan round (proceed): the setup is a script, `bin/claude-run-setup.sh`, run with real arguments: paths
  are single-quoted shell words, a new block is only appended (never a rewrite), an old block with another path is replaced
  with `sed -i --follow-symlinks` after a backup; `copy` puts the same call on the clipboard as one command line. The coai
  code round: the setup script runs from this loaded mod; the starter path is the marketplace clone only (without it, the
  setup refuses: the mod's own folder is a versioned cache); a second press while it runs does nothing. The Opus code review:
  every check before any change (a block with no end line, or a file that cannot be written, changes nothing); an old block
  is replaced by one rename of a temp file beside the real file; the first backup is kept; CRLF ends are read; zsh's
  `ZDOTDIR` and `CLAUDE_CONFIG_DIR` are followed.)

## Goal (the owner's words, 2026-12-01, translated from Russian)

On "add these two lines to ~/.bashrc": "No. This must run automatically. Or the dropdown has a button: copy the bash script
(PowerShell for Windows), and an instruction what to do (run it in a console)."

## Design

- **Without the starter** the button reads `restart ▾` (`▴` when open); a press opens a list under the account row (it closes the
  other lists, as they close it). With the starter the button is the 1.13.0 `restart`.
- **The list:**
  1. `set up: add claude-run to ~/.bashrc` (`~/.zshrc` when `$SHELL` ends in `zsh`). One press does it: it reads the file (none:
     empty), and when the marked block is not there, it writes a backup `<file>.agent-models-backup` (when the file existed)
     and then the file with the block added at the end:
     ```
     # >>> agent-models claude-run (the restart button) >>>
     alias claude='bash "<script>"'
     alias claude-run='bash "<script>"'
     # <<< agent-models claude-run <<<
     ```
     `<script>` is the marketplace clone's `…/marketplaces/dew-flow-mods/plugins/agent-models/bin/claude-run.sh` (it follows
     updates); without that copy the setup refuses and says why (this mod's own folder is a versioned cache an update removes).
     The setup script itself always runs from this loaded mod. A block already there: `already set up`. The toast then
     says: `added to ~/.bashrc — open a new terminal and start claude; restart works there`.
  2. `copy the lines` puts the same block on the clipboard (`$.ui.copy`), and the toast says: `copied — paste into a terminal,
     press Enter, then open a new terminal`. (The copied text appends the block to the rc file only when it is not there.)
  3. A dim line: `Windows (PowerShell): not yet — restart runs on Linux and WSL` (native Windows is parked since 2026-11-12).
- **Never in a `-p` run.** A refused read, write or copy says why and changes nothing else.

## Tests

- **U1** without the starter: `restart ▾`; a press opens the list with the three rows, and opening the login list closes it.
- **U2** set up: the block is added after a backup; a second press says `already set up` and writes nothing; zsh writes
  `~/.zshrc`; the marketplace path is used when it exists.
- **U3** copy: the clipboard gets the block, the toast the instruction; a refused copy says why.
- **U4** a refused write keeps the file and says why.

## Owner checks (after the release)

1. Press `restart ▾` → `set up`, open a new terminal, start `claude`, press `restart`: the same session comes back.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks after the 1.13.0 promotion; the promotion approved by
the owner; the owner check recorded; this plan moved to `research/` as IMPLEMENTED.
