#!/usr/bin/env bash
# SubagentStart: hand the named rules skill to the subagent as additionalContext (the only form Claude Code delivers).
set -u
ROOT="${CLAUDE_PLUGIN_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
F="$ROOT/skills/${1:-}/SKILL.md"
[ -f "$F" ] || exit 0
BODY="$(awk 'BEGIN{c=0} /^---$/{c++; next} c>=2{print}' "$F")"
node -e 'const b=require("fs").readFileSync(0,"utf8"); process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"SubagentStart",additionalContext:b}}))' <<<"$BODY"
