# Project instructions

`dew_flow_mods` is a Claude Code plugin marketplace (`.claude-plugin/marketplace.json`). It serves one plugin,
`plugins/agent-models`.

## Tasks

Tasks are tracked as GitHub issues of this repository: open an issue for each task; do not add plan or todo files to the repository.

## Commands

```bash
npm ci --ignore-scripts                                         # the pinned Claude Code CLI; never run an install script
npm test                                                        # the tools tests
node tools/mods-gate.mjs                                        # the layout gate of HEAD (the promotion runs the same one)
CLAUDE=$(node tools/claude-bin.mjs)                             # the native binary that --ignore-scripts leaves
"$CLAUDE" plugin validate .                                     # the marketplace root
"$CLAUDE" plugin validate --json plugins/agent-models > v.json && node tools/type-baseline.mjs v.json
"$CLAUDE" plugin test plugins/agent-models                      # the mod's own tests, run by the engine
```

## Never

- **What is on `release` runs on every machine**, with the owner's permissions and outside any sandbox. A change under
  `plugins/` needs a higher `plugin.json` version.
- A plugin folder holds no `package.json`, lockfile, dependency, install script or link that leaves it.
- CI never uses `pull_request_target`, has a read-only token, and pins every action to a full commit sha.
- `RELEASE_DEPLOY_KEY` is the one credential in CI: only the job `push` of `promote-release.yml` reads it, in the `release`
  environment, after the owner approves. If any other step needs a login, stop and ask the owner.
