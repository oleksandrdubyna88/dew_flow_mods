#!/usr/bin/env bash
# claude-run-setup (agent-models 1.13.1): adds the restart starter to a shell rc file, so `claude` starts through claude-run.
#   claude-run-setup.sh <rc file> <claude-run.sh path>
# The `restart ▾` list runs it on `set up`, and `copy the lines` copies the same call as one line to paste into a terminal.
# It prints one word: `added`, `updated` (an old block with another path was replaced) or `already`.
# Safe by design: every check comes before any change. A file that cannot be written, or a block whose end line is missing,
# changes nothing. A new block is only appended. An old block is replaced by writing the whole new text to a temp file beside
# the real file (a symlinked rc file is followed), with its mode, and renaming it into place. The first backup
# (<rc>.agent-models-backup, the file before any setup) is kept; later runs never write over it.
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

# The real file behind a symlink, and whether it (or, for a new file, its folder) can be written.
target=$(readlink -m -- "$rc")
if [ -e "$target" ]; then
  [ -f "$target" ] || { echo "claude-run-setup: $rc is not a regular file" >&2; exit 1; }
  [ -r "$target" ] && [ -w "$target" ] || { echo "claude-run-setup: $rc cannot be read and written; nothing changed" >&2; exit 1; }
else
  [ -w "$(dirname -- "$target")" ] || { echo "claude-run-setup: cannot create $rc; nothing changed" >&2; exit 1; }
fi

backup() {
  [ -e "$target" ] && [ ! -e "$rc.agent-models-backup" ] && cp -p -- "$target" "$rc.agent-models-backup"
  return 0
}

# The blocks in the file (a trailing CR is ignored, for a file with CRLF ends): the text of the last one, and whether every
# begin line has its end line after it. awk exits 3 for an unclosed block.
state=0
current=''
if [ -e "$target" ]; then
  current=$(awk -v b="$BEGIN" -v e="$END" '
    { l = $0; sub(/\r$/, "", l) }
    l == b { if (open) exit 3; open = 1; n += 1; text = l; next }
    open && l == e { open = 0; text = text "\n" l; last = text; next }
    open { text = text "\n" l }
    END { if (open) exit 3; if (n > 0) printf "%s", last; exit (n > 0 ? 4 : 0) }
  ' "$target") || state=$?
fi
case $state in
  3) echo "claude-run-setup: $rc has '$BEGIN' with no '$END' after it; fix it by hand; nothing changed" >&2; exit 1 ;;
  0) # no block: append
    backup
    if [ -s "$target" ] && [ "$(tail -c 1 -- "$target" | od -An -c | tr -d ' ')" != '\n' ]; then printf '\n' >> "$target"; fi
    printf '%s\n' "$block" >> "$target"
    echo added
    ;;
  4)
    if [ "$current" = "$block" ]; then
      echo already
      exit 0
    fi
    backup
    tmp=$(mktemp -- "$target.agent-models.XXXXXX")
    trap 'rm -f -- "$tmp"' EXIT
    awk -v b="$BEGIN" -v e="$END" '
      { l = $0; sub(/\r$/, "", l) }
      l == b { skip = 1; next }
      skip && l == e { skip = 0; next }
      !skip { print }
    ' "$target" > "$tmp"
    printf '%s\n' "$block" >> "$tmp"
    chmod --reference="$target" -- "$tmp"
    mv -f -- "$tmp" "$target"
    trap - EXIT
    echo updated
    ;;
  *) echo "claude-run-setup: cannot read $rc (awk $state); nothing changed" >&2; exit 1 ;;
esac
