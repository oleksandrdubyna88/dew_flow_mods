# PLAN — agent-models mod 1.19.1: keys whose names differ only in letter case keep their own state files on Windows

> Status: **IMPLEMENTED, 2026-12-05.** Merged as PR #46 (`0be0b33`); released as 1.19.1 on 2026-12-05 together with 1.17.0-1.19.0 (tag `agent-models--v1.19.1`). Installed on AI1 and AI2 (root, dev2, dev3), WSL and Windows on 2026-12-05. Deviations: the review fixes in Plan changes; the L5 cause was then found and fixed in PR #49. Owner check (2026-12-06): "всё работает" (everything works). Scope: `plugins/agent-models/` (`hooks/keys-store.ts`, `hooks/notes.ts`, `plugin.json` version
> 1.19.1, `tests/case-files.test.tsx`), `README.md`, `research/module_marketplace.md`, `research/module_tests.md`, `todo/README.md`.
> Parent: the mod at `4e01edb` (1.19.0).

## Plan changes

> Epoch 1 · approved 2026-12-05 · by agent (owner away; the follow-up row in `todo/README.md`, the way chosen with a consultant) · state: closed

  (The follow-up "key labels that differ only in letter case on Windows" in `todo/README.md`, from the Opus code review of 1.16.1. The
  row gave two ways: refuse such a pair, or name the files by a hash of the label. consask 2026-12-05 (`32f09e7e`, codex; the second
  vendor was rate-limited): a reversible case-safe form is the least risky; a hash renames every file in use.)
  (coai plan round 1, 2026-12-05, codex only: the manual flag of an upper-case label set by 1.17.0-1.19.0 would be lost, so 1.19.1 is
  released in the same promotion as 1.17.0-1.19.0 (no released version ever writes a manual file under the old name); a real Windows
  round trip of the two file forms added to `tools/win-snippets.test.mjs`; the copy-proof finding rejected, C1 checks the 1.6.0 tag
  for versions above 1.6.0.)
  (coai code round 1, 2026-12-05, codex only: the done-rule no longer excuses L5 (a follow-up to find its cause); the Windows test reads
  the file forms from `fileLabelOf` in the source instead of writing them out.)

## Symptom

The shared keys folder keeps three files per key, named by the key's label: `state/reading.<label>.json`, `state/probing.<label>.json`
and `state/manual.<label>.json`. A label is case-sensitive (`A@x.com` and `a@x.com` are two keys, and the starters match a label with
case). A Windows file system ignores case, so there the two keys share one reading, one probe mark and one `manual only` flag: a key can
be shown with the other key's limits, or be skipped (or not) by the automatic choice because of the other key's flag.

## Cause

`labelPath` (`hooks/keys-store.ts`) puts the label in the file name as it is. It is the one road in: every one of the three files is
named there; session files are named by user and session id, not by label, and the starters read no state file by label.

## Design

- `fileLabelOf(label)`: each upper-case letter `A-Z` becomes `^` and the letter in lower case (`K4` → `^k4`). `^` is not in the label
  rule (`^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}$`), so the form is one per label and no two labels fold to one name; the form has no
  upper-case letter, so a case-blind file system keeps them apart.
- `labelPath` uses it. Nothing else changes: the personal folder (the `$.store` keys) is case-sensitive already.
- A label with no upper-case letter keeps its file name, so the files of 1.19.0 and before are read as they are. All of the owner's
  labels today are lower case (emails and `200usd`).
- Not done: refusing a pair (it would make two valid keys unusable, also on Linux, and needs the key list at about ten sites); a hash
  (every file in use would get a new name, so an old and a new version on the same folder would not see each other's state during an
  update).
- Known edge: a label WITH an upper-case letter gets a new file name. Its old reading is a cache (read again at the next request) and its
  old probe mark is short-lived. The `manual only` flag came in 1.17.0, which is not released; 1.19.1 goes out in the same promotion
  as 1.17.0-1.19.0, so no released version writes a manual file under the old name. While one OS user runs 1.19.0 and another 1.19.1 on the same folder, they do not share the
  state of such a key. `^` stands in a file name on Linux and Windows; the writes pass the path as an argument (`sh` `$1`) or in an
  environment variable (PowerShell), never inside a command line.

## Tests (RED first, against 1.19.0)

- CF1 — two labels that differ only in case: after a reading and a probe mark for each and a flag on one, the state folder holds five
  files whose names stay five when folded to lower case and hold no upper-case letter; each key reads back its own values.
- CF2 — a lower-case label keeps its 1.19.0 file name (`reading.k1.json`, `manual.<email>.json` are read).
- CF3 — the file form: `k1`, `200usd` unchanged; `K4` → `^k4`; distinct labels give forms that stay distinct when folded.
- RED: with `fileLabelOf` as the identity (the 1.19.0 naming), CF1 and CF3 fail; CF2 passes.
- `tools/win-snippets.test.mjs` (Windows CI job): `WIN_WRITE` writes `reading.^a@x.com.json` and `reading.a@x.com.json` into one folder
  of a real Windows file system as two files with their own text, and `WIN_REMOVE` removes one and leaves the other.

## Definition of done

- CF1-CF3 green; the full mod suite, the tools tests (with the Windows job) and the type baseline green in CI. A test that fails in the
  local full run is not called a flake: L5 (it fails in the full local run on 1.19.0 too, and passes alone and in CI) is a follow-up
  in `todo/README.md` to find its shared-state cause.
- `MOD_VERSION`, `plugin.json` and the first `WHATS_NEW` entry say 1.19.1.
- Docs updated: `README.md` (the manual flag's file), `research/module_marketplace.md` (the Shared keys row), `research/module_tests.md`.
- Released in one promotion with 1.17.0-1.19.0 (the tip of `main` after this merge), with the owner's approval of the `release`
  environment, and installed on AI1, AI2, WSL and Windows.
