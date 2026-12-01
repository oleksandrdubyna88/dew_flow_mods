# todo — open plans

Plans for work that is not finished. A finished plan moves to `research/` with status `IMPLEMENTED <date>`.
The plan that moved the `agent-models` mod here is kept in `dew_flow_conventions` (`todo/PLAN_dew_flow_mods.md`);
this folder holds this repository's side of it.

## Currently open

| Plan | Status | Scope |
|---|---|---|
| [PLAN_agent_models_1_15_4.md](PLAN_agent_models_1_15_4.md) | approved (2026-12-01) | mod 1.15.4: on Windows the messages list runs node by its full path |
| [PLAN_agent_models_1_15_5.md](PLAN_agent_models_1_15_5.md) | approved (2026-12-01) | mod 1.15.5: a slash command with text is shown whole in the messages list |
| [PLAN_from_conventions.md](PLAN_from_conventions.md) | plan only (2026-11-23) | the stories this repository carries from the move: the copy and its proof (story 2.1), then the release gate and the first promotion (2.2, 2.3) |

## Follow-ups (no plan yet)

| Follow-up | Why | Who decides |
|---|---|---|
| agent-models: the tasks lists of other sessions | 1.10.0 keeps each session's notes in the store until the owner removes them. Nothing shows or cleans the lists of sessions that are never resumed; at the store's limit an add is refused and the line counts the other sessions' lists | the owner |
| agent-models: `claude` by its full path on Windows | 1.15.4 runs `node` by the full path WIN_NODE finds; the account read and the status line (`hooks/prompts.ts`, `STATUS_ARGV`) still start `claude` by its name, which on Windows is looked for in the session's folder first (the Opus code review of 1.15.4) | the owner |
| SonarCloud for this repository | Not set up on purpose. The first version ran a job that executed pull request code before the step that receives `SONAR_TOKEN`, and `.agents/PROJECT.md` says "No credential in CI". Two ways remain: SonarCloud's automatic analysis (no job here), or a job that runs on `push` to `main` only and runs no pull request code | the owner |
