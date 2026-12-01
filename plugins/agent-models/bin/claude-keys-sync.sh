#!/usr/bin/env bash
# claude-keys-sync (agent-models 1.11.0): fills ~/.config/claude-tokens/keys.json from the CredsForDevs vault entry
# "claude long tokens" (kind config: entries with `label`, `account`, `token`, anywhere in its JSON).
#
# Needs the entry's code-access key in ~/.config/claude-tokens/key (VS Code: right-click the entry, "Enable Code Access...")
# and VS Code open with the vault unlocked: `creds config -` asks that window. The key goes to creds on stdin, the tokens
# never reach a command line or the output, and the file is written as tmp + rename with mode 0600 (0660 in the shared folder
# CLAUDE_KEYS_OUT, 1.14.0), so a session reading it never sees half a file. A failed read leaves the old file as it was. The output names the labels only.
#
# Run by the mod's /keys-sync, or by hand: bash <plugin>/bin/claude-keys-sync.sh
set -euo pipefail

dir="${CLAUDE_TOKENS_DIR:-$HOME/.config/claude-tokens}"
keyfile="$dir/key" # the vault key stays personal, also when the keys file goes to the shared folder
out="${CLAUDE_KEYS_OUT:-$dir}" # 1.14.0: the folder in use (the shared /home/claude-keys: group-readable, 0660)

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

if [ "$out" = "$dir" ]; then
  umask 077
  mode=600
  mkdir -p "$out"
else
  umask 007
  mode=660
  [ -d "$out" ] && [ -w "$out" ] || fail "cannot write $out (the shared keys folder: ask its owner for the group's write right)"
fi
tmp=$(mktemp "$out/.keys.json.XXXXXX")
trap 'rm -f "$tmp"' EXIT
printf '%s\n' "$keys" > "$tmp"
chmod "$mode" "$tmp"
mv -f "$tmp" "$out/keys.json"
trap - EXIT

printf '%s' "$keys" | jq -r --arg out "$out" '"synced \(length) keys into \($out): " + (map(.label) | join(", "))'
