#!/usr/bin/env bash
# List every repo that holds work for GSD phase N: this repo plus neonflower.linked_repos.
# Output, one line per repo with work: <repo root>\t<worktree dir or ->\t<branch>\t<commits ahead of base>\t<base ref>
# Exit 0 with output, 4 when a linked repo has more than one candidate branch (listed on stderr), 0 with no output = nothing to ship.
# Usage: phase-repos.sh <N> [project dir, default $PWD]
set -uo pipefail
N="${1:?usage: phase-repos.sh <phase number> [project dir]}"; P="${2:-$PWD}"
TOOLS="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/gsd-core/bin/gsd-tools.cjs"
LINKED="${NF_LINKED_REPOS-$(bash "$(dirname "$0")/nf-config.sh" neonflower.linked_repos "$P")}"
[ "$LINKED" = null ] && LINKED=""
base_of() { local r; for r in $(git -C "$1" remote); do git -C "$1" symbolic-ref --quiet --short "refs/remotes/$r/HEAD" 2>/dev/null && return; done; echo main; }
# worktree that has <branch> checked out, else "-"
wt_of() { git -C "$1" worktree list --porcelain | awk -v b="refs/heads/$2" '/^worktree /{w=substr($0,10)} $0=="branch " b {print w; f=1} END{if(!f) print "-"}' | head -1; }
rc=0
emit() { # repo, preferred branch (used only when it is a phase-N branch)
  local repo="$1" br="$2" base ahead
  base="$(base_of "$repo")"
  case "$br" in *phase-"$N"-*) ;; *) br="" ;; esac
  if [ -z "$br" ]; then
    c=(); while IFS= read -r x; do [ -n "$x" ] && c+=("$x"); done < <(git -C "$repo" for-each-ref --format='%(refname:short)' "refs/heads/*phase-$N-*" "refs/heads/*/phase-$N-*" | sort -u)
    [ "${#c[@]}" -eq 0 ] && return
    if [ "${#c[@]}" -gt 1 ]; then echo "phase-repos: $repo has several phase-$N branches: ${c[*]}" >&2; rc=4; return; fi
    br="${c[0]}"
  fi
  # count only commits whose change is not on base yet (a cherry-picked copy on base does not count)
  # and whose conventional-commit scope names this phase: (N), (N-02), (phase-N)
  local all mine
  all="$(git -C "$repo" log --format=%s --cherry-pick --right-only "$base...$br" 2>/dev/null)"
  mine="$(printf '%s\n' "$all" | grep -Ec "^[a-z]+(\((phase-)?$N(-[0-9]+)?\))!?:" || true)"
  [ -n "$all" ] && [ "$(printf '%s\n' "$all" | grep -c .)" -gt "$mine" ] && echo "phase-repos: $repo $br also carries commits of other phases; only phase $N commits counted" >&2
  ahead="$mine"
  [ "$ahead" -gt 0 ] && printf '%s\t%s\t%s\t%s\t%s\n' "$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir | xargs dirname)" "$(wt_of "$repo" "$br")" "$br" "$ahead" "$base"
}
emit "$P" "$(git -C "$P" branch --show-current)"
IFS=',' read -r -a L <<< "$LINKED"
for r in ${L[@]+"${L[@]}"}; do r="$(echo "$r" | xargs)"; [ -z "$r" ] && continue; r="${r/#\~/$HOME}"; [ -d "$r/.git" ] || [ -f "$r/.git" ] || { echo "phase-repos: linked repo not found: $r" >&2; continue; }; emit "$r" ""; done
exit $rc
