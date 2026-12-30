#!/usr/bin/env bash
# Print a .planning/config.json value: the checked-out branch first, then the repo's default branch
# (phase branches cut before a setting was added still see it). Usage: nf-config.sh <dotted.key> [dir]
set -uo pipefail
K="${1:?key}"; D="${2:-$PWD}"
TOOLS="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/gsd-core/bin/gsd-tools.cjs"
v="$(cd "$D" && node "$TOOLS" config-get "$K" 2>/dev/null | sed -e 's/^"//' -e 's/"$//' -e 's/\\"/"/g')"
# config-get skips values whose type differs from the capability schema (a JSON array for a string key): read the file itself
if [ -z "$v" ] || [ "$v" = null ]; then
  v="$(cat "$D/.planning/config.json" 2>/dev/null | node -e '
      let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{let o=JSON.parse(s);for(const p of process.argv[1].split(".")){o=o==null?undefined:o[p]}
      if(o!=null&&o!=="")process.stdout.write(typeof o==="string"?o:JSON.stringify(o))}catch{}})' "$K")"
fi
if [ -z "$v" ] || [ "$v" = null ]; then
  for r in $(git -C "$D" remote 2>/dev/null); do
    b="$(git -C "$D" symbolic-ref --quiet --short "refs/remotes/$r/HEAD" 2>/dev/null)" || continue
    v="$(git -C "$D" show "$b:.planning/config.json" 2>/dev/null | node -e '
      let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{let o=JSON.parse(s);for(const p of process.argv[1].split(".")){o=o==null?undefined:o[p]}
      if(o!=null&&o!=="")process.stdout.write(typeof o==="string"?o:JSON.stringify(o))}catch{}})' "$K")"
    [ -n "$v" ] && break
  done
fi
[ "$v" = null ] && v=""
printf '%s' "$v"
