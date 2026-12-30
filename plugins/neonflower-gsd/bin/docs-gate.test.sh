#!/usr/bin/env bash
# Self-test for docs-gate.sh with a throwaway repo. Run: bash bin/docs-gate.test.sh
set -u
G="$(cd "$(dirname "$0")" && pwd)/docs-gate.sh"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fail() { echo "FAIL: $1"; exit 1; }
R="$T/app"; D="$T/07-DOCS.md"
git init -q -b main "$R" && git -C "$R" commit -q --allow-empty -m init
add() { mkdir -p "$R/$(dirname "$1")"; echo x >> "$R/$1"; git -C "$R" add -A && git -C "$R" commit -q -m "feat(7-01): $1"; }
gate() { (cd "$R" && bash "$G" "$D" main app >/dev/null 2>&1); }
git -C "$R" switch -q -c gsd/phase-7
add src/a/test/only.test.ts
gate && fail "missing DOCS.md must fail"
printf '| repo | change | doc page | status |\n|---|---|---|---|\n' > "$D"
gate || fail "only test files changed -> pass"
add src/feature.ts
gate && fail "source change without docs or reason must fail"
echo '| app | new filter | - | not needed |' >> "$D"
gate && fail "'not needed' without a reason must fail"
echo '| other | new filter | - | not needed – internal refactor |' >> "$D"
gate && fail "a reason for another repo must not count"
echo '| app | new filter | - | not needed – internal refactor |' >> "$D"
gate || fail "'not needed' with a reason -> pass"
sed -i.bak '/not needed/d' "$D"
add docs/filters.md
gate || fail "source + docs/ change -> pass"
mkdir -p "$R/.planning"; echo '{"neonflower":{"docs_paths":["apps/docs/src/content/docs/","apps/docs/whats-new-unreleased.md"]}}' > "$R/.planning/config.json"
git -C "$R" add -A && git -C "$R" commit -q -m "chore: config"
gate && fail "custom docs_paths: docs/ no longer counts"
add apps/docs/whats-new-unreleased.md
gate || fail "custom docs_paths: whats-new file counts"
# a gsd-tools whose config-get ignores arrays (capability type string), and the comma-separated form
F="$T/fake/gsd-core/bin"; mkdir -p "$F"; echo 'process.exit(0)' > "$F/gsd-tools.cjs"
git -C "$R" switch -q -c gsd/phase-8
add src/other.ts
gate_fake() { (cd "$R" && CLAUDE_CONFIG_DIR="$T/fake" bash "$G" "$D" main app >/dev/null 2>&1); }
gate_fake || fail "array docs_paths must be read without gsd-tools"
echo '{"neonflower":{"docs_paths":"apps/docs/whats-new-unreleased.md, other/"}}' > "$R/.planning/config.json"
git -C "$R" add -A && git -C "$R" commit -q -m "chore: string config"
gate_fake || fail "comma-separated docs_paths"
echo '{"neonflower":{"docs_paths":["nowhere/"]}}' > "$R/.planning/config.json"
git -C "$R" add -A && git -C "$R" commit -q -m "chore: other config"
gate_fake && fail "docs_paths must really be read: no doc under nowhere/"
(cd "$R" && bash "$G" "$D" no-such-base app >/dev/null 2>&1); [ $? = 2 ] || fail "a diff git cannot read must be exit 2, not a pass"
echo '{ "neonflower": ' > "$R/.planning/config.json"
(cd "$R" && bash "$G" "$D" main app >/dev/null 2>&1); [ $? = 2 ] || fail "a config.json that is not JSON must be exit 2, not the default docs_paths"
echo "docs-gate self-test ok"
