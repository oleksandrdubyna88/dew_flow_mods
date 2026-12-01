# todo — open plans

Plans for work that is not finished. A finished plan moves to `research/` with status `IMPLEMENTED <date>`.
The plan that moved the `agent-models` mod here is kept in `dew_flow_conventions` (`todo/PLAN_dew_flow_mods.md`);
this folder holds this repository's side of it.

## Currently open

| Plan | Status | Scope |
|---|---|---|
| [PLAN_agent_models_1_12_0.md](PLAN_agent_models_1_12_0.md) | approved (2026-11-30), building | mod 1.12.0: the wake every hour, on by default, a new wake text (the owner, 2026-11-30) |
| [PLAN_agent_models_1_13_0.md](PLAN_agent_models_1_13_0.md) | approved (2026-11-30), building | mod 1.13.0: a restart button that brings the same session back (the claude-run starter), and the "restart needed" mark (the owner, 2026-11-30) |
| [PLAN_agent_models_1_13_1.md](PLAN_agent_models_1_13_1.md) | approved (2026-12-01), building | mod 1.13.1: the restart starter set up from the button — one press, or copy the lines (the owner, 2026-12-01) |
| [PLAN_agent_models_1_15_3.md](PLAN_agent_models_1_15_3.md) | approved (2026-12-01) | mod 1.15.3: the key login on Windows (the limit restart, the key-login moves, claude-run.ps1 -Key) |
| [PLAN_agent_models_1_15_2.md](PLAN_agent_models_1_15_2.md) | draft (2026-12-01) | mod 1.15.2: a key login moves to the next key at its limit and under 5% left (the owner, 2026-12-01) |
| [PLAN_agent_models_1_15_1.md](PLAN_agent_models_1_15_1.md) | approved (2026-12-01), building | mod 1.15.1: the engine's own usage check with the session's key; under 5% left auto moves (the owner, 2026-12-01) |
| [PLAN_agent_models_1_15_0.md](PLAN_agent_models_1_15_0.md) | approved (2026-12-01), building | mod 1.15.0: native Windows — restart (PowerShell starter), auto restart, keys, shared folder (the owner, 2026-12-01) |
| [PLAN_agent_models_1_14_0.md](PLAN_agent_models_1_14_0.md) | approved (2026-12-01), building | mod 1.14.0: the shared keys folder /home/claude-keys by default; 3 sessions per key, 6 when none has room (the owner, 2026-12-01) |
| [PLAN_agent_models_1_13_3.md](PLAN_agent_models_1_13_3.md) | approved (2026-12-01), building | mod 1.13.3: the automatic restart — the `auto` button (the owner, 2026-12-01) |
| [PLAN_agent_models_1_13_2.md](PLAN_agent_models_1_13_2.md) | approved (2026-12-01), building | mod 1.13.2: messages at the top right — a mod update, the hourly wake, a key switch (the owner, 2026-12-01) |
| [PLAN_agent_models_1_11_2.md](PLAN_agent_models_1_11_2.md) | approved (2026-11-30), building | mod 1.11.2: the picked key at once, every limit window, one name per row (the owner, 2026-11-30) |
| [PLAN_agent_models_1_11_1.md](PLAN_agent_models_1_11_1.md) | approved (2026-11-30), building | mod 1.11.1: say so when the organization's guard hides model requests from the mod (the owner, 2026-11-30) |
| [PLAN_agent_models_1_11_0.md](PLAN_agent_models_1_11_0.md) | approved (2026-11-30), building | mod 1.11.0: sign-in with long-lived keys, a login list, and automatic key rotation at the limit (the owner, 2026-11-30) |
| [PLAN_agent_models_1_10_0.md](PLAN_agent_models_1_10_0.md) | approved (2026-11-29), building | mod 1.10.0: the tasks notes are kept on disk per session and go away only when the owner removes them (the owner, 2026-11-29) |
| [PLAN_from_conventions.md](PLAN_from_conventions.md) | plan only (2026-11-23) | the stories this repository carries from the move: the copy and its proof (story 2.1), then the release gate and the first promotion (2.2, 2.3) |
| [PLAN_agent_models_1_9_0.md](PLAN_agent_models_1_9_0.md) | approved (2026-11-27), building | mod 1.9.0: the `last answer` list keeps every question in order (also those typed while Claude works) and drops rows a compaction removed (the owner, 2026-11-27) |
| [PLAN_agent_models_1_8_1.md](PLAN_agent_models_1_8_1.md) | approved (2026-11-25), building | mod 1.8.1: the wake text `продолжай автономно` is never a question in the `last answer` list (the owner, 2026-11-25) |

## Follow-ups (no plan yet)

| Follow-up | Why | Who decides |
|---|---|---|
| agent-models: the tasks lists of other sessions | 1.10.0 keeps each session's notes in the store until the owner removes them. Nothing shows or cleans the lists of sessions that are never resumed; at the store's limit an add is refused and the line counts the other sessions' lists | the owner |
| SonarCloud for this repository | Not set up on purpose. The first version ran a job that executed pull request code before the step that receives `SONAR_TOKEN`, and `.agents/PROJECT.md` says "No credential in CI". Two ways remain: SonarCloud's automatic analysis (no job here), or a job that runs on `push` to `main` only and runs no pull request code | the owner |
