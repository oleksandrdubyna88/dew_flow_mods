# PLAN — agent-models mod 1.15.5: a slash command with text is shown in the `messages` list, whole and with its line breaks

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.15.5 on 2026-12-01 (PR #27, `60fc440`, tag `agent-models--v1.15.5`). Deviations: 1 change after approval, recorded with its cause under `Plan changes` below (with the review records). Owner checks: not reported back one by one. (Before: APPROVED 2026-12-01 (the owner); in review.) Scope: `plugins/agent-models/` (`hooks/prompts.ts` `cleanPrompts`,
> `hooks/notes.ts`, version 1.15.5, tests), `research/module_tests.md`, `research/module_marketplace.md`, `todo/README.md`.
> Parent: the mod at `43f00ab` (1.15.4).

## Plan changes

> Epoch 1 · approved 2026-12-01 · by owner · state: closed

  (The owner, 2026-12-01: "each message in messages must keep its formatting and be shown whole, not line by line" — about a
  long prompt that seemed cut into 8 messages with its line breaks gone.)

  Change 1 (2026-12-01, the code reviews: coai proceed, 5 findings; Opus, 2 findings): a command is shown in the `messages`
  list only (`viewerPrompts`, both roads); the `last answer` questions keep `cleanPrompts` unchanged (a command counted as a question
  could switch that list to its fallback, and could settle another prompt's sending entry); only a row that starts with
  `<command-message>` is a command (a plugin or skill command the person typed; a local one like `/model opus` starts with
  `<command-name>` and stays out, as does a notification that quotes command tags); the text is read from the raw row, before
  reminder blocks are stripped, so nothing typed is lost.

## Goal

Seen on AI1 dev3 (2026-12-01, session `29b4ce2a…`): the owner's long prompt (40 lines) was the text of a slash command,
`/feature-dev:feature-dev <text>`. The log keeps it as one user row, `<command-message>…</command-message>`
`<command-name>/feature-dev:feature-dev</command-name>` `<command-args><the text as typed, line breaks kept></command-args>`.
`cleanPrompts` drops every row that starts with a command tag (`WRAPPER_TAGS`), so the long prompt was not in the list at all;
the 8 entries shown were the owner's other, one-line prompts, which looked like its pieces.

## Design

- In `cleanPrompts` (used by both roads of the `messages` list and by the `last answer` questions): a row that holds
  `<command-name>X</command-name>` and a `<command-args>Y</command-args>` whose text is not empty becomes one message
  `X Y` — the command's name, a space, and the text exactly as typed (line breaks, indents and blank lines kept; only the ends
  trimmed). A command row with empty or no args (`/login`, `/clear`, the mod's own) stays out, as today. Other wrapper rows
  (`task-notification`, `local-command-*`) stay out.
- The list already draws a message's lines as they are (`textRows`, the viewer's page); nothing else changes.
- Version 1.15.5: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `messages: a slash command with text is shown whole`.

## Tests

- **C1** `cleanPrompts`: the `/feature-dev:feature-dev` row with a multi-line text (blank lines, indents) gives one message
  `/feature-dev:feature-dev <text>` with every line; the tags in any order; `/login` with empty args, a row with no args, and
  `local-command-stdout` stay out (F3 holds).
- **C2** the viewer through the log road: the command's message is one entry whose page shows its lines.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner sees
the long prompt whole in `messages`; this plan moved to `research/` as IMPLEMENTED.
