# todo — open plans

Plans for work that is not finished. A finished plan moves to `research/` with status `IMPLEMENTED <date>`.
The plan that moved the `agent-models` mod here is kept in `dew_flow_conventions` (`todo/PLAN_dew_flow_mods.md`);
this folder holds this repository's side of it.

## Currently open

| Plan | Status | Scope |
|---|---|---|
| [PLAN_from_conventions.md](PLAN_from_conventions.md) | plan only (2026-11-23) | the stories this repository carries from the move: the copy and its proof (story 2.1), then the release gate and the first promotion (2.2, 2.3) |
| [PLAN_agent_models_1_16_0.md](PLAN_agent_models_1_16_0.md) | implemented on branch feat/agent-models-1-16-0-relogin, in review (2026-12-03) | agent-models 1.16.0: relogin on a key by hand (and back to the normal login), relogin all idle sessions onto keys, a low-limit notice, the login source in the account row |
| [PLAN_agent_models_1_16_1.md](PLAN_agent_models_1_16_1.md) | implemented on branch fix/agent-models-1-16-1-email-labels, in review (2026-12-03) | agent-models 1.16.1: relogin works on keys named by an email (`@` and `+` in the one label rule of the mod and both starters) |

## Follow-ups (no plan yet)

| Follow-up | Why | Who decides |
|---|---|---|
| agent-models: the tasks lists of other sessions | 1.10.0 keeps each session's notes in the store until the owner removes them. Nothing shows or cleans the lists of sessions that are never resumed; at the store's limit an add is refused and the line counts the other sessions' lists | the owner |
| agent-models: `claude` by its full path on Windows | 1.15.4 runs `node` by the full path WIN_NODE finds; the account read and the status line (`hooks/prompts.ts`, `STATUS_ARGV`) still start `claude` by its name, which on Windows is looked for in the session's folder first (the Opus code review of 1.15.4) | the owner |
| SonarCloud for this repository | Not set up on purpose. The first version ran a job that executed pull request code before the step that receives `SONAR_TOKEN`, and `.agents/PROJECT.md` says "No credential in CI". Two ways remain: SonarCloud's automatic analysis (no job here), or a job that runs on `push` to `main` only and runs no pull request code | the owner |
