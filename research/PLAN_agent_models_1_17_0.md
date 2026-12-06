# PLAN — agent-models mod 1.17.0: the key list — relogin over the cap, `manual only` keys, grey-blue full rows

> Status: **IMPLEMENTED, 2026-12-05.** Merged as PR #42 (`a507366`); released in the 1.19.1 promotion on 2026-12-05 (tag `agent-models--v1.19.1`, `0be0b33`). Installed on AI1 and AI2 (root, dev2, dev3), WSL and Windows on 2026-12-05. Deviations: the review fixes in Plan changes; the release dispatch by the agent was refused by the safety check, the owner started the first promotion. Owner check (2026-12-06): "всё работает" (everything works). Scope: `plugins/agent-models/` (`hooks/keys.tsx`, `hooks/keys-list.tsx`, `hooks/keys-rules.ts`,
> `hooks/keys-store.ts`, `hooks/relogin.tsx`, `hooks/restart.tsx`, `hooks/auto-restart.tsx`, the row type in `types/`,
> `hooks/notes.ts`, `plugin.json` version 1.17.0, tests), `README.md`, `research/module_tests.md`. Parent: the mod at `b3b3039`
> (1.16.2).

## Plan changes

> Epoch 1 · approved 2026-12-05 · by owner · state: closed

  (The owner, 2026-12-05, asks 1-3 of five; merges allowed, questions to the consultants.)
  (coai plan round 1, 2026-12-05: the no-target outcome and the MO6b tests added; the copy-proof finding rejected, C1 checks the
  1.6.0 tag for versions above 1.6.0.)
  (Review fixes, rounds 1 and 2, 2026-12-05, the one allowed design change: a manual-flag read that FAILS excludes the key from automatic choice (fail
  closed; before, fail open); the filter moves into `nextKey` and `hasKeyWithRoom` (one road in, held by `tools/manual-only-scan.test.mjs`);
  a forced relogin's place is adopted by the new process (a live entry of another process on the same key; a key login with no entry is
  counted over the cap), the reacquire cap is counted over the automatic keys, the limit retry's `moved` branch checks the flag, the flags
  are read together. Round 2: the scan reads whole-file text (calls split over lines or spaced), a flag file or store value of any shape but
  `{"manual":true}` / `true` throws (fail closed), the list reads the flags together.)

## Owner's asks (2026-12-05)

1. "Manual relogin must work even if all the slots are taken."
2. "Right of the rows, a `manual only` button (off by default): when I press it, the mod never switches to this key
   automatically, only by hand."
3. "Now all unavailable keys are grey. Grey must be the used-up ones; the ones whose slots are all taken grey-blue."

## Design

### 1. Relogin over the cap

- The `relogin` button of a key row (`reloginReason`, `hooks/relogin.tsx`) is dim only for a key that is out (its limit used up,
  `reading.out` in the future), a label the starter cannot read (`BAD_START_LABEL`), the key already in use by this session, or the
  reasons that are not about the key (no starter, busy). A full key (`fullText(cap)`) no longer dims it.
- `reloginTo` (`hooks/restart.tsx`) takes the place with `takeLoginPlace(..., {force: true})`; `takeKey` gets an option
  `force`: it writes the session's entry and keeps it whatever the count is. Every other caller keeps the cap (default).
- The count over the cap is shown as it is (`4/3`), so the user sees the key is over-full.
- Only the relogin button forces. `relogin all idle sessions onto keys` stays capped at 3 (it is automatic in effect), and the
  in-place row press (`pickKey`) keeps its cap rule (it is not a relogin; out of scope).

### 2. `manual only` keys

- Each key row gets a toggle button on its right: `manual only` (off: dim; on: coloured, `●`). Default off.
- Storage follows the per-key state pattern (`getProbing`/`setProbing`, `hooks/keys-store.ts`):
  - shared folder: `<dir>/state/manual.<label>.json` (`{"manual":true}`), written with `writeShared`, removed with `removeShared`;
    every user of the folder sees the same flag, as they see the same keys;
  - personal store: `keys/manual/<label>`.
  - A label that `isFileLabel` refuses cannot be flagged (the button is dim, reason `BAD_LABEL`).
- One rule, `autoKeys(keys, manual)`, removes flagged keys before every automatic choice. The automatic paths (scout map,
  2026-12-05) are:
  - `keyForRequest` in auto mode: the 5% in-place move and the pick of a fresh key (`nextKey`);
  - the limit retry inside a request (`nextKey`);
  - `moveTarget` (`limitTarget`, `lowMoveTick`, `reloginAllTick`) and `keyLoginTarget`;
  - `hasKeyWithRoom` (`normalLowNotice`, `lowMoveTick`), so the low-limit notice never points to a key that automation will not
    take.
  The cap tier (`tierOf`: 3 while some usable key has room, else 6) for an automatic choice is computed over the same filtered
  list: a manual-only key with room does not keep the automatic cap at 3.
- Not automatic, so flagged keys stay available: the `relogin` button, the in-place row press (`pickKey`), the `--key` start.
- When every candidate is flagged (or full/out), an automatic path has no target: it acts exactly as today when no key has room
  (the request stays on its current credential or the normal login, a move does not happen, the low-limit notice says no key
  has room). It never falls back to a flagged key.
- A session already on a key that gets flagged keeps it (no forced move); when that key reaches its limit, the next automatic
  choice skips it.

### 3. Row colours

- `refreshKeys` keeps the row's state as one value, `state: 'ok' | 'out' | 'full' | 'bad'`, instead of only `isDim` + `reason`.
- `out` and `bad` rows: grey (`dimColor`), as today.
- `full` rows: grey-blue, `FULL_COLOR = '#7f9cb8'` (a new constant beside the others in `hooks/prompts.ts`), for the label, the
  reading and the `n/3` count; the reason text stays.
- A hidden row (the guard hides the requests) stays grey as today.

### Version and docs

- Version 1.17.0: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line; README: relogin over the cap, `manual only`, the row colours;
  `research/module_tests.md`: the new tests.

## Tests (RED first, against 1.16.2)

- **MO1**: relogin on a full key (3/3): the button is not dim; the press takes the place (4/3) and the restart marker names the
  key.
- **MO2**: relogin on an out key stays dim with its reason; the starter is not asked.
- **MO3**: `takeKey` without `force` still refuses a full key (cap 3, cap 6).
- **MO4**: the `manual only` toggle writes and clears the flag, shared folder (file `state/manual.<label>.json`) and personal
  store; a bad label cannot be flagged.
- **MO5**: auto mode with the only key with room flagged: `keyForRequest` takes the next unflagged key, never the flagged one.
- **MO6**: `moveTarget` (limit move, 5% move, relogin all) skips a flagged key; `hasKeyWithRoom` is false when only flagged keys
  have room, so the low-limit notice does not point to them.
- **MO6b**: with the only free key flagged: the limit retry inside a request and `keyLoginTarget` find no target and never take
  the flagged key; the cap tier is 6 (not 3) when only a flagged key has room.
- **MO7**: the relogin button and `pickKey` still take a flagged key.
- **MO8**: row colours: an out row is grey, a full row uses `FULL_COLOR`, an ok row neither.

## Definition of done

- The tests above fail on 1.16.2 and pass; all mod tests (`claude plugin test plugins/agent-models`) and tools tests pass; the type
  baseline holds with the pinned Claude.
- An Opus code review and a coai code round; findings answered.
- PR merged after green checks (owner allowed merges, 2026-12-05). Release and installs wait for the owner's approval of the
  promotion.
