# PLAN — agent-models mod 1.11.2: the picked key at once, every limit window, one name per row

> Status: **IMPLEMENTED, 2026-12-01.** Released as 1.11.2 on 2026-11-30 (PR #14, `f819821`, tag `agent-models--v1.11.2`). Deviations: no change after approval was recorded; what the reviews changed is in the review records of this plan, where present. Owner checks: the owner reported the keys work under a personal login (2026-11-30). (Before: APPROVED 2026-11-30 (epoch 1, by reviewers: the Opus plan review; coai not reviewed); build next.) Scope: `plugins/agent-models/hooks/keys.tsx`, `hooks/keys-rules.ts`,
> `hooks/limits.tsx`, `types/index.d.ts`, version 1.11.2, the mod's tests, `research/module_tests.md`. Parent: the mod at
> `78a22dd` (1.11.1, `research/PLAN_agent_models_1_11_1.md`).

## Plan changes

> Epoch 1 · approved 2026-11-30 · by reviewers · state: closed

  (Accepted from the Opus review: an answer writes `current` only for the key in this session's entry (an older answer must not
  put the old key back); another window carries its own `at` and is dropped after its reset or when no answer carried it for 7
  days; the merge is per tag; `isWorthWriting` sees other windows; the exact header match, a clamp, `Fable 5h` vs `Fable`;
  `current` from `showCurrent` after the mode write; the duplicate name dropped in `parseKeys`.)
- 1.1 · 2026-11-30 · agent · approach — the Opus code review (no blocker or major): a row with only another window is not drawn dim; an empty header value is no reading. Kept as it is, with the reason: a request that starts between a press's `takeKey` and its mode write may keep the old key for that one request (writing the mode first would leave a refused pick in the mode); the next request takes the new key. CI then showed the known R4 flake (`todo/README.md`: fixed in the next mod version, never re-run to green): R4 now waits for the timer before each period (ten runs green), and its follow-up row is closed

## Goal (the owner, 2026-11-30)

After 1.11.1 the owner saw keys switch in place under the personal login ("заработало"). Then: "don't forget the colors, and the
info as in the original line, if it is there: how much of what is left", and "fix the colors, the output of what is left, and
everything we discussed". What was discussed and is not in 1.11.1:

1. **The account row is one answer late.** After a pick it still shows the old key until the next answer comes back.
2. **The main line also shows a model window** (`Fable 96% left`), read from the usage endpoint, which a key may not read (403).
   An answer's headers carried only the 5-hour and weekly windows in the one check made (a small model); whether a model window
   comes with other models is not known.
3. **A row whose label is its account shows the name twice** (`oleksandr.dubyna2@orgmeter.com · oleksandr.dubyna2@orgmeter.com`).

## Design

### A. The picked key at once (`hooks/keys.tsx`)

- **A press on a key row** that the store took (`takeKey` true) writes `current` at once, after the mode write, from the key's
  stored reading (`showCurrent(key, stored)`). The account row and the key line show the new key before any answer.
- **An answer writes `current` only for the key in this session's entry:** an answer of an older request (a long stream, a
  subagent) that comes back after the pick never puts the old key back.
- **`auto` on** with no key in use yet keeps today's behaviour (the first request chooses); `normal login` clears `current` as
  today.

### B. Every limit window (`hooks/keys-rules.ts`, `hooks/limits.tsx`)

- **`windowsOf`** keeps the 5-hour and weekly windows, and also every other `anthropic-ratelimit-unified-<tag>-utilization`
  header, as `other: { [tag]: Window }` (with `<tag>-reset` when present).
- **The name of another window:** `7d_<model>` (and `5h_<model>`) is shown by the model's name with a capital, as the main line
  names its model window (`Fable`, `Opus`, `Sonnet`); any other tag is shown as it is.
- **The draw:** after the weekly part, each other window as `<Name> N% left`, colored by what is left, as the main line's model
  part (no reset time, as the main line).
- **The header match** is exactly `anthropic-ratelimit-unified-<tag>-utilization` with a tag that has no `-` and is not `5h` or
  `7d`; the value must be a number from 0 to 2, and what is left is clamped to 0–100. `7d_<model>` is `<Model>`, `5h_<model>` is
  `<Model> 5h`. Other windows do not change the choice of a key.
- **Stored readings** merge other windows per tag with the previous reading (a probe on a small model does not drop a window a
  real answer reported). Each carries its own `at`; it is dropped once its reset has passed, or when no answer carried it for 7
  days. `isWorthWriting` writes when a tag comes or goes, or one moves by 1 point.
- When no answer carries another window, nothing changes: a key cannot read the usage endpoint.

### C. One name per row (`hooks/keys.tsx`)

- `parseKeys` sets `account` to empty when it equals the label (trimmed, any case), so every view shows the name once.

### D. Version

`plugin.json` 1.11.2.

## Tests

- **N1** A press on a key row writes `current` with the key's stored reading at once; the account row shows it before any answer;
  an answer of the old key that comes back after the press does not put it back.
- **N2** `windowsOf` keeps `7d_fable` as another window with its reset; the draw shows `Fable 70% left` in the left color after
  the weekly part; a tag that is not `<window>_<model>` is shown as it is.
- **N3** A probe answer without another window keeps the one a previous reading had; a window past its reset, or not carried for 7
  days, is dropped; a new tag is written at once.
- **N4** A row whose label equals its account shows the name once; a different account is still shown.

## Owner checks (after the release)

1. Pick a key: the account row shows it at once.
2. If an answer carries a model window, the key's row shows `<Model> N% left` like the main line.
3. Rows whose label is the account show the name once.

## Definition of done

The tests GREEN in CI; the review resolved; the PR merged on green checks; the promotion approved by the owner; the owner
checks recorded; this plan moved to `research/` as IMPLEMENTED.
