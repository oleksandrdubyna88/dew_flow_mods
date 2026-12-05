# Module: tests

Two harnesses, two kinds of proof. Neither calls a model or needs a Claude login (CI-1): the plugin steps run with an
empty `HOME` and no `ANTHROPIC_*` variable (`env -i`).

| Harness | Command | What it tests | Where it runs in CI |
|---|---|---|---|
| Tools | `npm ci --ignore-scripts`, then `npm test` (`node --test "tools/*.test.mjs"`) | the repository's own tools in `tools/`, against real git repositories and files in a temp folder, removed in teardown | job `mods · tools` |
| Mod | `claude plugin test plugins/agent-models`, with the pinned CLI that `node tools/claude-bin.mjs` finds | the mod's own cases, in `plugins/agent-models/tests/`, run by the engine | job `mods · plugin` |

At this writing: 191 tools tests (247 with the Windows-only ones) (agent-models-extract 18, claude-keys-sync 4, claude-run 18, claude-run-setup 8, mod-version 1, copy-proof 17, type-baseline 11, claude-bin 6, ci-shape 7, manual-only-scan 4, promote-release 45 in three files
(argument, ancestry, ci and push 23; parsers and the pager 8; G1-G8 and the dry run 14), mods-gate 8, repo-settings 28, shared-write 1, win-snippets 1, workflows 14;
Windows only: claude-run-ps1 42, win-snippets 13, shared-write 1) and 773 mod cases in 46 test files. The commands print the current numbers; do not trust this line over them.

## Tools tests (`npm test`)

| Flow | File | Status |
|---|---|---|
| C1 copy proof: an exact copy is green and prints the commit, the keys hashed and the entry count read from git | `tools/copy-proof.test.mjs` | covered |
| C1: a changed installed file, test file or tsconfig; an extra or a missing file; a mode change; a symlink; a file force-added under `.claude-plugin/types/`; an edit not committed | same | covered, each red first |
| C1: the row of the pins table is the source of the files hashed (a tenth key is demanded); a row key in neither tree is a finding | same | covered |
| C1: plugin version above 1.6.0 reads the tag `agent-models--v1.6.0`; an absent tag is red and names the `git fetch`; the fetch line of `ci.yml` is run in a shallow clone and the proof turns green | same | covered |
| C1: a commit that cannot be read, or has no 1.6.0 row, is red, never a skip | same | covered |
| Type baseline T1-T4: equal, a new finding, a finding gone, a count that moved, unparsable input; `--write` never grows the baseline | `tools/type-baseline.test.mjs` | covered |
| claude-bin B1-B3: the stub, a missing file, another version, the pinned version read from `package.json` | `tools/claude-bin.test.mjs` | covered |
| `ci.yml` shape: no re-run instruction, `bin=$(...)` in its own statement, the tag fetch before the copy proof, no SonarCloud workflow and no secret; the shared rules fetched before the tests; the layout gate step | `tools/ci-shape.test.mjs` | covered (text checks) |
| `pr-title.yml`, the actionlint job | none | not covered by a test: the actionlint job is itself the check; the PR title check is an action |
| The sha shape, ancestry, the `ci` run (absent, unfinished, red, another sha), the push, evidence that could not be gathered | `tools/promote-release.test.mjs` (real git repositories, `gh` as a function; the shared fixture is `tools/promote-release.fixture.mjs`, which is not a test file) | covered |
| The parsers (`repositorySlug`, `ciRunsFor`, `judgeRuns`), `total_count`, a red run on page 2, a later page that is empty before the reported total (unreadable: refuse), a refused push that says where `release` is | `tools/promote-release-units.test.mjs` | covered |
| G1, G3, G5-G8, the dry run: only a `push` run of `ci` on `main` counts, the version gate, the tag in one atomic push (a tag refused by the remote moves nothing), no tag when no plugin changed, the verdict lines | `tools/promote-release-gate.test.mjs` | covered, each seen red first and again red by mutation |
| G9 and G5's number rules: every layout defect of `tools/mods-gate.mjs` as `path: reason`, all findings of a commit, the standalone CLI; a version with a leading zero; `Plugins/` and `Package.json` in other letters; a catalog that is JSON `null` or a list (the layout check is split in named checks, each under 50 lines; the cases above cover it) | `tools/mods-gate.test.mjs` | covered |
| Y1-Y4: every workflow file is parsed; `promote-release.yml` is dispatch-only with the main guard, `push` needs `verdict`; no write permission, every action pinned; one environment, the deploy key in that job only and no npm step there; no `pull_request_target`, no input or ref text inside a `run:` | `tools/workflows.test.mjs` | covered |
| Y5-Y7: the summary steps are RUN with stub `node` and `gh`: a hostile reason or sha cannot open an HTML comment or a fence, the verdict comes first, a failed verdict says the push job will not run; the first step of `push` refuses a commit that is not main's tip, before the key is written; Y8: a sha already at `release` gives `moves=false`, the summary says nothing moved and no approval is asked, and `push` needs `moves == 'true'` | same | covered |
| X1-X17: the session-log extractor of the mod (`EXTRACT` in `plugins/agent-models/hooks/prompts.ts`, a `String.raw` template between two marker lines) is read as text and run with node over fixture logs: typed and queued prompts, the origin rules, images, half-written lines, bad bytes, logs over 4 MiB, lookup by session id, exit codes, and no `classic.*` hook in `hooks/`. It was `tools/agent-models-extract.test.mjs` in `dew_flow_conventions` and moved here with the mod; it imports `ownedDir` from the mounted `.agents/conventions/tools/lib/owned.mjs`. Seen red: a mutated copy of the extractor fails X2 and X15, a wrong source file fails X1 | `tools/agent-models-extract.test.mjs` | covered |
| D1-D7: the rulesets and settings data (the exact rule types and an empty exclude per ruleset, `~ALL` in both tag rulesets), the read-back of rulesets, environment, deploy key and Actions settings, a part that cannot be looked at (exit 3), `--apply` and its dry run; the data is in the form GitHub reads back (the two server defaults of the `pull_request` rule, an `update` rule without parameters; the order of a parameter object is not a difference), every one of the five rulesets present, each on its own target and exactly its own ref (`release-fixed` pointed at another branch is refused); the secrets listings read page by page (the key on page 2 is found, a listing short of its count is exit 3); the `gh` launcher stops a timed-out `gh` with every descendant (a fake `gh` that starts a child; POSIX only) | `tools/repo-settings.test.mjs` (`gh` as a function; the launcher test uses a fake `gh` on `PATH`) | covered |

