# dew_flow_mods

Claude Code mods of the dew_flow family, served as a plugin marketplace.

## Install

```bash
claude plugin marketplace add https://github.com/oleksandrdubyna88/dew_flow_mods.git#release
claude plugin install agent-models@dew-flow-mods
```

## agent-models

A row above the prompt: each running subagent with its model, the signed-in account with its limits (the 5-hour and the
weekly reset times), a login button, the session's tasks list (kept on disk for each session, so a resume after a PC restart shows it; a
note goes away only when you delete, apply or put it in the prompt box), a pin under each text answer of Claude, a `last answer`
button whose list holds the last three questions (newest first) and then the pinned answers, and a `wake` button that
sends `продолжай автономно` every 2 hours while the session is open.

### Long-lived keys (1.11.0)

The `login ▾` button opens a list:
- `normal login`: your normal login (a press logs in again when the session already uses it);
- one row per key, with its readings and how many sessions use it (`200usd · <account> · 5h 40% · week 86% · 2/3`);
- `auto: on/off`.

How it works:
- A session on a key sends each model request with that key, in place, with no restart.
- With `auto` on, a key at its limit is marked out until its reset, and the same request goes again with the next key: first
  a key with no reading, then the one with the most left, at most 3 sessions per key.
- Other sessions are never touched.

Setup, once:
1. In VS Code, right-click the vault entry "claude long tokens", choose **Enable Code Access…**, and save the key:
   `read -rs k && umask 077 && mkdir -p ~/.config/claude-tokens && printf '%s' "$k" > ~/.config/claude-tokens/key && unset k`
2. Run `/keys-sync` in Claude (VS Code open, vault unlocked). It writes `~/.config/claude-tokens/keys.json` (0600).
3. Optional, so that no tool reads the keys: add to `permissions.deny` in `~/.claude/settings.json`:
   `"Read(~/.config/claude-tokens/**)"`, `"Bash(*claude-tokens*)"`. The mod refuses such tool calls too.

A session needs a base login (the normal one), because the engine sends nothing without one. Under an organization's login whose
guard is on, the mod cannot see the model requests, so keys cannot be used there; the list says so (1.11.1). The facts behind the design are in
[research/claude_long_tokens.md](research/claude_long_tokens.md).

The mod came from the folder `mods/agent-models` of
[dew_flow_conventions](https://github.com/oleksandrdubyna88/dew_flow_conventions) at commit `69adc1e` (version 1.6.0),
copied byte for byte; `node tools/copy-proof.mjs` proves that start against the tag `agent-models--v1.6.0`. It is
developed here since then: 1.6.1, 1.7.0 (the wake button, [research/PLAN_agent_models_1_7_0.md](research/PLAN_agent_models_1_7_0.md))
and 1.8.0 (the last three questions, [research/PLAN_agent_models_1_8_0.md](research/PLAN_agent_models_1_8_0.md)).

Licence: MIT, see [LICENSE](LICENSE).

## The release gate

`release` is the ref every machine loads. The design asks that it move only by the workflow `promote-release`, run from `main` by
the owner. That is what the settings below request; until the observations O1-O7 are run, nothing says GitHub enforces it.
Replace `YOUR_FULL_SHA` with the full 40-character sha of the commit on `main` to publish:

```bash
gh workflow run promote-release.yml --repo oleksandrdubyna88/dew_flow_mods --ref main -f sha=YOUR_FULL_SHA -f reason="what changed"
```

The job `verdict` is a dry run: it prints the compare URL, the plugins that changed and the commit the gate runs at.
When `release` is already the sha, the verdict says so, the job `push` is skipped, and no approval is asked.
The job `push` is set to wait for the owner's approval in the `release` environment (requested, not yet observed), refuses to
run when its commit is not the current tip of `main`, then pushes `release` and the tag `<plugin>--v<version>` in one
atomic push with the deploy key. The judgement ([tools/promote-release.mjs](tools/promote-release.mjs),
[tools/mods-gate.mjs](tools/mods-gate.mjs)): the sha is on `main`, its `ci` push run is green, the move is forward, the
layout of the catalog is exact, and every plugin folder that differs from `release` has a higher `plugin.json` version.
Nothing here has been applied to GitHub or observed there yet: the settings and what they achieve are requests until the
observations are run.

The settings GitHub holds are data: `.github/rulesets/*.json` and `.github/settings.json`.
`node .github/scripts/repo-settings.mjs` reads them back (exit 0 when equal), `--apply --dry-run` prints the calls an
apply makes, `--apply` writes the rulesets and the environment. The deploy key and its secret are the owner's, made in
the owner's own terminal, and the one setting the API may not show is set by hand. See
[research/module_marketplace.md](research/module_marketplace.md).
