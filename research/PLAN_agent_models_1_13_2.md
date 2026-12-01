# PLAN — agent-models mod 1.13.2: messages at the top right — a mod update, the hourly wake, a key switch

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.13.2 on 2026-12-01 (PR #18, `eab5448`, tag `agent-models--v1.13.2`). Deviations: no change after approval was recorded; what the reviews changed is in the review records of this plan, where present. Owner checks: the restart was verified on the owner's machine (2026-12-01). (Before: APPROVED 2026-12-01 (epoch 1, by reviewers: the coai plan round); build next.) Scope: `plugins/agent-models/`
> (`hooks/notes.ts` new, `hooks/keys.tsx`, `hooks/wake.tsx`, `hooks/restart.tsx`, `hooks/register.tsx`, version 1.13.2, the mod's
> tests), `README.md`, `research/module_tests.md`, `todo/README.md`. Parent: the mod at `902751c` (1.13.1). The owner allowed
> building, merging and deploying autonomously (2026-11-30); a merge waits while a promotion waits (it tags only main's tip).

## Plan changes

> Epoch 1 · approved 2026-12-01 · by reviewers · state: closed

  (The automatic restart moves to 1.13.3. This version is the owner's ask of 2026-12-01. The coai plan round (proceed): the
  seen version is recorded only after the message was shown. During the build the owner confirmed that the restart works and
  asked for one more message: after a restart, that the session was restored (design 5, test R1). The version is a constant
  `MOD_VERSION` (no file read at the start), held equal to `plugin.json` by `tools/mod-version.test.mjs`. The code reviews:
  nothing recorded shows only the loaded version's line; the wake's "on" once per process and the told key carried over a
  `/clear`; a refused key message is told again; the limit messages stay 4 s toasts; the restored id is the starter's (the
  parent check proves it).)

## Goal (the owner's words, 2026-12-01, translated from Russian)

"Can we add a message at the top right when the mod updates, that it turns on the wake-up every hour, and that the key switches
(when that happens)?"

## Design

All messages are `$.ui.toast` (a box over the transcript's top right corner, under the mod's name), shown for 15 s
(`NOTE_MS`; a click takes one off). Never in a `-p` run. A refused toast changes nothing.

1. **The mod was updated.** At the first session start of this process, the loaded version (`plugin.json`) is compared with the
   last version this OS user was shown (`$.store` `notes/seenVersion`); the loaded version is `MOD_VERSION`. Newer (or none recorded): one message
   `agent-models updated 1.11.2 → 1.13.2` and one short line per version between them, from a table in `hooks/notes.ts`
   (at most 4 lines, newest first), then, only when the message was shown, the store holds the loaded version. So every
   update is told once, in the first interactive session that loads it.
2. **A newer version is installed but not loaded.** When the restart mark (1.13.0) changes from none to `restart ↑ …`:
   `agent-models: Claude <v> (or the mod <v>) is installed — press restart to load it`. Once per new version per process.
3. **The hourly wake.**
   - When it turns on by default at a session start: `wake: on — after 1 hour of quiet it sends «…»; press wake to turn it off`.
   - When it sends: `wake: sent «проверь, что все начатое…» — the next after 1 hour of quiet`.
   - The existing refusals stay as they are.
4. **A key switch.** Whenever this session's key differs from the key last told for it (the first key of the session, a
   manual pick, an automatic switch at a limit, the normal login when no key is free): `key: <label>` for the first,
   `key: <old> → <new>` after that; at a limit the 1.11.0 text `<old> is out until … → <new>`. Told once per change, for model
   requests of the main session and of its subagents alike (they share the session's key). The token is never in a message.
5. **A restored session.** On a resumed launch the starter also passes `AGENT_MODELS_RESUMED=<session id>`; when the starter
   check passes and the id is this session's: `restart: session <first 8 of the id> restored in <folder>`. The variable leaves
   the process like the other two.

## Tests

- **M1** an update: seen 1.11.2, loaded 1.13.2 → one message with the versions between; the store then holds 1.13.2; the next
  start tells nothing; nothing recorded → the loaded version's line; a `-p` run tells and records nothing.
- **M2** the restart mark appearing tells once; the same mark again tells nothing.
- **M3** the wake on by default tells once at the start; a send tells the text and the next hour.
- **R1** a resumed launch of this session tells it was restored; another id tells nothing; the starter passes the id only on a
  resumed launch (S1).
- **M4** the first key, a manual pick, a switch at a limit and the fall back to the normal login each tell once; two requests
  on the same key tell nothing new.

## Owner checks (after the release)

1. After the update, the first new session shows `agent-models 1.13.2` with its line (nothing was recorded before 1.13.2; later
   updates show `agent-models updated <old> → <new>`).
3. After a `restart`, `restart: session <id> restored in <folder>`.
2. A new session shows the wake message; a key change shows `key: …`.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner
checks recorded; this plan moved to `research/` as IMPLEMENTED.
