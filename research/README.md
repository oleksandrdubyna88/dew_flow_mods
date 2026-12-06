# research

What this repository is and how it works, once it exists as built. The design record of the move of the
`agent-models` mod is kept in `dew_flow_conventions` (`research/dew_flow_mods_probe_E1.md`).

| Document | What exists |
|---|---|
| [architecture.md](architecture.md) | The marketplace, the `main` and `release` refs and the gate that moves `release`, how a machine gets the mod, the interaction with `dew_flow_conventions`, CI |
| [module_marketplace.md](module_marketplace.md) | The catalog, the byte copy of the mod, the copy proof C1, the type baseline and the binary finder, the release gate (promote-release, mods-gate, the rulesets and settings as data) |
| [module_tests.md](module_tests.md) | The two harnesses (`npm test` for the tools, `claude plugin test` for the mod), the flows each covers, where they run in CI, the known R4 flake |
| [PLAN_agent_models_1_7_0.md](PLAN_agent_models_1_7_0.md) | IMPLEMENTED 2026-11-25: mod 1.7.0, the `wake` button that sends `продолжай автономно` every 2 hours (the claim, one wake in flight, the probe) |
| [PLAN_agent_models_1_8_0.md](PLAN_agent_models_1_8_0.md) | IMPLEMENTED 2026-11-25: mod 1.8.0, the `last answer` list with the last three questions, a separator and the pins (the rebuild at settle, list open and session start) |
| [PLAN_agent_models_1_8_1.md](PLAN_agent_models_1_8_1.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.8.1: the wake text is never a question in the `last answer` list |
| [PLAN_agent_models_1_9_0.md](PLAN_agent_models_1_9_0.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.9.0: the `last answer` list keeps every question in order and drops rows a compaction removed |
| [PLAN_agent_models_1_10_0.md](PLAN_agent_models_1_10_0.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.10.0: the tasks notes are kept on disk, per session, until the owner removes them |
| [PLAN_agent_models_1_11_0.md](PLAN_agent_models_1_11_0.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.11.0: sign-in with long-lived keys, a login list, and automatic key rotation at the limit |
| [PLAN_agent_models_1_11_1.md](PLAN_agent_models_1_11_1.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.11.1: say so when the organization's guard hides model requests from the mod |
| [PLAN_agent_models_1_11_2.md](PLAN_agent_models_1_11_2.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.11.2: the picked key at once, every limit window, one name per row |
| [PLAN_agent_models_1_12_0.md](PLAN_agent_models_1_12_0.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.12.0: the wake every hour, on by default, a new wake text |
| [PLAN_agent_models_1_13_0.md](PLAN_agent_models_1_13_0.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.13.0: a restart button that brings the same session back, and the "restart needed" mark |
| [PLAN_agent_models_1_13_1.md](PLAN_agent_models_1_13_1.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.13.1: the restart starter set up from the button (no hand edit of ~/.bashrc) |
| [PLAN_agent_models_1_13_2.md](PLAN_agent_models_1_13_2.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.13.2: messages at the top right — a mod update, the hourly wake, a key switch |
| [PLAN_agent_models_1_13_3.md](PLAN_agent_models_1_13_3.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.13.3: the automatic restart (`auto` button) |
| [PLAN_agent_models_1_14_0.md](PLAN_agent_models_1_14_0.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.14.0: the shared keys folder `/home/claude-keys`, and 3 sessions per key (6 when none has room) |
| [PLAN_agent_models_1_15_0.md](PLAN_agent_models_1_15_0.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.15.0: native Windows — the restart, the auto restart, the keys and the shared folder |
| [PLAN_agent_models_1_15_1.md](PLAN_agent_models_1_15_1.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.15.1: under 5% left switch; at Claude's own limit, restart the session with a key as the login |
| [PLAN_agent_models_1_15_2.md](PLAN_agent_models_1_15_2.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.15.2: a key login moves to the next key — at its limit, and under 5% left |
| [PLAN_agent_models_1_15_3.md](PLAN_agent_models_1_15_3.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.15.3: the key login on Windows (the limit restart, the key-login moves, `-Key`) |
| [PLAN_agent_models_1_15_4.md](PLAN_agent_models_1_15_4.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.15.4: on Windows the `messages` list runs `node` by its full path |
| [PLAN_agent_models_1_15_6.md](PLAN_agent_models_1_15_6.md) | IMPLEMENTED 2026-12-02: agent-models mod 1.15.6: the key switch and the restart check work again on Claude Code 2.1.334 (its own `/proc/<pid>/stat` read through `cat` after an UNHELD refusal) |
| [PLAN_agent_models_1_15_5.md](PLAN_agent_models_1_15_5.md) | IMPLEMENTED 2026-12-01: agent-models mod 1.15.5: a slash command with text is shown in the `messages` list, whole and with its line breaks |
| [PLAN_agent_models_1_16_0.md](PLAN_agent_models_1_16_0.md) | IMPLEMENTED 2026-12-03: agent-models mod 1.16.0: relogin on a key by hand (and back to the normal login), relogin all idle sessions onto keys, a low-limit notice, the login source in the account row |
| [PLAN_agent_models_1_16_1.md](PLAN_agent_models_1_16_1.md) | IMPLEMENTED 2026-12-03: agent-models mod 1.16.1: relogin works on keys named by an email (`@` and `+` in the one label rule of the mod and both starters) |
| [PLAN_agent_models_1_16_2.md](PLAN_agent_models_1_16_2.md) | IMPLEMENTED 2026-12-04: agent-models mod 1.16.2: the account row of a key login shows the key and its reading, never `limits unavailable` |
| [PLAN_agent_models_1_17_0.md](PLAN_agent_models_1_17_0.md) | IMPLEMENTED 2026-12-05: agent-models mod 1.17.0: relogin over the cap, `manual only` keys, grey-blue full rows |
| [PLAN_agent_models_1_18_0.md](PLAN_agent_models_1_18_0.md) | IMPLEMENTED 2026-12-05: agent-models mod 1.18.0: `wake ▾`: a list of wake prompts (add, edit, delete, pause/play; a fixed default) |
| [PLAN_agent_models_1_19_0.md](PLAN_agent_models_1_19_0.md) | IMPLEMENTED 2026-12-05: agent-models mod 1.19.0: one `messages ▾` button: from the start, from the end |
| [PLAN_agent_models_1_19_1.md](PLAN_agent_models_1_19_1.md) | IMPLEMENTED 2026-12-05: agent-models mod 1.19.1: keys whose names differ only in letter case keep their own state files on Windows |
| [PLAN_agent_models_1_19_2.md](PLAN_agent_models_1_19_2.md) | IMPLEMENTED 2026-12-05: agent-models mod 1.19.2: the `messages ▾` items stay visible (the open one marked); a gap after a wake prompt's pause button |
| [PLAN_agent_models_1_20_0.md](PLAN_agent_models_1_20_0.md) | IMPLEMENTED 2026-12-05: agent-models mod 1.20.0: global wake prompts (every session of this OS user), `on in all sessions` |
| [PLAN_agent_models_1_20_1.md](PLAN_agent_models_1_20_1.md) | IMPLEMENTED 2026-12-05: agent-models mod 1.20.1: `tasks (n) ▾` opens and closes the notes list |

Open work is in [todo](../todo/README.md).
