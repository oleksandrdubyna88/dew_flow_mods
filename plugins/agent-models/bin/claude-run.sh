#!/usr/bin/env bash
# claude-run (agent-models 1.13.0): starts Claude Code, and when the agent-models `restart` button asks for it, starts it again
# resumed on the same session. Make `claude` an alias of it once:  alias claude='bash <plugin>/bin/claude-run.sh'
# `claude-run claude-as <label> [args]` runs the long-lived-key starter instead of plain `claude`.
#
# It passes AGENT_MODELS_RUN (a random id for this launch) and AGENT_MODELS_RUN_PID (its own pid) to the child, and on a
# resumed launch AGENT_MODELS_RESUMED (the session id it resumes: the mod then tells that the session was restored), and on any
# restart AGENT_MODELS_PREV_RUN (the run id of the launch before: 1.13.3, the auto restart's loop guard). The mod checks that it
# is this script's direct child, keeps the ids, and removes the variables from its own environment. A press on `restart`
# writes <runtime dir>/agent-models/restart/<run id>.json ({ sessionId, cwd, pid, at, turns }) and ends the session; this script
# then resumes that session in that folder. No marker, a broken one, or one older than 2 minutes: it ends with Claude's code.
set -u

self=$(readlink -f "${BASH_SOURCE[0]}")
launch=$(pwd) # relative path arguments are read against this folder, also after a restart moved to another one
dir="${XDG_RUNTIME_DIR:-$HOME/.cache}/agent-models/restart"
mkdir -p "$dir" && chmod 700 "$dir"

