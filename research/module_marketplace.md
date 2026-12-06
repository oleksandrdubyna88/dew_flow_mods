# Module: the marketplace and the copy

Purpose: serve the `agent-models` mod as a Claude Code plugin marketplace, and prove that the served folder is the
folder that was reviewed in `dew_flow_conventions`.

```mermaid
flowchart LR
  C["dew_flow_conventions<br/>mods/agent-models @ named commit"] -- "git archive, one copy" --> P["plugins/agent-models/"]
  M[".claude-plugin/marketplace.json<br/>name dew-flow-mods"] -- "source ./plugins/agent-models" --> P
  CP["tools/copy-proof.mjs (C1)"] -. "ls-tree mode + blob, sha256 of the pins row" .-> P
  CP -. "reads" .-> C
```

## Entities

| Thing | Where | Rule |
|---|---|---|
| Catalog | `.claude-plugin/marketplace.json` | name `dew-flow-mods`; one entry per plugin with `name`, `source`, `description` only |
| The mod | `plugins/agent-models/` | a byte copy of `mods/agent-models` of the conventions commit named in `tools/copy-proof.mjs` (`DEFAULT_COMMIT`) and in `ci.yml` (`CONVENTIONS_COPY_SHA`); not edited without a higher `plugin.json` version |
| Copy proof, C1 | `tools/copy-proof.mjs` | `git ls-tree -r` of this repository against the conventions tree, entry by entry: mode and blob id; plus the sha256 of every key of the `1.6.0` row of `tools/agent-models-pins.json` at that commit. A symlink, a mode change, an extra or missing file, a force-added file under `.claude-plugin/types/`, a row key in neither tree: each is a finding. Prints the number of keys hashed |
| Type baseline | `tools/type-baseline.mjs`, `tools/type-baseline.json` | the engine's TypeScript findings of the mod, keyed by file and message with a count; new or gone findings are red |
| Key sync | `plugins/agent-models/bin/claude-keys-sync.sh` | writes the long-lived keys file from the vault (1.11.0); run by `/keys-sync`; tests `tools/claude-keys-sync.test.mjs` |
| Restart starter | `plugins/agent-models/bin/claude-run.sh` | 1.13.0: runs `claude` with a run id and its pid; after the exit, a fresh restart marker written by the mod's `restart` button (`hooks/restart.tsx`) resumes the same session in its folder with allow-listed arguments; design in `research/PLAN_agent_models_1_13_0.md`; tests `tools/claude-run.test.mjs` |
| Restart set-up | `plugins/agent-models/bin/claude-run-setup.sh` | 1.13.1: `<rc file> <claude-run.sh>`: every check first (a file that cannot be written, or a block with no end line, changes nothing); appends a marked alias block; an old block is replaced by one rename of a temp file beside the real file (a symlink followed, the mode kept); the first backup is kept; CRLF ends are read; prints added, updated or already; run by the `restart ▾` list, or pasted from its copy row; tests `tools/claude-run-setup.test.mjs` |
| Messages | `plugins/agent-models/hooks/notes.ts` | 1.13.2: the 15 s toasts at the top right (`note`), `MOD_VERSION` (held equal to `plugin.json` by `tools/mod-version.test.mjs`), the "what is new" table, and the update message told once per OS user (`$.store` `notes/seenVersion`, written only after it was shown); used by `keys.tsx` (key changes), `wake.tsx` (on, sent; 1.18.0 the on message tells what the stored list sends), `restart.tsx` (installed, restored) |
| Auto restart | `plugins/agent-models/hooks/auto-restart.tsx` | 1.13.3: the `auto` button (`$.store` `restart/auto`, per OS user); after the minute check of `restart.tsx`, two quiet checks in a row (no turn for 2 min, the engine's `classic.Stop` list of background work and crons empty and kept in `$.state`, no agent or teammate, no command shell child, no near wake, tasks view closed with no typed note, the prompt box last), then `prepareRestart`/`commitRestart`; the loop guard `restart/autoFor/<run>` (one key per run) follows the starter's `AGENT_MODELS_PREV_RUN`; design in `research/PLAN_agent_models_1_13_3.md`; tests `tests/auto-restart.test.tsx` |
| Wake prompts | `plugins/agent-models/hooks/wake-prompts.ts` (store, validation, sent texts), `hooks/wake-list.tsx` (the `wake ▾` list and its change queue), `hooks/wake.tsx` (the timer and the send) | 1.18.0: the `wake ▾` button opens a per-session list: the on/off row (store mark `wake/off/<sid>`), the fixed default prompt (pause only) and the person's prompts (add, edit, move, delete, pause; up to 20 of 4000 characters), kept in `$.store` `wake/prompts/<sid>` as `{items, nextId, isDefaultPaused}`. A stored value that breaks a rule (empty or long text, more than 20, a repeated or non-positive id or `nextId`) reads as the default as a whole. A wake reads the store, joins every active prompt with a blank line and sends ONE `$.prompt.submit` (all paused: nothing); it drops the send when the session id changed, the wake went off or the person's activity (a prompt, a finished turn) came while the list was read. Each change goes through one queue; a store write that timed out holds the queue until it settles or the 60-second hold expires. A text is kept in `wake/sent/<sid>` (the last fifty) only after the engine accepted it (one in flight is known in memory, for its session only, until it settles, is declared lost after two intervals or the session ends), so the `last answer` list never shows a wake line as a question; plan `research/PLAN_agent_models_1_18_0.md`; tests `tests/wake-prompts.test.tsx` (WP1-WP8), `tests/wake-review.test.tsx` (R3-R13) |
| Global wake prompts | `plugins/agent-models/hooks/wake-global.ts` (the `wake/global` store: validation, the changes, the read-back write), `hooks/wake-global-rows.tsx` (the rows and the drop-down), `hooks/wake-list.tsx` (the presses on the queue), `hooks/wake-prompts.ts` (`isGlobalActive`, the order of a wake) | 1.20.0: a `global` button on a prompt of the list moves it to `$.store` `wake/global` (`{items: [{id, text, onRev}], nextId}`, at most 20, same rules as a session list; a broken value reads as empty); `$.store` belongs to one OS user, so "every session" is every session of that user. A session's own pause state of a global prompt is `global: {<id>: {isPaused, rev}}` in its list `wake/prompts/<sid>`; it counts only while `rev >= onRev`, else the prompt is active when `onRev > 0` (so `on in all sessions` is one write of `wake/global` that raises `onRev` by one, no clock; no other session's key is rewritten). A write of `wake/global` is read back and redone once on the new value when another session's write took it away; lost again it says `Not saved: another session changed the global prompts; try again`; the read-back narrows a lost write and cannot rule it out (`$.store` has no compare-and-set). An open list re-reads `wake/global` on the 2 s tick (at most once every 2 s; a refused re-read keeps the rows and sets a dim note). A move between the keys writes in a safe order (`global`: `wake/global` first; `make local`: the session list first, its state of the prompt kept), so a failure leaves the prompt in both places, never in none; a wake sends each distinct text once, in the order default, own active, global active, and skips the global prompts when `wake/global` is refused; `make local` with 20 local prompts and `global` with 20 global ones are refused before any write; plan `research/PLAN_agent_models_1_20_0.md`; tests `tests/wake-global.test.tsx` (GW1-GW17); a `global` press on a prompt whose text is already global reuses it; a refused read of `wake/global` at a wake sends the own texts and shows a message; an edit draft of a global prompt deleted elsewhere goes to the add field |
| Shared keys | `plugins/agent-models/hooks/keys-store.ts` | 1.14.0: the keys folder in use (`/home/claude-keys` by default when `keys.json` reads and `state/` takes a write, else `~/.config/claude-tokens`; `$.store` `keys/folder` per OS user); in the shared folder the readings, probe marks and sessions are files in `state/` written by one `sh` (`umask 007`, `chmod 660`, `mv`); liveness by `/proc` for this user and host, else a 3-minute lease; the cap 3 then 6 in `keys-rules.ts` (`capOf`); design in `research/PLAN_agent_models_1_14_0.md`; tests `tests/keys-shared.test.tsx`, `tools/shared-write.test.mjs`; 1.19.1: a label stands in a state file name in its file form (`fileLabelOf`: each upper-case letter is `^` and the letter in lower case), so labels that differ only in case keep their own `reading.`, `probing.` and `manual.` files where the file system ignores case (Windows); a label with no upper-case letter keeps its name; design in `research/PLAN_agent_models_1_19_1.md`; tests `tests/case-files.test.tsx` (CF1-CF3) |
| Limit restart on a key | `plugins/agent-models/hooks/auto-restart.tsx` (`limitStop`), `keys.tsx` (`keyLoginTarget`), `restart.tsx`, `bin/claude-run.sh` | 1.15.1: Claude Code's own 5-hour limit of the normal login (a `classic.StopFailure` `rate_limit` in a turn that sent no model request, or a limit drop of a prompt) restarts a session on keys with the starter on a key as its login: the marker's `login` and `keysFile` (never a token), the starter's `CLAUDE_CODE_OAUTH_TOKEN` for the child only, `AGENT_MODELS_LOGIN_KEY`, then `продолжай автономно` once; waits while background work runs; under 5% left auto moves to another key (`tierOf`); design in `research/PLAN_agent_models_1_15_1.md`; tests `tests/limit-restart.test.tsx`, `tests/keys-usage.test.tsx`, `tools/claude-run.test.mjs` (S3) |
| Key login moves on | `plugins/agent-models/hooks/auto-restart.tsx` (`limitStop`, `scanLimit`, `lastLimitEntry`, `lowMoveTick`, `busyReason` modes), `keys.tsx` (`holdLoginKey`, `markKeyOut`, `moveTarget`, `isLoginKeyLow`), `restart.tsx`, `bin/claude-run.sh` (`--key`, `goOn`) | 1.15.2: a key login (organization logins hide model requests from mods) moves to another key at its own limit (read from the transcript's `usage_limit_reached` entry, its reset from `quotaLimits.resetsAt`) and, with auto on, under 5% left when quiet; the continue prompt only after a limit move; the session holds its login key; with no Stop list (the guard skips `classic` hooks) the limit and 5% moves use the mod's own record of crons, wake-ups and workflows; design in `research/PLAN_agent_models_1_15_2.md`; tests `tests/limit-restart.test.tsx` (R1, R2, T1-T3, O1, F2), `tools/claude-run.test.mjs` (S4) |
| Relogin on a key | `plugins/agent-models/hooks/relogin.tsx` (the presses), `restart.tsx` (`reloginTo`, `detectStarter`), `keys.tsx` (`takeLoginPlace`, `heldPlace`, `moveTarget`), `keys-list.tsx` (the list and its `relogin` buttons), `auto-restart.tsx` (`moveOnKey`, `claimRestartPath`, `reloginAllTick`, `lowMoveTick`), `keys-store.ts` (the request, the guarded mark), `bin/claude-run.sh` (the marker's `login`) | 1.16.0: a `relogin` button before each key row and before `normal login`, and `relogin all idle sessions onto keys`; the key's place is handed to the starter (its pid and start, read once at `detectStarter`) only when the marker resumes the session (turns over 0), before the last look at the session, and given back when the exit does not run; relogin all and the notice fill a key to 3 at most; one restart runs at a time (the button, relogin, the moves and the version restart share `claimRestartPath`); a low-limit notice; tests `tests/relogin*.test.tsx`, `tools/claude-run.test.mjs` (S5) |
| Manual only keys, forced relogin, row colours | `plugins/agent-models/hooks/keys.tsx` (`autoKeysOf`, `nextKey`, `hasKeyWithRoom`, `takeKey` `force`), `keys-store.ts` (`getManual`, `setManual`, `isLiveEntry`), `keys-list.tsx` (`toggleManual`, the row), `relogin.tsx`, `prompts.ts` (`FULL_COLOR`) | 1.17.0: a per-key `manual only` flag (shared folder: `state/manual.<label>.json`; personal: `$.store` `keys/manual/<label>`) that every automatic choice skips: `nextKey` (requests in auto, the limit retry, the 5% move, every move) and `hasKeyWithRoom` (the low-limit notice) filter it themselves, so no caller can bypass it, and `tools/manual-only-scan.test.mjs` fails when `chooseKey` or `nextKey` is called anywhere else; the cap tier of an automatic choice is counted over the unflagged keys; a flag that cannot be read counts as set (fail closed), a missing one as not set; the hand (the `relogin` button, the in-place press, `--key`) takes any key; `relogin` takes its place over the cap (`takeKey` `force`) and the new process adopts the entry the starter holds (a live entry of another process on the same key, no cap check); row colours: out and unusable grey, full grey-blue; design in `research/PLAN_agent_models_1_17_0.md`; tests `tests/key-manual.test.tsx` (MO1-MO12) |
| Key login on Windows | `plugins/agent-models/bin/claude-run.ps1` (`-Key`, `Find-Token`, `Key-Token`, the marker's `login`/`keysFile`/`goOn`), `hooks/auto-restart.tsx` (no Windows stop; `isModPowershell`) | 1.15.3: the 1.15.1 limit restart and the 1.15.2 key-login moves on Windows; the token only in the environment the child inherits, the calling shell's values restored; design in `research/PLAN_agent_models_1_15_3.md`; tests `tools/claude-run-ps1.test.mjs` (P1, P2, Windows CI), `tests/limit-restart.test.tsx` (W1-W3) |
| node by full path on Windows | `plugins/agent-models/hooks/prompts.ts` (`WIN_NODE`, `nodeCommand`) | 1.15.4: the `messages` list runs node by the full path found in the absolute PATH folders (Windows looks in the current folder first for a name); none: the transcript road; design in `research/PLAN_agent_models_1_15_4.md`; tests `tests/node-command.test.tsx` (N1), `tools/win-snippets.test.mjs` (WIN_NODE) |
| Slash command text in messages | `plugins/agent-models/hooks/prompts.ts` (`commandPrompt`, `cleanPrompts`) | 1.15.5: a slash command typed with text (`/feature-dev:feature-dev <text>`) is one message in the messages viewer (`viewerPrompts`; the last-answer questions unchanged), its text exactly as typed (from the first `<command-args>` to the last `</command-args>`); a command with no text stays out; design in `research/PLAN_agent_models_1_15_5.md`; tests C1, C2 in `tests/viewer.test.tsx` |
| Messages menu | `plugins/agent-models/hooks/messages-menu.tsx` (the `messagesMenuOpen` atom, `pressMessages`, the button and the menu), `register.tsx` (the closers, `pressFromStart`, `pressFromEnd`), `answer.tsx` (the list and `accountRowCells`) | 1.19.0: one `messages ▾` button replaces `messages` and `last answer ▾`; its menu has `from the start` (the message viewer) and `from the end` (the last-answer list, dim with a reason when the view is not fullscreen); the button reads `messages ▴` while the menu, the viewer or the list is open and a press closes whichever is open; the menu joins the mutual closing of the tasks view and the `login ▾` and `restart ▾` lists; design in `research/PLAN_agent_models_1_19_0.md`; tests MM1-MM8 in `tests/messages-menu.test.tsx`; 1.19.2: the items stay drawn while the viewer or the list is open (`itemsRow` in `register.tsx`), the open one marked `● ` and bold, so a press switches between the two views; a press on `from the end` while its list is open keeps it; design in `research/PLAN_agent_models_1_19_2.md` |
| Own process facts on Claude Code 2.1.334 | `plugins/agent-models/hooks/procs.ts` (`processInfo`, `catStat`) | 1.15.6: 2.1.334 refuses a mod's `$.fs` call on the Claude process's own `/proc/<pid>/…` (`failed: UNHELD`); `processInfo` then reads the same `stat` with `cat` (pid as digits only; a missing file is gone, any other failure not known), so the key switch (`selfOf`) and the starter check (`detectStarter`) work and the start time keeps its field-22 format; design in `research/PLAN_agent_models_1_15_6.md`; tests P1, P2 in `tests/procs.test.tsx`, P3 in `tests/keys.test.tsx`, P4 in `tests/restart.test.tsx` |
| Windows | `plugins/agent-models/hooks/platform.ts`, `hooks/procs.ts`, `bin/*.ps1` | 1.15.0: the platform (Windows by `info().platform`, else `uname`), `USERPROFILE`, `DOMAIN-USER`, `%LOCALAPPDATA%\agent-models`, the absolute `powershell.exe` with fixed scripts and data in the environment; process facts by Win32_Process; the PowerShell starter `claude-run.ps1`, its set-up into each host's profile (never past the execution policy) and the sync port; the shared folder `C:\ProgramData\claude-keys` with its ACL checked; design in `research/PLAN_agent_models_1_15_0.md`; tests `tests/windows.test.tsx`, `tools/claude-run-ps1.test.mjs` (Windows CI job `mods · windows`) |
| Binary finder | `tools/claude-bin.mjs` | `npm ci --ignore-scripts` leaves only the stub of the CLI; this prints the path of the native binary or exits 1 with the reason |

The storage of the wake prompts (1.18.0, 1.20.0):

```mermaid
flowchart LR
  sess["wake/prompts/sid<br/>own prompts, default pause,<br/>global states: id, isPaused, rev"]
  glob["wake/global<br/>shared, per OS user<br/>items: id, text, onRev"]
  list["wake ▾ list<br/>wake-list.tsx<br/>one queue, read-back,<br/>2 s re-read while open"]
  send["wake send<br/>wake.tsx<br/>default, own, global<br/>each text once"]
  list -->|"own prompts, pause, global"| sess
  list -->|"global, on in all sessions,<br/>make local, edit, move"| glob
  sess -->|"read at the send"| send
  glob -->|"read at the send"| send
  send -->|"one prompt.submit"| out["the session"]
```

## Flows

1. **Copy.** `git -C <conventions> archive <commit> mods/agent-models | tar -x --strip-components=2 -C plugins/agent-models`.
2. **Proof (CI job `mods · tools`).** The job fetches the conventions commit into the mounted submodule, fetches the tag
   `agent-models--v1.6.0` of this repository (absent before the first promotion), and runs `node tools/copy-proof.mjs`.
   While `plugin.json` is 1.6.0 the folder at `HEAD` (and on disk) is compared. Above 1.6.0 the folder has moved on, and the
   same proofs are made on the tree of the tag; an absent tag is red and names the fetch command.
3. **Validate (CI job `mods · plugin`).** `claude plugin validate .`, `claude plugin validate --json plugins/agent-models`
   and the type baseline, then `claude plugin test plugins/agent-models`, all with the pinned CLI and no login.

## External dependencies

`dew_flow_conventions` (public): the copy source, the pins table, and the mounted family rules at `.agents/conventions`.
`@anthropic-ai/claude-code` 2.1.330, exact, a devDependency only. No plugin installs a dependency.

## The release gate (story 2.2)

`release` is designed to move only by `.github/workflows/promote-release.yml` (requested of GitHub, not yet observed), which runs `tools/promote-release.mjs` (a copy of the
tool of the same name in dew_flow_conventions `69adc1e`, with four differences) and `tools/mods-gate.mjs`.

| Question | Answer that promotes | Refusal |
|---|---|---|
| the sha | 40 hex, reachable from `origin/main` | `NOT A SHA`, `NOT ON MAIN` |
| ci | every `ci` run of that exact sha with event `push` on `main` is completed and `success`; a run of another event or branch is no evidence, a cancelled run is not green | `NO CI RUN`, `CI NOT FINISHED`, `CI NOT GREEN` |
| direction | `release` is an ancestor of the sha | `NOT A FORWARD MOVE` |
| layout | the catalog has the top-level keys `name` (`dew-flow-mods`), `owner`, `metadata` (only `description`), `plugins`; an entry is exactly `name`, `source`, `description`; `source` is the string `./plugins/<name>`; the folders under `plugins/` and the entries are one set; the manifest name is the entry name and its version is `major.minor.patch` with no leading zero (`1.6.01` is refused); no `package.json`, lockfile, `node_modules`, symlink or gitlink under `plugins/`, in any letter case (`Package.json` is refused, and so is a top-level `Plugins/`); a plugin `release` has is still there | `LAYOUT`, every finding as `path: reason` |
| version | a plugin folder that differs from `release` (a test file counts) has a higher version, compared as three numbers | `VERSION NOT RAISED` |
| tag | `<plugin>--v<version>` of a raised version does not exist at another sha | `TAG EXISTS` |

The push is one `git push --atomic origin <sha>:refs/heads/release <sha>:refs/tags/<plugin>--v<version>`, a lightweight
tag, with no `--force`; the tool then reads every pushed ref back. A promotion that changes nothing under `plugins/`
creates no tag (`plugins: none changed`). `--dry-run` judges everything and prints the compare URL, the plugins line and
which commit the gate runs at. When `release` already is the sha, the step `verdict` sets its output `moves` to false: the job `push` is skipped (no approval is asked) and the summary says nothing moved. `node tools/mods-gate.mjs [rev]` is the layout gate alone, a step of the `mods · tools` job.

**Settings as data** (`.github/rulesets/*.json`, `.github/settings.json`, read back by `.github/scripts/repo-settings.mjs`).
Everything in this part is what the data REQUESTS of GitHub. Nothing has been applied or observed yet (the observations
O1-O7 are not run): until you have looked, write what you asked for, not what it achieves.

| Ruleset | Ref | Rules requested | Bypass requested |
|---|---|---|---|
| `main` | `refs/heads/main` | no delete, no force push, linear history, squash only, resolved threads, the five checks as posted by the Actions app (strict) | none requested |
| `release-moves` | `refs/heads/release` | creation, update | the deploy key |
| `release-fixed` | `refs/heads/release` | deletion, non-fast-forward | none requested |
| `tags-create` | every tag (`~ALL`) | creation | the deploy key |
| `tags-fixed` | every tag (`~ALL`) | update, deletion | none requested |

The tag rulesets name EVERY tag, not a pattern per plugin: a pattern covers only the names it spells, and a tag named
`release` would be taken by `git fetch origin release` or `git clone --branch release` in place of the branch. Each
ruleset's rule types, its target, its exact `include` and an empty `exclude` are fixed in `repo-settings.mjs` (`RULE_TYPES`, `SCOPE`) and checked by test D1; a data set that lacks one of the five rulesets, or points `release-fixed` at another branch, is refused before GitHub is asked. The secrets listings are read page by page (100 to a page); a listing that ends short of its count is exit 3. The launcher of `gh` stops a timed-out `gh` with every process it started.

Two rulesets for each ref because a bypass covers every rule of its ruleset: with one, the key could also rewind and
delete. The `release` environment is REQUESTED to have the owner as its one required reviewer, `main` as its one
deployment branch, one secret `RELEASE_DEPLOY_KEY` (never a repository secret), and no administrator bypass. The workflow
job `push` is the only place that secret is read, and it refuses to run unless its commit is the current tip of `main`,
so a re-run of an old run cannot use the key with an older copy of the gate. The one credential that CI may hold is
this key (`.agents/PROJECT.md`).

**The order, with the owner's login:** after the pull request merges, `node .github/scripts/repo-settings.mjs --apply`
(preview with `--apply --dry-run`); then, in the owner's OWN terminal (a key an agent session made is a key that session
could keep), in a private folder that is removed at the end:

```bash
d=$(mktemp -d) && chmod 700 "$d"
ssh-keygen -q -t ed25519 -N '' -C release -f "$d/k"
gh repo deploy-key add "$d/k.pub" --repo oleksandrdubyna88/dew_flow_mods --allow-write --title release-promotion
gh secret set RELEASE_DEPLOY_KEY --repo oleksandrdubyna88/dew_flow_mods --env release < "$d/k"
cat "$d/k.pub"        # the public line, for the pull request
rm -rf "$d"           # the private key leaves the disk
```

A pull request writes that line into `.github/settings.json`; the read-back then exits 0. The API shows no
`can_admins_bypass`: the owner unticks "Allow administrators to bypass configured protection rules" on the environment
by hand and the record says so.

**Not built (decided 2026-11-23):** an agent identity (a GitHub App with a token tool). The shared `gh` login stays, and
the click on the approval is a procedure. The observations on GitHub (a hand push to `release`, a fork pull request) are
recorded in `research/RESULTS_release_gate.md` when they are run.
