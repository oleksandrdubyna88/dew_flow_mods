# Architecture

`dew_flow_mods` is a Claude Code plugin marketplace (`.claude-plugin/marketplace.json`, name `dew-flow-mods`) that serves
one plugin today, `agent-models`. The mod was copied from `dew_flow_conventions` at 1.6.0 and is developed here since
1.6.1. The repository has no service and no runtime of its own: it holds the catalog, the plugin folder, a few node tools
and CI.

```mermaid
flowchart TB
  subgraph mods["dew_flow_mods (this repository)"]
    plugin["plugins/agent-models"]
    cat[".claude-plugin/marketplace.json"]
    tools["tools/*.mjs + tests"]
    ci["ci workflow: tools, plugin, windows, actionlint"]
    main["main (pull request only)"]
    rel["release (moved by the gate only)"]
  end
  machine["a machine: ~/.claude settings"]
  tools --> ci
  main -- "promote-release: verdict, owner approval, push" --> rel
  rel -- "marketplace add ...#release, auto-update" --> machine
```

## The two refs

`main` is written by pull request only (ruleset `main`). `release` is the one ref that machines load. The design asks that it move only
through `.github/workflows/promote-release.yml`: the owner dispatches it against `main` with a sha; the job `verdict` (no
secret) judges the commit and prints the compare URL; the job `push` (environment `release`, the owner approves) judges it
again and pushes `release` and the tag `<plugin>--v<version>` in one atomic push with the deploy key; the job refuses first
if its commit is not the current tip of `main` (a re-run of an old run). The judgement is the
green `ci` push run of that exact sha, forward only, a layout gate, a version gate and a free tag. Rulesets let only the
deploy key create or move `release` and create any tag, and let nobody rewind or delete either (that is what the data
ASKS of GitHub: nothing has been observed yet). The rules and the settings are data with a read-back: see
[module_marketplace.md](module_marketplace.md). The first promotion (2026-11-23) made the tag `agent-models--v1.6.0`, which holds the
copy the mod started from. Tags so far: `agent-models--v1.6.0`, `--v1.6.1` (2026-11-23),
`--v1.7.0` (2026-11-24), `--v1.8.0` (2026-11-25), each promoted with the owner's approval.

What is on `release` runs on every machine with the owner's permissions and outside any sandbox: a change under
`plugins/` needs a higher `plugin.json` version, and a plugin folder holds no `package.json`, lockfile or link that
leaves it.

## How a machine gets the mod

The session-start hook (`.claude/hooks/lib/mods-marketplace.mjs`, run by `.claude/hooks/ensure-user-guard.mjs`)
writes the marketplace entry and `enabledPlugins` into user settings and
retires the old copy under `~/.claude/mods`. By hand it is `claude plugin marketplace add
https://github.com/oleksandrdubyna88/dew_flow_mods.git#release` and `claude plugin install agent-models@dew-flow-mods`
(HTTPS: SSH to GitHub does not work from every machine). The engine's own auto-update then follows `release`: a new
version arrives after a session has been open for a while and a restart.

## CI

One workflow `ci` (the release gate reads the push run of an exact sha on `main`; the workflow cancels a superseded run, and
a cancelled run is not green) on `pull_request` and `push` to `main`, never `pull_request_target`, a read-only token, every
action pinned to a full sha, `npm ci --ignore-scripts`, no credential. Four jobs: tools (the tools tests, the layout gate),
plugin, windows (the PowerShell scripts), actionlint. `pr-title.yml` checks the pull request title. `promote-release.yml` is dispatch-only
and is the one workflow with an environment and a secret. See [module_tests.md](module_tests.md).
SonarCloud is not set up (a follow-up for the owner, `todo/README.md`).
