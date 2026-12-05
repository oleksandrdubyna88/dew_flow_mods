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
| [PLAN_agent_models_1_19_1.md](PLAN_agent_models_1_19_1.md) | plan only (2026-12-05) | agent-models 1.19.1: keys whose names differ only in letter case keep their own state files on Windows |
| [PLAN_agent_models_1_19_2.md](PLAN_agent_models_1_19_2.md) | plan only (2026-12-05) | agent-models 1.19.2: the `messages ▾` items stay visible (the open one marked); a gap after a wake prompt's pause button |
| [PLAN_agent_models_1_20_0.md](PLAN_agent_models_1_20_0.md) | approved; built on its branch, not released (2026-12-05) | agent-models 1.20.0: global wake prompts (every session of this OS user), `on in all sessions` |
| [PLAN_agent_models_1_20_1.md](PLAN_agent_models_1_20_1.md) | approved; built on its branch, not released (2026-12-05) | agent-models 1.20.1: `tasks (n) ▾` opens and closes the notes list |
| [PLAN_from_conventions.md](PLAN_from_conventions.md) | plan only (2026-11-23) | the stories this repository carries from the move: the copy and its proof (story 2.1), then the release gate and the first promotion (2.2, 2.3) |

## Follow-ups (no plan yet)

| Follow-up | Why | Who decides |
|---|---|---|
| agent-models: wall-clock budgets in the mod suite under heavy load | L5 was found and fixed 2026-12-05. It also failed on a quiet machine (load 3), so the cause was not the load. The runner starts each test file in its own child process and runs them side by side, and the engine gives a `command.run` hook a 10 s wall-clock budget. L5 held its fake `/login` open over 20 minutes of the mock clock (600 periods of the 2 s draw timer). With the CPU shared, that took 10.7 s, so the engine skipped the hook ("exceeded 10000ms budget"). Now its check after the ceiling advances 2 minutes; 3 full runs at load 13-20 passed, L5 at 7.1-7.8 s. Still open: A7 and A11b (`tests/account.test.tsx`) passed their 5 s test budget on the quiet machine and failed only at load about 38. Measure their time in a full run under load; if a held hook or a long mock-clock advance is the cause, cut the held time as L5 did | the agent |
| agent-models: the tasks lists of other sessions | 1.10.0 keeps each session's notes in the store until the owner removes them. Nothing shows or cleans the lists of sessions that are never resumed; at the store's limit an add is refused and the line counts the other sessions' lists | the owner |
| agent-models: `claude` by its full path on Windows | 1.15.4 runs `node` by the full path WIN_NODE finds; the account read and the status line (`hooks/prompts.ts`, `STATUS_ARGV`) still start `claude` by its name, which on Windows is looked for in the session's folder first (the Opus code review of 1.15.4) | the owner |
| SonarCloud for this repository | Not set up on purpose. The first version ran a job that executed pull request code before the step that receives `SONAR_TOKEN`, and `.agents/PROJECT.md` says "No credential in CI". Two ways remain: SonarCloud's automatic analysis (no job here), or a job that runs on `push` to `main` only and runs no pull request code | the owner |
