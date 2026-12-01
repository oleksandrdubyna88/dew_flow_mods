# PLAN — agent-models mod 1.15.1: the engine's own usage check goes out with the session's key

> Status: **APPROVED 2026-12-01 (epoch 1, by reviewers: the coai plan round); build next.** Scope: `plugins/agent-models/` (`hooks/keys-rules.ts`, `hooks/keys.tsx`, `hooks/notes.ts`,
> version 1.15.1, the mod's tests), `README.md`, `research/module_tests.md`, `todo/README.md`. Parent: the mod at `d4f32cb` (1.15.0).
> The owner said "yes, do 1.15.1" (2026-12-01). A merge waits while a promotion waits (1.15.0's).

## Plan changes

> Epoch 1 · approved 2026-12-01 · by reviewers · state: open

  (The coai plan round (proceed, 3 findings): accepted that a key held at its wall must not leave the session stuck — answered
  by the owner's rule below; declined the copy proof (the mod's home is this repo since 1.6.0) and a live run through the real
  engine before the release (it needs the owner's real login; the owner checks it right after).

  Change 1 (2026-12-01, the owner: "let's change it: if less than 5% is left, switch; do not wait until it is fully used"): in
  `auto`, a key under 5% left (the larger used window) is left for a key with 5% or more that is not out; the choice and the
  cap of 3 leave the low keys out while any other key can be used; when every key is low, the old order. Test K33.

  Change 2 (2026-12-01, the code reviews: the coai code round and the Opus code review; a second change, so a full re-review
  follows before the merge): the engine asks usage only with a profile scope, which long-lived keys may lack — a keyed usage
  check answered 401 or 403 goes again untouched (the engine never learns a refusal from a key) and that key's checks stay
  untouched for an hour, so the worst case is the behaviour before 1.15.1; the low keys are left out only while a key with more
  left can be taken (high keys full: a low key with room, never no key); a low move lands only on a key the probe shows not low,
  else the session stays; a reading that cannot be read never counts as "more left"; one send per usage call; tests K30b, K34,
  K35. Declined: a faster scan (3-6 keys). Not proven before the release: whether the owner's keys may read usage — the owner
  checks it with one call (the status only).

  The full re-review of Change 2 (the coai code round 2, proceed; the Opus re-review: no blocker): a low move needs the other
  key's reading confirmed (read, with a window, 5% or more); a failed read or no reading keeps the session on its key (K36); the
  low move looks only at keys not known to be low, so it never takes a low key and gives it back; a clock failure never stops
  the untouched retry after a keyed 401/403; the README says the relief needs the key's profile scope. Noted, not changed: a
  keyed 429 goes to the engine as the key's own answer (handing back the normal login's wall is the bug fixed here).)

## Goal (the owner's case, 2026-12-01)

A session on key 4 (5h 76% left) on the shared folder: every prompt is refused by the engine itself with "You've hit your 5-hour
limit · resets 11:40am (UTC)" and "/usage-credits to request more usage from your admin". 11:40 matches no key. The owner's
normal login is an organization account with a usage limit. The engine stops the prompt before any model request, so the mod
never sees a 429 and cannot move to a key with room.

## Cause (seen in the engine)

The mod keys only `POST https://api.anthropic.com/v1/messages`. The engine also asks the logged-in account's usage
(`https://api.anthropic.com/api/oauth/usage`, with query variants such as `?at_wall=1` and `?skip_spend=1`, seen in the 2.1.330
binary). That call goes out on the normal login, so the engine's own limit state is the organization account's, not the key's,
and it stops prompts while that account is at its wall — also after a restart, since the engine asks again.

## Design

- **The usage check is keyed too:** in a session on keys (a pick or `auto`), a request of the engine to
  `https://api.anthropic.com/api/oauth/usage` (any query) goes out with the session's key (`withKey`: the Bearer and the oauth
  beta), as a model request does. The answer goes back to the engine unchanged (it now reads the key's own windows).
- **Which key:** the key this session holds now (its entry). A session on keys that holds none yet (a fresh start, a restart)
  takes one first, by the same rules as a model request (`keyForRequest`: the cap 3, else 6; the order); so the engine's first
  usage check already reads a key with room. No key can be taken (all out or full): the call goes out untouched (the normal
  login), as a model request would fall back.
- **Never more:** other engine calls under `/api/oauth/` (the profile, the account, the organizations, files) stay on the normal
  login: they are about who the person is. A normal session's calls are never changed. The token is never logged or shown.
- The usage answer writes no reading and moves no key (it is not a model answer): readings stay as they are (from model answers
  and probes).
- **A key that may not read usage** (Change 2): a keyed answer of 401 or 403 is never given to the engine; the check goes again
  untouched and that key's checks stay untouched for an hour.
- **Under 5% left (Change 1, the owner):** in `auto`, before a request (a model request or the usage check), a held key with
  less than 5% left (100 − the larger used window) moves to a key with 5% or more that is not out (the same take rules). The choice
  and the cap leave the low keys out while another key can be used; all low: the old order. The list's note says
  `<key> has N% left (under 5%) → <key>`; the top-right message says `key: <old> → <new>`. A picked key (auto off) never moves.
- Version 1.15.1: `plugin.json`, `MOD_VERSION`, a `WHATS_NEW` line `keys: the engine's own usage check reads the session's key (no
  more "5-hour limit" stops from the normal login)`.

## Tests

- **K30** a session on a key: a usage request (with a query) goes out with the key's Bearer and the oauth beta; the answer comes
  back unchanged; no reading is written.
- **K31** a session on keys with no key yet: the usage request takes a key first (the cap holds); all keys out → it goes untouched.
- **K33** under 5% left auto moves to the key with the most left; all low → it stays; the choice and the cap leave low keys out.
- **K34** a keyed 403: the untouched retry's answer goes to the engine; within the hour no keyed try. **K30b** the beta and the
  unchanged answer. **K35** high keys full → a low key with room.
- **K32** a normal session's usage request and a key session's `/api/oauth/profile` go out untouched; `isUsageRequest` takes only
  `https://api.anthropic.com/api/oauth/usage` (not another host, not `http:`, not another path).

## Owner checks (after the release)

1. With the normal login at its 5-hour wall and a key with room, a new prompt in a session on that key goes through (no "5-hour
   limit" stop).
3. A key under 5% left is left for another key at the next request (the message `key: <old> → <new>`).
2. A normal-login session still shows its own limit.

## Definition of done

The tests GREEN in CI; the reviews resolved; the PR merged on green checks; the promotion approved by the owner; the owner check
recorded; this plan moved to `research/` as IMPLEMENTED.