start_key='' # 1.15.2: claude-run --key <label>: start on that key as the login
if [ "${1:-}" = "--key" ]; then
  [ $# -ge 2 ] || { echo "claude-run: --key needs a label" >&2; exit 2; }
  start_key=$2
  shift 2
  [ -n "$start_key" ] || { echo "claude-run: --key needs a label" >&2; exit 2; }
elif [[ "${1:-}" == --key=* ]]; then
  start_key=${1#--key=}
  shift
  [ -n "$start_key" ] || { echo "claude-run: --key needs a label" >&2; exit 2; }
fi
cmd=(claude)
if [ "${1:-}" = "claude-as" ]; then
  [ $# -ge 2 ] || { echo "claude-run: claude-as needs a label" >&2; exit 2; }
  cmd=(claude-as "$2")
  shift 2
fi
real=$(command -v "${cmd[0]}" || true)
[ -n "$real" ] || { echo "claude-run: ${cmd[0]} is not on PATH" >&2; exit 127; }
if [ "$(readlink -f "$real")" = "$self" ]; then
  echo "claude-run: '${cmd[0]}' on PATH is this script itself; put the real claude first on PATH" >&2
  exit 2
fi

# The arguments kept for a restart: the allow-list, with their values. A prompt, -p, -c, -r, --session-id, --fork-session and
# anything else are dropped; an argument it does not know drops them all (a resume with no extra arguments is the safe one).
# A path value that is relative gets the launch folder in front; a JSON value ({…}) or an absolute path stays.
full_path() {
  case "$1" in /* | '{'* | '') printf '%s' "$1" ;; *) printf '%s/%s' "$launch" "$1" ;; esac
}

safe_args() {
  local out=() a
  while [ $# -gt 0 ]; do
    a=$1
    shift
    case "$a" in
      --model | --permission-mode)
        [ $# -gt 0 ] || break # a flag with no value: keep what came before
        out+=("$a" "$1")
        shift
        ;;
      --add-dir | --plugin-dir | --settings | --mcp-config)
        [ $# -gt 0 ] || break
        out+=("$a" "$(full_path "$1")")
        shift
        ;;
      --model=* | --permission-mode=*) out+=("$a") ;;
      --add-dir=* | --plugin-dir=* | --settings=* | --mcp-config=*) out+=("${a%%=*}=$(full_path "${a#*=}")") ;;
      --dangerously-skip-permissions | --verbose | --debug) out+=("$a") ;;
      -p | --print | -c | --continue | --fork-session) ;;
      --resume=* | --session-id=*) ;;
      -r | --resume | --session-id)
        [ $# -gt 0 ] && case "$1" in -*) ;; *) shift ;; esac
        ;;
      -*) return ;; # unknown: keep none
      *) ;;         # a prompt
    esac
  done
  [ ${#out[@]} -eq 0 ] || printf '%s\0' "${out[@]}"
}

args=("$@")
resume_id='' # never one from the calling shell
prev_run='' # 1.13.3: the run id restarted after (the mod's loop guard)
login_key='' login_token='' # 1.15.1: a restart on a key as the login (Claude's own limit stopped the normal login)
go_on='' # 1.15.2: the mod sends its continue prompt only after a limit move
key_token() { # the token of label $1 in file $2 (empty when none); never printed by this script
  [ -r "$2" ] && command -v jq >/dev/null 2>&1 || return 0
  jq -r --arg l "$1" '[.. | objects | select((.label? == $l) and ((.token? | type) == "string"))][0].token // empty' "$2" 2>/dev/null
}
if [ -n "$start_key" ]; then
  if [ "$(basename -- "${cmd[0]}")" = claude-as ]; then
    echo "claude-run: started as claude-as: --key is not used" >&2
  elif ! [[ "$start_key" =~ ^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}$ ]]; then
    echo "claude-run: --key: '$start_key' is not a key label" >&2
    exit 2
  else
    shared="${AGENT_MODELS_SHARED_DIR:-/home/claude-keys}/keys.json"
    if [ -r "$shared" ]; then start_file=$shared; else start_file="$HOME/.config/claude-tokens/keys.json"; fi
    login_token=$(key_token "$start_key" "$start_file")
    [ -n "$login_token" ] || { echo "claude-run: --key: no token for key '$start_key' in '$start_file' (or no jq)" >&2; exit 2; }
    login_key=$start_key
    echo "claude-run: starting on key $start_key" >&2
  fi
fi
while :; do
  run=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
  started=$(date +%s)
  if [ -n "$login_token" ]; then
    # the token only in the child's environment: never an argument (ps) and never printed
    CLAUDE_CODE_OAUTH_TOKEN="$login_token" AGENT_MODELS_LOGIN_KEY="$login_key" AGENT_MODELS_GO_ON="$go_on" AGENT_MODELS_RUN="$run" AGENT_MODELS_RUN_PID=$$ AGENT_MODELS_RESUMED="${resume_id:-}" AGENT_MODELS_PREV_RUN="${prev_run:-}" "${cmd[@]}" "${args[@]+"${args[@]}"}"
  else
    AGENT_MODELS_LOGIN_KEY='' AGENT_MODELS_GO_ON='' AGENT_MODELS_RUN="$run" AGENT_MODELS_RUN_PID=$$ AGENT_MODELS_RESUMED="${resume_id:-}" AGENT_MODELS_PREV_RUN="${prev_run:-}" "${cmd[@]}" "${args[@]+"${args[@]}"}"
  fi
  code=$?
  marker="$dir/$run.json"
  if [ "${resumed:-0}" = 1 ] && [ "$code" -ne 0 ] && [ $(($(date +%s) - started)) -lt 5 ]; then
    echo "claude-run: the resume of session ${sid:-?} failed (code $code); start it by hand: claude --resume ${sid:-}" >&2
    exit "$code"
  fi
  [ -s "$marker" ] || { rm -f "$marker"; exit "$code"; }
  m=$(cat "$marker")
  rm -f "$marker"
  sid=$(printf '%s' "$m" | sed -n 's/.*"sessionId":"\([A-Za-z0-9-]*\)".*/\1/p')
  cwd=$(printf '%s' "$m" | sed -n 's/.*"cwd":"\([^"]*\)".*/\1/p')
  at=$(printf '%s' "$m" | sed -n 's/.*"at":\([0-9]*\).*/\1/p')
  turns=$(printf '%s' "$m" | sed -n 's/.*"turns":\([0-9]*\).*/\1/p')
  want_login=$(printf '%s' "$m" | sed -n 's/.*"login":"\([A-Za-z0-9][A-Za-z0-9._@+-]*\)".*/\1/p')
  [ ${#want_login} -le 64 ] || want_login='' # as the mod's labels
  keys_file=$(printf '%s' "$m" | sed -n 's/.*"keysFile":"\([^"]*\)".*/\1/p')
  go_on=$(printf '%s' "$m" | grep -q '"goOn":true' && echo 1 || true)
  now=$(($(date +%s) * 1000))
  [ -n "$sid" ] && [ -n "$at" ] && [ $((now - at)) -le 120000 ] || exit "$code"
  if [ -n "$cwd" ] && ! cd "$cwd" 2>/dev/null; then
    echo "claude-run: cannot go to the session folder '$cwd'; start it by hand there: claude --resume $sid" >&2
    exit "$code"
  fi
  kept=()
  while IFS= read -r -d '' x; do kept+=("$x"); done < <(safe_args "${args[@]+"${args[@]}"}")
  if [ "${turns:-1}" = 0 ]; then
    args=("${kept[@]+"${kept[@]}"}")
    resume_id=''
  else
    args=(--resume "$sid" "${kept[@]+"${kept[@]}"}")
    resume_id=$sid # 1.13.2: the mod tells "session … restored"
  fi
  login_key='' login_token='' # a restart without `login` starts on the normal login again
  if [ -n "$want_login" ] && [ "$(basename -- "${cmd[0]}")" = claude-as ]; then
    echo "claude-run: started as claude-as: its own key stays the login (no key login over it)" >&2
  elif [ -n "$want_login" ]; then
    if command -v jq >/dev/null 2>&1 && [ -r "$keys_file" ]; then
      login_token=$(key_token "$want_login" "$keys_file")
    fi
    if [ -n "$login_token" ]; then
      login_key=$want_login
      echo "claude-run: restarting on key $want_login" >&2
    else
      echo "claude-run: no token for key '$want_login' in '$keys_file' (or no jq): resuming on the normal login (no continue prompt is sent)" >&2
    fi
  fi
  resumed=1
  prev_run=$run # 1.13.3: the next process knows which run it follows
  echo "claude-run: restarting session $sid" >&2
done