What the tools tests do not prove: that the workflow runs on a real runner (the first run on a pull request does),
that GitHub serves the tag to a shallow fetch (the test uses a `file://` origin), that GitHub accepts the DeployKey bypass
actor and refuses what the rulesets say (the observations O1-O7 on GitHub, recorded in `research/RESULTS_release_gate.md`
once they are run), that `prevent_self_review` and `can_admins_bypass` behave as the data says, or anything about the mod.
The release tests use an `update` hook on the bare remote for the refused tag, because only a per-ref hook shows what
`--atomic` adds.

## Mod cases (`claude plugin test`)

The 768 cases (as `claude plugin test` reports them) are the mod's own; they cover the band of subagent rows, the account
and limits line (with its ceilings, retries, 5-hour and weekly reset times), tasks, messages, answer pins, the answer
list, the wake and the questions read from the transcript file, and the races between them. The first 391 were copied
byte for byte with the mod; in 1.9.0 the question cases among them were replaced (below).
Since 1.7.0 the mod is developed in this repository, so cases are added with each version. A change under
`plugins/agent-models/` still needs a higher `plugin.json` version.

Four flows were added here. The 1.7.0 wake: W1-W14, in `tests/wake.test.tsx` (its helpers are in `tests/wake-fixtures.tsx`).
The 1.9.0 flow, the questions of the `last answer` list read from the transcript file (plan `research/PLAN_agent_models_1_9_0.md`;
it replaced the 1.5.0-1.8.1 question cases, which tested code that 1.9.0 removed: the lookup of a submit, `lastQuestion`,
`earlierQuestions`, the settle and its races, the repair of a wake value): A1-A21 with their sub-cases, in
`tests/asked-read.test.tsx` (the live chain, the compaction mark, a rewind, the window and its one deeper read, the byte
ends, the cache, the fallback to the engine's list), `tests/asked.test.tsx` (the rows and the pending row, the refresh
points and the tick, the guard, refusals, the session end, a reload, the expiry of a pending entry), `tests/pins-deny.test.tsx`
(A14: a pin press after a compaction), and `tests/transcript.test.tsx` (the pure cut of a window and the walk). Their helpers
are in `tests/asked-fixtures.tsx` (a transcript file the test owns, built from invented text in the shapes of the engine's
own lines, and the engine calls that reach it). `tests/answer.test.tsx` and `tests/answer-list.test.tsx` keep the button, the
list's rows, the pins in the list and the views closing each other (T1, T2, T10-T12b, T14, L1-L11, Q1-Q2, P9).
The 1.10.0 flow, the tasks notes kept in `$.store` per session (plan `research/PLAN_agent_models_1_10_0.md`): K0-K22, in
`tests/tasks-kept.test.tsx` (a new process, a session switch and its tick, the move of a 1.9.0 list, refused reads and saves,
fast adds, a save or an Apply held over a session end, ids kept on an empty list, a press drawn for another session, a store
call that never answers, a draw right after a session end, a hung load at a session end, the draft at Close). Their
helper `kept` in `tests/tasks-fixtures.tsx` answers the store and the session id; each call can be held or refused. A new
process is a fresh test with the store seeded (a remount keeps the module variables); a hot reload cannot be modelled. The
older tasks tests (`tests/tasks*.test.tsx`) get the store through the same helper; H7 in `tests/viewer.test.tsx` counts
two session id reads (the viewer's and the tasks list's first load). The 1.20.1 button (plan `todo/PLAN_agent_models_1_20_1.md`):
TT1-TT3 in `tests/tasks.test.tsx` (`tasks (n) ▾` closed and `▴` open on both surfaces, a second press closes and a third opens, a typed
draft kept over a close and an open by the button); the older label checks compare the count only.

