#!/usr/bin/env bash
# Self-test for the two plan:post gates of capability.json on real GSD cores, each in its own trial HOME (needs npm and network).
# Run: bash bin/plan-gates.test.sh [plugin folder]     The plugin folder is for a check of another version of this plugin.
set -u
ROOT="$(cd "${1:-$(dirname "$0")/..}" && pwd)"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
export LC_ALL=C npm_config_cache="${npm_config_cache:-$HOME/.npm}"; unset CLAUDE_CONFIG_DIR GSD_HOME GSD_GATE_PHASE_DIR

check_version() { # <gsd version>: prints one line per case, returns 1 on any wrong verdict
  local v="$1" H="$T/$1" P bad=0 gates; P="$H/project"; mkdir -p "$H/.claude" "$P/.planning/phases"
  npm install --silent --no-audit --no-fund --ignore-scripts --prefix "$H/pkg" "@opengsd/gsd-core@$v" >/dev/null 2>&1 || { echo "FAIL $v: npm install"; return 1; }
  export HOME="$H"; local TOOLS="$H/.claude/gsd-core/bin/gsd-tools.cjs"
  node "$H/pkg/node_modules/@opengsd/gsd-core/bin/install.js" --claude --global >/dev/null 2>&1
  [ "$(cat "$H/.claude/gsd-core/VERSION" 2>/dev/null)" = "$v" ] || { echo "FAIL $v: not installed in the trial HOME"; return 1; }
  node "$TOOLS" capability install "$ROOT" --scope global --yes >/dev/null 2>&1 || { echo "FAIL $v: capability install"; return 1; }
  cd "$P" && git init -q && echo '{}' > .planning/config.json && printf '# Roadmap\n' > .planning/ROADMAP.md
  # the gates as GSD hands them to the workflow, in order: discovery, gap budget
  gates="$(node "$TOOLS" loop render-hooks plan:post --raw | node -e '
    const h = JSON.parse(require("fs").readFileSync(0)).activeHooks.filter((x) => x.kind === "gate" && x.check.predicate && /neonflower/.test(x.check.predicate.command));
    process.stdout.write(h.map((x) => JSON.stringify(x.check.predicate)).join("\n"))')"
  [ "$(printf '%s\n' "$gates" | grep -c .)" = 2 ] || { echo "FAIL $v: expected 2 plan:post gates"; return 1; }
  local G1 G2; G1="$(printf '%s\n' "$gates" | sed -n 1p)"; G2="$(printf '%s\n' "$gates" | sed -n 2p)"

  # verdict <predicate> <folder>: pass | block <message> | error (GSD skips a gate that errors, so it does not block)
  verdict() {
    node "$TOOLS" check predicate --predicate "$1" --phase-dir "$2" --phase-number 7 --phase-req-ids TBD --raw 2>/dev/null | node -e '
      let j; try { j = JSON.parse(require("fs").readFileSync(0)); } catch { j = {}; }
      console.log(j.block === true ? `block ${j.message}` : j.block === false ? "pass" : "error")'
  }
  want() { # <gate name> <predicate> <case> <folder> <pattern of the verdict>
    local got; got="$(verdict "$2" "$4")"
    # shellcheck disable=SC2053 # $5 is a pattern
    if [[ "$got" == $5 ]]; then echo "ok   $v $1: $3"; else echo "FAIL $v $1: $3: ${got:0:160}"; bad=1; fi
  }
  local d='.planning/phases/07-it'\''s a łódź'; mkdir -p "$d-pass" "$d-block"
  echo 'proceed: yes' > "$d-pass/07-DISCOVERY.md"; echo 'proceed: no' > "$d-block/07-DISCOVERY.md"
  echo 'gap_closure: true' > "$d-pass/07-02-PLAN.md"
  for n in 02 03; do echo 'gap_closure: true' > "$d-block/07-$n-PLAN.md"; done; touch "$d-block/07-02-SUMMARY.md"
  mkdir -p "$d-empty"
  want discovery "$G1" 'must pass' "$d-pass" pass
  want discovery "$G1" 'must pass, no DISCOVERY.md' "$d-empty" pass
  want discovery "$G1" 'must block' "$d-block" 'block *do not proceed*'
  want gap-budget "$G2" 'must pass' "$d-pass" pass
  want gap-budget "$G2" 'must block' "$d-block" 'block *gap-closure round already ran*'
  touch "$d-block/07-GAP-DECISION.md"; want gap-budget "$G2" 'must pass, decision recorded' "$d-block" pass
  for g in 1 2; do
    local G="G$g" name=discovery; [ $g = 2 ] && name=gap-budget
    want $name "${!G}" 'folder missing' '.planning/phases/99-none' 'block *no phase folder*'
    want $name "${!G}" 'folder not passed' '' 'block *no phase folder*'
  done
  return $bad
}
pids=(); for v in 1.24.0 1.26.0; do check_version "$v" > "$T/$v.log" 2>&1 & pids+=($!); done
rc=0; for p in "${pids[@]}"; do wait "$p" || rc=1; done
cat "$T"/*.log
[ $rc = 0 ] && echo "plan-gates self-test ok"; exit $rc
