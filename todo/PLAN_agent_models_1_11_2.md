# PLAN — agent-models mod 1.11.2: the picked key at once, every limit window, one name per row

> Status: **DRAFT 2026-11-30, for review.** Scope: `plugins/agent-models/hooks/keys.tsx`, `hooks/keys-rules.ts`,
> `hooks/limits.tsx`, `types/index.d.ts`, version 1.11.2, the mod's tests, `research/module_tests.md`. Parent: the mod at
> `78a22dd` (1.11.1, `todo/PLAN_agent_models_1_11_1.md`).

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

- **A press on a key row** that the store took (`takeKey` true) writes `current` at once, from the key's stored reading:
  `{ label, account, reading: readingView(stored, now) }`. The account row and the key line show the new key before any answer.
- **`auto` on** with no key in use yet keeps today's behaviour (the first request chooses); `normal login` clears `current` as
  today.

### B. Every limit window (`hooks/keys-rules.ts`, `hooks/limits.tsx`)

- **`windowsOf`** keeps the 5-hour and weekly windows, and also every other `anthropic-ratelimit-unified-<tag>-utilization`
  header, as `other: { [tag]: Window }` (with `<tag>-reset` when present).
- **The name of another window:** `7d_<model>` (and `5h_<model>`) is shown by the model's name with a capital, as the main line
  names its model window (`Fable`, `Opus`, `Sonnet`); any other tag is shown as it is.
- **The draw:** after the weekly part, each other window as `<Name> N% left`, colored by what is left, as the main line's model
  part (no reset time, as the main line).
- **Stored readings** keep `other` like the two windows (merged with the previous reading, so a probe on a small model does not
  drop a window a real answer reported).
- When no answer carries another window, nothing changes: a key cannot read the usage endpoint.

### C. One name per row (`hooks/keys.tsx`)

- The account part is drawn only when it differs from the label (rows, the account row, the button labels).

### D. Version

`plugin.json` 1.11.2.

## Tests

- **N1** A press on a key row writes `current` with the key's stored reading at once; the account row shows it before any answer.
- **N2** `windowsOf` keeps `7d_fable` as another window with its reset; the draw shows `Fable 70% left` in the left color after
  the weekly part; a tag that is not `<window>_<model>` is shown as it is.
- **N3** A probe answer without another window keeps the one a previous reading had.
- **N4** A row whose label equals its account shows the name once; a different account is still shown.

## Owner checks (after the release)

1. Pick a key: the account row shows it at once.
2. If an answer carries a model window, the key's row shows `<Model> N% left` like the main line.
3. Rows whose label is the account show the name once.

## Definition of done

The tests GREEN in CI; the review resolved; the PR merged on green checks; the promotion approved by the owner; the owner
checks recorded; this plan moved to `research/` as IMPLEMENTED.