The 1.11.0 flow, the long-lived keys (plan `research/PLAN_agent_models_1_11_0.md`): K1-K24 in `tests/keys.test.tsx` (the order of
the choice, the outs, the header swap and the host rule, the readings and the limit rule, a normal session untouched, a key
session, `auto` at the limit with the retry inside the request, a throttle, a confirmed 401, no key left, a fixed key, parallel
429s, the 3-session rule with dead and reused pids, the failure rule before and after the send, `/clear`, the list, the probes
on open, the account line, the tool guard). Their world is `tests/keys-fixtures.tsx`. The pinned kit's engine `$` has no
`store`, `session`, `fs` or `http` nouns, so the hook body `keysFetch` is called directly on a small fake `$` over the same
world; the list and the account line are drawn through the real band. K13, the sync script, is `tools/claude-keys-sync.test.mjs`
under `npm test`. The login tests of `tests/account.test.tsx` and `tests/reset.test.tsx` open the `login ▾` list first and
press its `normal login` row, which is the old button.

1.11.1 adds G1-G9 in `tests/keys-guard.test.tsx`: an answered main-loop turn with no engine request seen marks the keys hidden
(the organization's guard), the list says so and refuses picks, and the key readings are drawn in the limits line's parts and colors.

1.11.2 adds N1-N4 in `tests/keys-rows.test.tsx`: the picked key in the account row at once (and never put back by an older
answer), every limit window the headers carry (`Fable 70% left`), merged per tag and dropped after its reset or 7 days
unseen, and one name per row.

1.12.0 adds E1-E7 in `tests/wake-default.test.tsx` (the wake on by default, every hour of quiet, a press turns it off and it
stays off, never in a `-p` run, the new text) and N5-N7, K11b (auto on by default with more than one key, never refusing and never in a `-p` run; a /clear keeps a saved normal login), and the 1.13.0 restart tests B0-B3c (B2c-B2e, B3d: a failed agent list, a marker that cannot be emptied, an empty runtime folder variable, a starter check that cannot read /proc) and C1, the 1.13.1 set-up list U1-U4, and the 1.13.2 messages M1 (`tests/notes.test.tsx`), M2, R1 (restart), M3 (wake-default), M4 (keys-rows), the 1.15.1 5% rule K33, K35, K36 (`tests/keys-usage.test.tsx`) and the limit restart L1-L5, the 1.15.2 key-login moves R1, R2, T1-T3, O1, F2 and the 1.15.3 Windows cases W1-W3 (`tests/limit-restart.test.tsx`), the 1.15.6 own `/proc` entry refused as UNHELD by Claude Code 2.1.334 P1, P2 (`tests/procs.test.tsx`: `cat` gives the same parent and start; gone, not known, no `cat` for another error or a non-digit pid), P3 (`tests/keys.test.tsx`: a request on a key is sent, `pidStart` in field-22 form) and P4 (`tests/restart.test.tsx`: the starter is recognised; not covered: that the real 2.1.334 engine lets the `cat` run — the owner's check on WSL), the 1.15.5 slash command with text C1, C2 (`tests/viewer.test.tsx`: one message, its lines kept, both roads), the 1.15.4 node lookup N1 (`tests/node-command.test.tsx`) and WIN_NODE (`tools/win-snippets.test.mjs`, Windows CI: a decoy `node.exe` in the current folder is never taken), the 1.15.3 PowerShell starter key login P1, P2 (`tools/claude-run-ps1.test.mjs`, Windows CI: the marker's login, goOn, a broken file, the calling shell's values, -Key through the profile function; the 1.15.1 notes follow: covered: the signal, the marker's key login, waiting on background work and on a background-type tool, no starter, a key login never again, the continue prompt; not covered: that the engine raises StopFailure for its local stop — the owner's check), the 1.15.0 Windows cases W1-W5 (`tests/windows.test.tsx`: the platform, the Win32_Process facts, the restart with the PowerShell line and the policy, the auto restart's children, the keys by lease, the ProgramData ACL and the guard) with S2, U5 and K26 in `tools/claude-run-ps1.test.mjs` (the PowerShell starter, set-up and sync under Windows PowerShell and pwsh) and the five fixed PowerShell scripts run for real in `tools/win-snippets.test.mjs` (both Windows CI only), the restart list U6, the 1.14.0 shared keys folder K20-K25 (`tests/keys-shared.test.tsx`: two OS users over one file system, the group-writable write, liveness by `/proc` or the lease, the 3-then-6 cap, the order, the guard) with K25 and T1 in `tools/` (the sync into the shared folder; two real users in CI only), and the 1.13.3 automatic restart A1-A8 (`tests/auto-restart.test.tsx`: two quiet checks, each blocker alone, the recheck, the loop guard by the starter's run, the Stop list kept in `$.state`) (`tests/restart.test.tsx`: the starter check against the parent pid, the marker and `exit`, a refused exit, a running turn, running agents, the mark of a newer Claude or mod) with the starter's S1 cases in `tools/claude-run.test.mjs`. The 1.7.0 wake tests run with
the 1-hour period; their world starts from a session the person turned off.

The harness cannot see where a transcript scroll goes (no `on('ui.scroll')` hook is reached by a press): a press is seen by
the toast of the engine's rejection, and the target of a row is tested on `questionPress` and `pinPress` with a fake scroll.

R4 (`tests/account-retry.test.tsx`, "a timer a draw started was refused…") was a flake: a period moved on before the timer asked
for it fired nothing. Since 1.11.2 the test waits for the timer (`untilPeriod`) before each period; ten runs in a row were green.

1.16.0 (relogin; plan `research/PLAN_agent_models_1_16_0.md`) adds these flows. Their world is `tests/relogin-fixtures.tsx`
(a fake `$` over a small file system and store, the starter as this Claude's parent, two keys, the usage and model endpoints); the
list's own draws go through the real band.
- A relogin on a key, RL1-RL1d (`tests/relogin.test.tsx`): the marker names the key with no `goOn`; the entry is on that key with
  the starter's pid and start before the exit and still counted for other sessions after the session end; a refused exit or a throw
  after the take empties the marker, puts the earlier entry back and removes the request; `keepLoginKey` does not run while a
  relogin is armed, and `restore` leaves an entry it did not write; an out key and a full key give their reason and write nothing.
- The checks, RL2-RL2d: no starter, a `-p` run, a running turn, running agents (the same key again within 10 s ends them, another
  key asks again, a lapsed confirmation asks again), another restart path busy, `claude-as` (a key login's own token is no
  `claude-as`), the dim reasons (out, full, the current login key by the login and not by `isCurrent`, a label the starter cannot
  read: only relogin is dim, the in-place pick still works), and `restart now` in a key-login session keeps the key.
- Back to the normal login, RL3-RL3c: a marker with no `login`, the entry removed at the session end, a refused exit keeps it; the
  button is shown only in a key-login session; every key row has one, dim without the starter with the reason in the note.
- The guard note, RL4: both texts, and relogin is not dim while the guard hides the requests. A starter that fell back, RL5: the
  new process says the relogin failed and drops the handed-over entry; a login that matches, or the normal login as asked, says nothing.
- The account row of a key login, AR1: `key login · <label> · <account>` and that key's reading, hidden or not (1.16.2).
- The low-limit notice, LN1-LN1e (`tests/relogin-notice.test.tsx`): a key login under 5% with `auto` off and another key high tells
  once and again only after it went back over 5%; `auto` on moves and tells nothing; no high key, or requests not hidden: nothing;
  a hidden normal login fetches its limits when stale (and not again within 10 minutes) and a window under 5% tells; not hidden, no
  key with room, or `claude-as`: no fetch and no notice.
- Relogin all, RA1-RA1g (`tests/relogin-all.test.tsx`): a press writes the request (the personal store key, the shared file; one
  each); a fresh quiet process of a guarded login (the account's mark, no turn yet) restarts on a key with room once, with the key's
  place handed to the starter, and a request written by the press of the shared folder is acted on end to end; a busy session moves
  later within the 10 minutes; one that turns busy between the marker and the exit does not exit and gives the place back; an old, future,
  older-than-the-process, malformed or oversized request, a key login, an unguarded login, `claude-as`, a `-p` run or no starter do
  nothing; no key with room is told once.
- The code reviews of 1.16.0, RV1-RV12 (`tests/relogin-review.test.tsx`) and RL3d: the normal row's `relogin` button pressed through the real
  list in a key-login session writes a marker with no `login` and ends the session (RL3d); a session with no answered turn hands no place
  over in relogin all, the 5% move, the limit move and a relogin by hand (and a relogin by hand writes no request for the new session), RV1-RV1c; a limit
  move whose starter fell back to the normal login: the new process drops the handed-over entry with no request, RV2; a turn that starts
  after the take stops a relogin by hand, relogin all and a limit move, the place is handed over before the last look at the prompt
  box, and a waiting limit move is tried again, RV3-RV3c; relogin all and the notice fill a key to 3, never the 6 of a full house, RV4-RV4b;
  a refused exit writes the earlier entry back with a fresh lease, RV5; a key login's moved entry is removed before its own key is taken
  again, RV6; the restart button and the version restart take the same claim as the other restart paths, RV7-RV7b; the notice needs the
  starter, RV8; a key login never sets or clears the account's guarded mark, RV9-RV9b; an error of relogin all is told once for its
  request, RV10; a request file over 1 KiB is skipped, RV11; the message of a login by its own token, RV12. The second code round: a move never takes a label the starter cannot read, so a usable key is chosen and no
  entry is left on the other (RV13); the relogin's request is kept by the run id, so the next process of a session with no turn (a new session) tells a starter's fallback (RV14); the request file is read with a bound of 1 KiB, so a file swapped in after the stat is ignored (RV15); the limit move of a normal login excludes such labels before it chooses, so it restarts on the usable key and takes no place on the other, and a session that picked one restarts nothing (RV16, RV16b).
- S5 (`tools/claude-run.test.mjs`, a fake `claude`): a relogin marker restarts the child on that key's token with
  `AGENT_MODELS_LOGIN_KEY` and no continue prompt, a second one moves it to another key, the marker without `login` brings the
  normal login back; the token is never printed or an argument.
Not covered: that the real engine ends the session and the real starter takes the place over (the owner checks 1-3 of the plan); the
limits fetch against the real endpoint; Windows (the PowerShell starter reads the same marker field as in 1.15.3).

1.16.1 (keys named by an email; plan `research/PLAN_agent_models_1_16_1.md`): one label rule, letters, digits and `. _ - @ +`, in the
mod (`isFileLabel`, also for the starter's key login in `hooks/restart.tsx`) and in both starters. EL1-EL3
(`tests/email-labels.test.tsx`): the rule takes an email and still refuses a space, `/`, `\`, a quote, a line break, a leading `-`,
`.` or `@`, an empty or 65-character name; a relogin on an email-named key writes the marker with that `login`; the starter's key
login named by an email is taken. S6 (`tools/claude-run.test.mjs`): a marker with an email `login` restarts the child on that key, and
`--key` with an email starts on it. S1 with a folder name that contains `AT` (`tools/claude-run.test.mjs`): the fake `claude` writes the time
where the marker says `@NOW@`, a text no path holds, so the marker's folder keeps its letters (CI run 47124913590 failed on `AT`). P3 (`tools/claude-run-ps1.test.mjs`, Windows CI): the PowerShell starter restarts on email-named
keys.

1.16.2 (the account row of a key login; plan `research/PLAN_agent_models_1_16_2.md`): KR1-KR2 (`tests/key-login-row.test.tsx`): a key login
whose requests are seen draws `key login · <label> · <account>` and that key's reading (a key in use in place draws that key); a model
request of a key login in the normal mode records the answer as the login key's reading, and the answer is returned unchanged. Not
covered: the real usage endpoint's 403 to a key's token (measured 2026-11-30, `research/claude_long_tokens.md`).

1.17.0 (relogin over the cap, `manual only` keys, row colours; plan `todo/PLAN_agent_models_1_17_0.md`): MO1-MO8 and MO6b
(`tests/key-manual.test.tsx`), written red first against 1.16.2. MO1: relogin on a full key (3/3, room on another) is not dim, the press
keeps the place (4/3) and the marker names the key; MO2: an out key stays dim with its reason and the starter is not asked; MO3: `takeKey`
without `force` still refuses a full key (cap 3 and 6), with `force` it keeps the place; MO4: the toggle writes and clears the flag in the
personal store and in the shared file `state/manual.<label>.json`, and a bad label is not flagged; MO5: in `auto` with the only key with
room flagged, the request takes an unflagged key (tier 6); MO6: `moveTarget` (limit move, 5% move, relogin all) and `hasKeyWithRoom` skip
a flagged key; MO6b: with the only free key flagged, `keyLoginTarget` and the limit retry find no target and take nothing, and the cap
tier is 6 over the unflagged keys; MO7: the relogin button and the in-place press still take a flagged key; MO8: an out row is grey, a
full row uses `FULL_COLOR` (grey-blue), an ok row neither, and a `manual only` button stands on each row. MO2, MO3's refusals and MO7 pass
on 1.16.2 as well (they guard what must not change). The review fixes add MO9-MO9d (a forced relogin's place is adopted by the new
process: the personal store, the lease path with the tick renewing it for 5 minutes, a request in auto, and a key login with no entry),
MO10 (a flag read that fails keeps the key out; a missing flag is not a flag), MO11 (reacquiring the current key counts the cap over the
automatic keys), MO12 (the limit retry never follows a parallel request onto a flagged key) and MS1-MS3 (`tools/manual-only-scan.test.mjs`:
`chooseKey` and `nextKey` are called only from the allowed functions, `nextKey` and `hasKeyWithRoom` call the filter, and the scan finds a
planted call, also split over lines or spaced). CF1-CF3 (`tests/case-files.test.tsx`, 1.19.1, and a Windows round trip of the two file forms in `tools/win-snippets.test.mjs`): two labels that differ only in case keep five apart state files (reading, probing, manual) whose names fold to five on a case-blind file system and hold no upper-case letter; a lower-case label keeps its 1.19.0 file name; the file form is one per label. WP-GAP (`tests/wake-prompts.test.tsx`, 1.19.2): two spaces between a row's pause button and its text, on the default row and a user's row. Round 2: MO13 (only `{"manual":true}` or `true` is a flag; another shape throws, the key stays out and the toggle clears it), MO14 (the list reads the flags together). Not covered: the look of the colours in a real terminal (the owner checks).

1.18.0 (the wake prompts list; plan `research/PLAN_agent_models_1_18_0.md`): WP1-WP8, WP7b-WP7d (`tests/wake-prompts.test.tsx`):
the `wake ▾` button opens the list and no longer turns the wake off (the `wake: on` row does, with the same off mark); the default row
can only be paused; a wake sends `WAKE_TEXT` alone, or the active prompts joined by a blank line in one submit (a paused one left out,
the default paused, all paused sends nothing and the timer moves on); edit, up, down, delete, the 20-prompt and 4000-character limits;
a broken stored value is the default; the list kept in the store survives the loss of the band's copy and the next wake sends the
same text; the last fifty sent texts are kept in the store, so after a restart of the mod and an edit of the list the transcript line
of the wake is still no question of the `last answer` list; opening `wake ▾` closes the tasks, messages, login, restart and last
answer views and each of them closes it. The 1.7.0 and 1.12.0 wake tests (`tests/wake.test.tsx`, `tests/wake-default.test.tsx`) turn
the wake off and on through the list's row (`pressWake` in `tests/wake-fixtures.tsx` opens the list, presses the row and closes it)
and expect the labels with the arrow. The review fixes R3-R9 (`tests/wake-review.test.tsx`): a stored list that breaks a rule reads as the default as a whole; a send is dropped when the session id changed or the wake went off while the list was read; a store write that timed out cannot land after a newer change; a wake in flight is known to the question list but stored as sent only once accepted, a refused one never; an unfinished edit survives a close; the "wake: on" message quotes what the stored list sends; the sent text stays in memory when the store cannot be read. Round 2: R10 a person's prompt while the send reads the list sends nothing; R11, R11b a wake in flight is known only in its session and a session end drops the marker; R12 a submission declared lost loses its marker; R13 the add field and button are dim (`loading…`) until the list is loaded. Not covered: the real engine's draw of the list on the desktop surface (the owner's check).

1.19.0 (one `messages ▾` button; plan `research/PLAN_agent_models_1_19_0.md` once promoted, now `todo/PLAN_agent_models_1_19_0.md`): MM1-MM8
(`tests/messages-menu.test.tsx`): the account row has `messages ▾` first and no `last answer ▾`; a press opens the menu (`from the start`,
`from the end`) and a second press closes it; `from the start` opens the viewer; `from the end` opens the answer list (the
question and the pins); 1.19.2 (`todo/PLAN_agent_models_1_19_2.md`): in both the two items stay drawn, the open one marked `● `, and MM9 switches from
one to the other and back (a press on the marked item keeps its view; `messages ▴` closes the view and the items); MM10: the items row's width (38 cells; the reason added on the main screen), which the viewer counts above its page (V1, T14b, L-C15, A9 and W12 count that row); MM11: a refused read of the list flag on `from the end` leaves the menu open and opens no list; when Claude Code is not in fullscreen mode `from the end` is dim with its reason (`jumps to an answer need the fullscreen view`), does nothing, and the other
item works; the menu closes the tasks, login and restart lists and each of them closes it; a press on `messages ▴` closes the answer list, and the
viewer; MM8: a refused read of the menu's flag draws the band with the menu closed; L8c (`tests/answer-list.test.tsx`): a list stored open and hidden when not fullscreen is still closed by the next `messages` press with a refused tasks write. The existing viewer, answer-list, tasks, account and wake cases keep what they checked, with their entry press changed to the menu
(`tests/messages-fixtures.tsx`: `openFromStart`, `openFromEnd`, `pressMessages`); the cells of the open viewer's account row now count `messages ▴`
and not `last answer ▾` (T14, A9). A press on `messages ▴` while the viewer loads closes it (the button is no longer dim while loading), so the
two-presses-in-a-row case (the read runs once) is a second press on the menu's item that begins together with the first. Not covered: that the real
engine draws the menu under the row on the desktop surface (the owner's check).

1.20.0 (global wake prompts; plan `todo/PLAN_agent_models_1_20_0.md`): GW1-GW17 with GW10b (`tests/wake-global.test.tsx`; a second session is another session id on the same store, `startSession`; the keys and ids are read from the production functions or the store): GW1 `global` moves a prompt to `wake/global` and out of the session list, this session keeps its state and its next wake sends what it sent; GW2 a second session shows it paused and does not send it, a play there sends it from that session only; GW3 `on in all sessions` (it raises `onRev` by one) makes it active in every session (an older pause no longer counts, the other key is not written, a session started later sends it) and a later pause is that session's only; GW4 `make local` brings it back with its state and removes it from `wake/global`; GW5 edit, delete, up and down of a global row are seen in both sessions; GW6 the order of a wake (default, own active, global active), one submit, all paused sends nothing; GW7 a broken `wake/global` reads as empty, an old session value has no `global` map, an unknown global id is ignored, a refused read of `wake/global` sends the session's own texts; GW8 the drop-down opens under its row and closes on a second press or any other press, the 21st global prompt is refused with the note; GW9 two spaces after a row's pause button on local and global rows, the `global · ` mark only on a global row; GW10 a first write that fails changes nothing, a second write that fails leaves the prompt in both keys and the wake sends the text once, `make local` with 20 local prompts is refused before any write; GW10b `make local` keeps this session's state of the prompt in its first write, so with the `wake/global` write denied a prompt the person paused is not sent; GW11 a write that another session's write overtook is read back, redone once on the new value (both prompts are in the key, the session list uses the redone id), and lost again it says `Not saved: another session changed the global prompts; try again` and moves nothing; GW12 the rule has no clock (a pause and then `on in all sessions` in the same ms is active, `on in all sessions` and then a pause with the clock moved back is paused); GW13 a refused re-read of `wake/global` at the open keeps the rows and sets the dim note; GW14 an open list shows another session's change after a tick without reopening, one read of the key per tick; GW15 a retry of `global` after a half-done move reuses the global prompt with the same text (one copy, no local copy, the state kept); GW16 a wake whose read of `wake/global` is refused sends the own texts and says so in a message; GW17 the edit draft of a global prompt that another session deleted goes to the add field with a note. Checked by breaking the code: without the rule that a text is sent once GW10 fails, without the read-back GW11 fails, with the sessions' own states ignored six of the eleven fail; GW10b was red against the first write that dropped the state (the state was gone), GW14 and GW13 against a copy read only at the open. Not covered: two real sessions of two OS processes writing `wake/global` at the same instant (`$.store` has no compare-and-set; the read-back narrows the window, it does not close it: B reads, A writes and reads back, B's write lands), and the real engine's draw of the drop-down on the desktop surface (the owner's check).

What the mod cases do not prove: that the engine of a later Claude Code version still accepts the mod. The type check is
the engine's own, in `claude plugin validate --json`; `tools/type-baseline.json` holds the 148 findings of the pinned
2.1.330 and can only shrink.

## The other checks of CI

`claude plugin validate .` (the marketplace root), `claude plugin validate --json plugins/agent-models` with
`node tools/type-baseline.mjs`, the family checks (`plan-lifecycle`, `adapter-check`, `pin-check` of the mounted
conventions) and `actionlint`. Each is a command that exits 1 with the finding named.

`pin-check` runs with `--warn` on a pull request (a lagging pin is reported, the job stays green, because a Dependabot bump
is usually on its way) and strict on a push to main. The workflow `conventions-pin-schedule.yml` runs it strict every
week: a pin that still lags then turns red. Dependabot (`.github/dependabot.yml`, `gitsubmodule`) opens the bump PR; no
automatic merge is installed.
