#!/usr/bin/env bash
# claude-keys-sync (agent-models 1.11.0): fills ~/.config/claude-tokens/keys.json from the CredsForDevs vault entry
# "claude long tokens" (kind config: entries with `label`, `account`, `token`, anywhere in its JSON).
#
# Needs the entry's code-access key in ~/.config/claude-tokens/key (VS Code: right-click the entry, "Enable Code Access...")
# and VS Code open with the vault unlocked: `creds config -` asks that window. The key goes to creds on stdin, the tokens
# never reach a command line or the output, and the file is written as tmp + rename with mode 0600, so a session reading it
# never sees half a file. A failed read leaves the old file as it was. The output names the labels only.
#
# Run by the mod's /keys-sync, or by hand: bash <plugin>/bin/claude-keys-sync.sh
set -euo pipefail

dir="${CLAUDE_TOKENS_DIR:-$HOME/.config/claude-tokens}"
keyfile="$dir/key"

fail() {
  echo "claude-keys-sync: $1" >&2
  exit 2
}

[ -r "$keyfile" ] || fail "no vault key in $keyfile. In VS Code: right-click 'claude long tokens', Enable Code Access..., and save the key there (chmod 600)."
command -v creds >/dev/null 2>&1 || fail "creds is not installed"
command -v jq >/dev/null 2>&1 || fail "jq is not installed"

if ! config=$({ cat "$keyfile"; echo; } | creds config -); then
  fail "creds could not read the entry. Is VS Code open with the vault unlocked?"
fi

keys=$(printf '%s' "$config" | jq -c '[.. | objects | select((.label? | type) == "string" and (.token? | type) == "string")
  | {label: (.label | gsub("^\\s+|\\s+$"; "")), account: (.account // ""), token: (.token | gsub("^\\s+|\\s+$"; ""))}
  | select(.label != "" and .token != "")]') || fail "the entry is not JSON"
unset config

count=$(printf '%s' "$keys" | jq 'length')
[ "$count" -gt 0 ] || fail "the entry holds no key (no object with a label and a token)"

umask 077
mkdir -p "$dir"
tmp=$(mktemp "$dir/keys.json.XXXXXX")
trap 'rm -f "$tmp"' EXIT
printf '%s\n' "$keys" > "$tmp"
chmod 600 "$tmp"
mv -f "$tmp" "$dir/keys.json"
trap - EXIT

printf '%s' "$keys" | jq -r '"synced \(length) keys: " + (map(.label) | join(", "))'
