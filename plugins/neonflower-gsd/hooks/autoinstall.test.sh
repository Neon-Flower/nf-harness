#!/usr/bin/env bash
# autoinstall.sh: plugin skills keep disable-model-invocation (listed once); the staged gsd-nf-* and installed copies drop it.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(dirname "$HERE")"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
CFG="$T/cfg"; mkdir -p "$CFG/gsd-core/bin" "$CFG/skills"; echo 1.0.0 > "$CFG/gsd-core/VERSION"
# Stub gsd-tools: install copies the bundle's skills into the capability dir, as gsd-core does.
cat > "$CFG/gsd-core/bin/gsd-tools.cjs" <<'JS'
const fs = require('fs'), path = require('path'), [, , , op, src] = process.argv;
const cap = path.join(process.env.GSD_HOME, '.gsd', 'capabilities', 'neonflower');
if (op === 'remove') fs.rmSync(cap, { recursive: true, force: true });
if (op === 'install') { fs.mkdirSync(cap, { recursive: true }); fs.cpSync(path.join(src, 'skills'), path.join(cap, 'skills'), { recursive: true }); fs.copyFileSync(path.join(src, 'capability.json'), path.join(cap, 'capability.json')); }
JS
run() { CLAUDE_PLUGIN_ROOT="$ROOT" CLAUDE_CONFIG_DIR="$CFG" GSD_HOME="$T" bash "$HERE/autoinstall.sh"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
FLAG='^disable-model-invocation: true$'
n=$(ls -d "$ROOT"/skills/*/ | wc -l)
[ "$(grep -l "$FLAG" "$ROOT"/skills/*/SKILL.md | wc -l)" -eq "$n" ] || fail "every plugin skill carries the flag"
run | grep -q "installed/refreshed" || fail "first run installs"
[ "$(ls -d "$CFG"/skills/gsd-nf-*/ | wc -l)" -eq "$n" ] || fail "every skill staged"
! grep -lq "$FLAG" "$CFG"/skills/gsd-nf-*/SKILL.md || fail "staged copies drop the flag"
! grep -lq "$FLAG" "$T"/.gsd/capabilities/neonflower/skills/*/SKILL.md || fail "installed copies drop the flag"
grep -q '^name: nf-review$' "$CFG/skills/gsd-nf-review/SKILL.md" || fail "the rest of the frontmatter stays"
[ -z "$(run)" ] || fail "an unchanged bundle is a no-op"
cp "$ROOT/skills/nf-ship/SKILL.md" "$T/.gsd/capabilities/neonflower/skills/nf-ship/SKILL.md"   # a gsd-core restage copied the flag back
run | grep -q "installed/refreshed" || fail "a flagged installed copy triggers a refresh"
! grep -lq "$FLAG" "$T"/.gsd/capabilities/neonflower/skills/*/SKILL.md || fail "refresh strips it again"
echo "autoinstall.test.sh: ok"
