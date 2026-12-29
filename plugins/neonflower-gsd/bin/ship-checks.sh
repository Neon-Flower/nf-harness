#!/usr/bin/env bash
# Runs the project's local ship checks and the UX gate (ux-gate.cjs); on success records HEAD as ship-ready (inside .git, so the tree stays clean).
# Commands: neonflower.check_commands, else workflow build_command && test_command from .planning/config.json.
set -uo pipefail
TOOLS="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/gsd-core/bin/gsd-tools.cjs"
get() { bash "$(dirname "$0")/nf-config.sh" "$1" "$PWD"; }
CMD="$(get neonflower.check_commands)"
if [ -z "$CMD" ] || [ "$CMD" = "null" ]; then
  B="$(get build_command)"; [ -z "$B" ] || [ "$B" = null ] && B="$(get workflow.build_command)"
  T="$(get test_command)";  [ -z "$T" ] || [ "$T" = null ] && T="$(get workflow.test_command)"
  CMD="$(printf '%s' "${B:+$B}${B:+${T:+ && }}${T:+$T}" | sed 's/^null$//')"
fi
if [ -z "$CMD" ] || [ "$CMD" = "null" ]; then
  echo "nf-ship: no local checks configured. Set neonflower.check_commands in .planning/config.json." >&2; exit 2
fi
MARK="$(git rev-parse --git-dir)/nf-ship-ready"
rm -f "$MARK"
echo "nf-ship: running local checks: $CMD"
if bash -c "$CMD" && node "$(dirname "$0")/ux-gate.cjs"; then
  git rev-parse HEAD > "$MARK"
  S="$(git status --porcelain --untracked-files=no)" || { rm -f "$MARK"; echo "nf-ship: checks passed but git status failed, so the commit cannot be marked ready." >&2; exit 3; }
  [ -z "$S" ] || { rm -f "$MARK"; echo "nf-ship: checks passed but changed tracked files (formatter?). Commit them and run again." >&2; exit 3; }
  echo "nf-ship: local checks green at $(cut -c1-9 "$MARK")"
else
  echo "nf-ship: local checks or the UX gate FAILED" >&2; exit 1
fi
