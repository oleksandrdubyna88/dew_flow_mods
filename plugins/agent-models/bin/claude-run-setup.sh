#!/usr/bin/env bash
# claude-run-setup (agent-models 1.13.1): adds the restart starter to a shell rc file, so `claude` starts through claude-run.
#   claude-run-setup.sh <rc file> <claude-run.sh path>
# The `restart ▾` list runs it on `set up`, and `copy the lines` copies the same call as one line to paste into a terminal.
# It prints one word: `added`, `updated` (an old block with another path was replaced) or `already`.
# Safe by design: a new block is only appended (the file is never rewritten, so a failed write cannot empty it). An old block
# is removed with `sed -i` (a temp file renamed into place, following a symlinked rc file), after a backup copy.
set -eu

[ $# -eq 2 ] || { echo "usage: claude-run-setup.sh <rc file> <claude-run.sh path>" >&2; exit 2; }
rc=$1
script=$2
[ -f "$script" ] || { echo "claude-run-setup: no starter at $script" >&2; exit 1; }

BEGIN='# >>> agent-models claude-run (the restart button) >>>'
END='# <<< agent-models claude-run <<<'

# A shell word in single quotes, any character safe: ' becomes '\''.
quote() {
  local s=${1//\'/\'\\\'\'}
  printf "'%s'" "$s"
}

# The alias value is itself a command line: bash plus the quoted path; that whole line is quoted once more for `alias`.
line="bash $(quote "$script")"
block="$BEGIN
alias claude=$(quote "$line")
alias claude-run=$(quote "$line")
$END"

if [ -f "$rc" ] && grep -qxF "$BEGIN" "$rc"; then
  current=$(sed -n "\\|^$BEGIN\$|,\\|^$END\$|p" "$rc")
  if [ "$current" = "$block" ]; then
    echo already
    exit 0
  fi
  cp -p -- "$(readlink -f -- "$rc")" "$rc.agent-models-backup"
  sed --follow-symlinks -i "\\|^$BEGIN\$|,\\|^$END\$|d" "$rc"
  word=updated
else
  [ -f "$rc" ] && cp -p -- "$(readlink -f -- "$rc")" "$rc.agent-models-backup"
  word=added
fi
# A file that does not end with a newline gets one first, so the block starts on its own line.
if [ -s "$rc" ] && [ "$(tail -c 1 -- "$rc" | od -An -c | tr -d ' ')" != '\n' ]; then printf '\n' >> "$rc"; fi
printf '%s\n' "$block" >> "$rc"
echo "$word"
