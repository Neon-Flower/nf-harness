#!/usr/bin/env bash
# Self-test for phase-repos.sh with two throwaway repos. Run: bash bin/phase-repos.test.sh
set -u
H="$(cd "$(dirname "$0")" && pwd)/phase-repos.sh"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mk() { git init -q -b main "$T/$1" && git -C "$T/$1" commit -q --allow-empty -m init; git -C "$T/$1" update-ref refs/remotes/origin/main main; git -C "$T/$1" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main; }
c() { git -C "$T/$1" commit -q --allow-empty -m "$2"; }
fail() { echo "FAIL: $1"; exit 1; }
mk plan; mk code
git -C "$T/plan" switch -q -c gsd/phase-7-demo; c plan "docs(7): plan"; c plan "feat(7-01): thing"
git -C "$T/code" switch -q -c gsd/phase-7-api;  c code "feat(07-01): wrong scope digits"; c code "feat(7-01): api"; c code "fix(8-02): other phase"
git -C "$T/code" switch -q main
out="$(NF_LINKED_REPOS="$T/code" bash "$H" 7 "$T/plan" 2>"$T/err")"
[ "$(printf '%s\n' "$out" | grep -c .)" = 2 ] || fail "two repos expected, got: $out"
printf '%s\n' "$out" | grep -q "gsd/phase-7-demo	2	" || fail "plan repo: 2 phase-7 commits"
printf '%s\n' "$out" | grep -q "gsd/phase-7-api	1	" || fail "code repo: 1 phase-7 commit (07- and 8- excluded)"
grep -q "other phases" "$T/err" || fail "warning for mixed branch"
printf '%s\n' "$out" | grep "phase-7-api" | cut -f2 | grep -q '^-$' || fail "code branch not checked out -> worktree '-'"
# a change already on main does not count (real file change, so git can match the patch)
mk solo; git -C "$T/solo" switch -q -c gsd/phase-9-x; echo a > "$T/solo/f"; git -C "$T/solo" add f; git -C "$T/solo" commit -q -m "feat(9-01): f"
git -C "$T/solo" switch -q main; git -C "$T/solo" cherry-pick gsd/phase-9-x >/dev/null; git -C "$T/solo" update-ref refs/remotes/origin/main main
[ -z "$(NF_LINKED_REPOS="" bash "$H" 9 "$T/solo" 2>/dev/null)" ] || fail "change already on main must not count"
git -C "$T/plan" branch -q gsd/phase-7-second
git -C "$T/plan" switch -q main; NF_LINKED_REPOS="" bash "$H" 7 "$T/plan" >"$T/o4" 2>&1; e=$?; [ $e = 4 ] || cat "$T/o4"; [ $e = 4 ] || fail "two phase-7 branches and none checked out -> exit 4"
echo "phase-repos self-test ok"
