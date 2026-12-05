# todo — open plans

Plans for work that is not finished. A finished plan moves to `research/` with status `IMPLEMENTED <date>`.
The plan that moved the `agent-models` mod here is kept in `dew_flow_conventions` (`todo/PLAN_dew_flow_mods.md`);
this folder holds this repository's side of it.

## Currently open

| Plan | Status | Scope |
|---|---|---|
| [PLAN_agent_models_1_17_0.md](PLAN_agent_models_1_17_0.md) | plan only (2026-12-05) | agent-models 1.17.0: relogin over the cap, `manual only` keys, grey-blue full rows |
| [PLAN_agent_models_1_18_0.md](PLAN_agent_models_1_18_0.md) | plan only (2026-12-05) | agent-models 1.18.0: `wake ▾`: a list of wake prompts (add, edit, delete, pause/play; a fixed default) |
| [PLAN_agent_models_1_19_0.md](PLAN_agent_models_1_19_0.md) | plan only (2026-12-05) | agent-models 1.19.0: one `messages ▾` button: from the start, from the end |
| [PLAN_from_conventions.md](PLAN_from_conventions.md) | plan only (2026-11-23) | the stories this repository carries from the move: the copy and its proof (story 2.1), then the release gate and the first promotion (2.2, 2.3) |

## Follow-ups (no plan yet)

| Follow-up | Why | Who decides |
|---|---|---|
| agent-models: the tasks lists of other sessions | 1.10.0 keeps each session's notes in the store until the owner removes them. Nothing shows or cleans the lists of sessions that are never resumed; at the store's limit an add is refused and the line counts the other sessions' lists | the owner |
| agent-models: `claude` by its full path on Windows | 1.15.4 runs `node` by the full path WIN_NODE finds; the account read and the status line (`hooks/prompts.ts`, `STATUS_ARGV`) still start `claude` by its name, which on Windows is looked for in the session's folder first (the Opus code review of 1.15.4) | the owner |
| agent-models: the starter test S1 can fail by its temp folder's name | S1 failed once in CI (run 47124913590, attempt 1, on PR #36; the re-run passed). Cause, read in the log: the fake `claude` in `tools/claude-run.test.mjs` replaces every `AT` in the marker body with the time (`${body//AT/$now}`), and the marker's `cwd` is the random temp folder (`/tmp/claude-run-zJdATq/work`). That `cwd` became a folder that does not exist, `bin/claude-run.sh` could not go there, and the second start did not happen. Every random folder name that contains `AT` fails it (about 1 run in 750). Fix: a placeholder that cannot be in a path (for example `@NOW@`) in the fake and in `marker`, with a test that uses a folder name with `AT`, seen RED first. The starter itself is right | the owner |
| agent-models: key labels that differ only in letter case on Windows | The shared folder's state files are named by the label (`state/reading.<label>.json`, `state/probing.<label>.json`, `hooks/keys-store.ts`). Windows file names ignore letter case, so two keys whose labels differ only in case (for example `A@x.com` and `a@x.com`) share one reading and one probing file there; the starters match the label with case (`-ceq`, `jq ==`). Older than 1.16.1 (the PowerShell tests already use `K4` and `k4`); more likely since 1.16.1, because emails are often written in different cases (the Opus code review of 1.16.1). Ways: refuse such a pair in the keys file, or name the files by a hash of the label | the owner |
| SonarCloud for this repository | Not set up on purpose. The first version ran a job that executed pull request code before the step that receives `SONAR_TOKEN`, and `.agents/PROJECT.md` says "No credential in CI". Two ways remain: SonarCloud's automatic analysis (no job here), or a job that runs on `push` to `main` only and runs no pull request code | the owner |
