#!/usr/bin/env bash
# Self-test for review-gate.cjs with throwaway repos. Run: bash bin/review-gate.test.sh
set -u
G="$(cd "$(dirname "$0")" && pwd)/review-gate.cjs"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fail() { echo "FAIL: $1"; exit 1; }
O="$T/origin.git"; R="$T/app"
git init -q --bare -b main "$O"
git init -q -b main "$R" && mkdir -p "$R/.planning" && echo '{}' > "$R/.planning/config.json"
git -C "$R" add -A && git -C "$R" commit -q -m init && git -C "$R" remote add origin "$O" && git -C "$R" push -q origin main && git -C "$R" fetch -q origin
add() { mkdir -p "$R/$(dirname "$1")"; echo x >> "$R/$1"; git -C "$R" add -A && git -C "$R" commit -q -m "feat: $1"; }
# hook verdict for a Bash command run in $2 (default the repo): prints a deny JSON or nothing
hook() { node -e 'process.stdout.write(JSON.stringify({tool_name:"Bash",cwd:process.argv[2],tool_input:{command:process.argv[1]}}))' "$1" "${2:-$R}" | node "$G" 2>/dev/null; }
denied() { hook "$@" | grep -q '"deny"'; }
rec() { (cd "$R" && node "$G" "$@" >/dev/null 2>&1); }
# one clean code round and one clean final security review of the whole change, then the record
review() { rec round code --from base --findings 0 && rec round security --from base --findings 0 && rec record "$@"; }

git -C "$R" switch -q -c fix-1
add src/app.ts
denied "git push -u origin fix-1" || fail "push without a record must be refused"
denied "gh pr create --draft --title x --body y" || fail "gh pr create without a record must be refused"
denied "gh pr ready" || fail "gh pr ready without a record must be refused"
denied "env -u AI_AGENT \$(env | grep -o '^CLAUDE[A-Z_0-9]*' | sed 's/^/-u /') git push origin fix-1" || fail "an env -u prefixed push must be refused"
denied "cd $R && git push origin fix-1" "$T" || fail "cd <repo> && git push without a record must be refused"
denied "git -C $R push origin fix-1" "$T" || fail "git -C <repo> push without a record must be refused"
rec docs-only && fail "docs-only must refuse a source change"
rec record && fail "record without rounds must be refused"
review || fail "record must succeed on a clean tree"
denied "git push -u origin fix-1" && fail "push with a record for HEAD must pass"
denied "gh pr ready" && fail "gh pr ready with a record must pass"
denied "env -u AI_AGENT \$(env | grep -o '^CLAUDE[A-Z_0-9]*' | sed 's/^/-u /') git push -u origin fix-1 2>&1 | tail -5" && fail "an env -u prefixed push of a reviewed commit must pass"
denied "$(printf "git commit -q -F - <<'EOF'\nfix: bash -c git push; gh pr create\nEOF\ngit push origin fix-1")" || fail "a commit and a push in one command must be refused, also after a heredoc message"
[ -f "$(git -C "$R" rev-parse --path-format=absolute --git-common-dir)/nf-reviews/$(git -C "$R" rev-parse HEAD).json" ] || fail "record file must be keyed by the HEAD sha"
add src/more.ts
denied "git push origin fix-1" || fail "a record for an older sha must not count"
echo dirty >> "$R/src/more.ts"
rec record && fail "record must refuse uncommitted changes"
rec round code --from base --findings 1 || fail "a round logs HEAD while its fixes are still uncommitted"
git -C "$R" checkout -q -- src/more.ts
denied "git push origin main" && fail "a ref with no change against the base passes"

git -C "$R" switch -q -c docs-1 main
add README.md
add .planning/quick/1-x/SUMMARY.md
add .planning/workstreams/w/state.json
add .planning/quick/1-x/shot.png
denied "git push origin docs-1" || fail "docs-only branch still needs its docs-only record"
rec docs-only || fail "docs-only must pass for only .md and .planning/ files"
denied "git push origin docs-1" && fail "docs-only record must let the push pass"
grep -q 'docs-only, no review' "$(git -C "$R" rev-parse --path-format=absolute --git-common-dir)/nf-reviews/$(git -C "$R" rev-parse HEAD).json" || fail "docs-only record must say so"
add docs/guide.mdx
rec docs-only && fail "a .mdx file is not docs-only"

denied "git push origin --tags" && fail "tag pushes are not gated"
denied "git push origin --delete old-branch" && fail "branch deletions are not gated"
denied "git status" && fail "other commands pass"
denied 'git commit -m "then git push"' && fail "quoted text is data"

# --- bypasses from the independent review (each must fail closed) ---
GD="$(git -C "$R" rev-parse --path-format=absolute --git-common-dir)"
N0="$T/plain0"; git init -q -b main "$N0" && git -C "$N0" commit -q --allow-empty -m init
git -C "$R" switch -q -c rev-1 main
add src/r.ts
review || fail "record rev-1"
REV1="$(git -C "$R" rev-parse HEAD)"
# 1. --tags / --prune / --mirror do not switch the gate off
denied "git push origin --tags fix-1" || fail "--tags plus an unreviewed branch must be refused"
denied "git push --prune origin fix-1" || fail "--prune must not switch the gate off"
denied "git push --mirror origin" || fail "--mirror checks every branch"
denied "git push --tags" && fail "a pure --tags push is not gated"
denied "git push origin --delete fix-1" && fail "a pure delete is not gated"
# 2. --all and bare push
denied "git push --all origin" || fail "--all with HEAD reviewed but another branch not must be refused"
denied "git push origin" && fail "bare push of the reviewed current branch passes"
denied "git push" && fail "bare git push of the reviewed current branch passes"
git -C "$R" config push.default matching
denied "git push origin" || fail "bare push with push.default=matching must be refused"
git -C "$R" config --unset push.default
git -C "$R" config remote.origin.push 'refs/heads/*:refs/heads/*'
denied "git push origin" || fail "bare push with remote.origin.push must be refused"
git -C "$R" config --unset remote.origin.push
git -C "$R" switch -q fix-1
denied "git push" || fail "bare push of an unreviewed current branch must be refused"
git -C "$R" switch -q rev-1
# 3. sources the gate cannot resolve
denied 'git push origin $BR' || fail "a variable refspec must be refused"
denied 'git push origin "$(git branch --show-current)"' || fail "a command-substitution refspec must be refused"
denied "git push origin nosuch:nosuch" || fail "an unknown source must be refused"
denied "gh pr create --head someone:fix-1 --title x" || fail "gh pr create --head owner:branch must be refused"
denied "gh pr create --head rev-1 --title x" && fail "gh pr create --head <reviewed branch> passes"
denied "gh pr create --head=fix-1 --title x" || fail "gh pr create --head=<unreviewed> must be refused"
denied "git push origin :old" && fail "a delete refspec passes"
denied "git push origin tag v9" && fail "the word tag passes"
denied "git push origin HEAD:refs/heads/x" && fail "HEAD:dst of a reviewed HEAD passes"
# 4. wrappers and separators
denied 'bash -c "git push origin fix-1"' || fail "bash -c push of an unreviewed branch must be refused"
denied 'bash -c "git push origin rev-1"' && fail "bash -c push of a reviewed branch is read and passes"
denied "sh -c 'gh pr create --head fix-1 --title x'" || fail "sh -c gh pr create of an unreviewed head must be refused"
denied "bash -lc 'git push origin fix-1'" || fail "bash -lc push must be refused"
denied "x=\$(bash -c 'git push origin fix-1')" || fail "bash -c inside \$( ) must be refused"
denied "ssh host 'git push origin fix-1'" || fail "ssh wrapper must be refused"
# quoted prose is data, also with brackets and separators inside it (re-review 1)
denied 'git commit -m "fix(gate): stop git push bypass"' && fail "a commit message with git push and brackets passes"
denied 'git commit -am "explain how git push works (and gh pr create)"' && fail "a commit message with (gh pr create) passes"
denied 'gh pr create --title x --body "Refuses git push (and gh pr create) without a record"' && fail "a PR body mentioning git push passes for a reviewed HEAD"
denied "git commit -m 'a; git push origin fix-1'" && fail "single-quoted prose with ; git push passes"
# prose that quotes a bash -c or eval push is still prose (third review 1)
denied "git commit -m \"fix(gate): deny bash -c 'git push origin x' wrappers\"" && fail "a commit message quoting a bash -c push passes"
denied "gh pr create --title x --body 'Refuses \`bash -c \"git push\"\` and \`eval \"git push\"\` wrappers'" && fail "a single-quoted PR body quoting bash -c and eval pushes passes"
denied "gh pr create --title x --body \"Refuses \\\`git push\\\` wrappers\"" && fail "a PR body with escaped backticks passes"
denied "gh pr create --title x --body \"Refuses \`bash -c 'git push'\` wrappers\"" || fail "unescaped backticks in double quotes run the push: must be refused"
# a folder in a variable is not followed: refused when the command pushes (third review 4)
denied "R2=$R; cd \$R2 && git push origin fix-1" "$N0" || fail "cd \$VAR && push must be refused"
denied "bash -c 'cd \$0 && git push origin fix-1' $R" "$N0" || fail "bash -c 'cd \$0 && push' must be refused"
denied "git -C \$R2 push origin fix-1" "$N0" || fail "git -C \$VAR push must be refused"
denied "cd \$R2 && git status" "$N0" && fail "cd \$VAR without a push passes"
# a gated repo reached from a non-gated folder (re-review 3)
denied "cd $R && bash -c 'git push origin fix-1'" "$N0" || fail "cd <gated> && bash -c push from a non-gated folder must be refused"
denied "bash -c 'cd $R && git push origin fix-1'" "$N0" || fail "bash -c 'cd <gated> && push' from a non-gated folder must be refused"
denied "eval 'cd $R; git push origin fix-1'" "$N0" || fail "eval 'cd <gated>; push' from a non-gated folder must be refused"
denied "(git push origin fix-1)" || fail "subshell push must be refused"
denied "{ git push origin fix-1; }" || fail "group push must be refused"
denied "true | git push origin fix-1" || fail "push after a pipe must be refused"
denied "sleep 0 & git push origin fix-1" || fail "push after & must be refused"
denied "echo | xargs git push origin" || fail "xargs push must be refused"
denied 'x=$(git push origin fix-1)' || fail "push inside \$( ) must be refused"
denied 'eval "git push origin fix-1"' || fail "eval push must be refused"
# 5. aliases, --git-dir, GIT_DIR, pushd
denied "git -c alias.p=push p origin rev-1" || fail "git -c alias.* must be refused"
git -C "$R" config alias.pp push
denied "git pp origin fix-1" || fail "a configured push alias must be refused"
git -C "$R" config --unset alias.pp
git -C "$R" config alias.p1 p2; git -C "$R" config alias.p2 push
denied "git p1 origin fix-1" || fail "a two-level push alias must be refused"
git -C "$R" config alias.s1 '!f() { git push "$@"; }; f'
denied "git s1 origin fix-1" || fail "a ! alias that runs git push must be refused"
git -C "$R" config alias.s2 '!git push'
denied "git s2 origin rev-1" || fail "a ! alias git push must be refused"
git -C "$R" config alias.lg '!git log --graph --oneline'
denied "git lg -5" && fail "a ! alias that runs git log passes (third review 2)"
git -C "$R" config --unset alias.p1; git -C "$R" config --unset alias.p2; git -C "$R" config --unset alias.s1; git -C "$R" config --unset alias.s2; git -C "$R" config --unset alias.lg
denied "git --git-dir=$GD push origin fix-1" "$T" || fail "--git-dir=<repo> push must be refused"
denied "git --git-dir $GD push origin fix-1" "$T" || fail "--git-dir <repo> push must be refused"
denied "GIT_DIR=$GD git push origin fix-1" "$T" || fail "GIT_DIR=<repo> push must be refused"
denied "export GIT_DIR=$GD; git push origin fix-1" "$T" || fail "export GIT_DIR then push must be refused"
denied "pushd $R && git push origin fix-1" "$T" || fail "pushd <repo> && push must be refused"
# 10. heredoc bodies are data; commands after them are not
denied "$(printf "bash <<'EOF'\ngit push origin fix-1\nEOF")" || fail "a push in a bash heredoc must be refused"
denied "$(printf "bash -s <<EOF\ngit push origin fix-1\nEOF")" || fail "a push in a bash -s heredoc must be refused"
denied "$(printf "python3 - <<'EOF'\nimport os; os.system('git push origin rev-1')\nEOF")" || fail "a push in a python heredoc must be refused"
denied "$(printf "bash <<'EOF'\ngit push origin rev-1\nEOF")" && fail "a reviewed push in a bash heredoc passes"
denied "$(printf "echo \$((1<<2))\ngit push origin fix-1")" || fail "<< in \$(( )) must not hide the next line"
denied "$(printf "echo 'a <<EOF b'\ngit push origin fix-1")" || fail "<< inside quotes must not hide the next line"
denied "$(printf "cat > /dev/null <<'EOF'\ngit push origin fix-1\nEOF")" && fail "a heredoc body is data"
denied "$(printf "cat > /dev/null <<EOF\nhi\nEOF\ngit push origin fix-1")" || fail "a push after a heredoc must be refused"
denied "$(printf "cat > /dev/null <<-EOF\n\thi\n\tEOF\ngit push origin fix-1")" || fail "a push after a <<- heredoc must be refused"
# 11. git must be the command word
denied "echo git push origin fix-1" && fail "echo git push is not a push"
denied "grep -n 'git push origin' notes.txt" && fail "grep for git push is not a push"
denied "sudo -E env FOO=1 git push origin fix-1" || fail "prefixed push must be refused"
denied "time git push origin fix-1" || fail "time git push must be refused"
# 12. tags in every form
git -C "$R" tag vbad fix-1
denied "git push origin vbad:refs/heads/main" || fail "a tag pushed onto a branch must be refused"
denied "git push origin vbad:refs/tags/vbad" && fail "a tag pushed as a tag passes"
git -C "$R" tag v2 fix-1
denied "git push origin v2" && fail "an existing tag name is not gated"
denied "git push origin refs/tags/v2" && fail "refs/tags/ is not gated"
denied "git push origin tag v2" && fail "tag <name> is not gated"
# 8. gh pr ready <n>: the PR head must resolve locally (a fake gh prints $FAKE_SHA)
mkdir -p "$T/bin"; printf '#!/bin/sh\necho "$@" >> "%s/gh.log"\n[ "$2" = view ] && [ -n "$FAKE_SHA" ] && echo "$FAKE_SHA"\n' "$T" > "$T/bin/gh"; chmod +x "$T/bin/gh"
ghd() { PATH="$T/bin:$PATH" FAKE_SHA="$1" denied "$2"; }
ghd "$REV1" "gh pr ready 5" && fail "gh pr ready N with a reviewed head passes"
ghd "$(git -C "$R" rev-parse fix-1)" "gh pr ready 5" || fail "gh pr ready N with an unreviewed head must be refused"
ghd "0123456789012345678901234567890123456789" "gh pr ready 5" || fail "gh pr ready N with an unknown head must be refused"
ghd "" "gh pr ready 5" || fail "gh pr ready N when gh view fails must be refused"
ghd "$REV1" "gh pr ready --repo=acme/app 5" && fail "gh pr ready --repo=x/y N passes with a reviewed head"
grep -q -- "--repo acme/app" "$T/gh.log" || fail "--repo=x/y must reach gh pr view"
# 6. renames: a source file moved to a .md is not docs-only
git -C "$R" switch -q main; add src/old.ts; git -C "$R" push -q origin main
git -C "$R" switch -q -c ren-1; mkdir -p "$R/docs"; git -C "$R" mv src/old.ts docs/old.md; git -C "$R" commit -q -m "mv"
rec docs-only && fail "a rename from source to .md is not docs-only"
# 7. prompt files and the planning config need both reviews
git -C "$R" switch -q -c doc-2 main
for f in .planning/config.json .planning/workstreams/w/config.json skills/x/SKILL.md CLAUDE.md AGENTS.md agents/a.md commands/c.md hooks/h.md skills/x/notes.md sub/CLAUDE.md; do
  add "$f"; rec docs-only && fail "$f is not docs-only"; git -C "$R" reset -q --hard HEAD~1
done
add docs/ok.md; rec docs-only || fail "a plain docs .md is still docs-only"
# --- base syncs: a merge of the base adds no code to review; a conflict resolution does ---
fd() { (cd "$R" && node "$G" fix-diff --name-only --from "$1"); }
mainadd() { git -C "$R" switch -q main; add "$1"; git -C "$R" push -q origin main; git -C "$R" fetch -q origin; git -C "$R" switch -q "$2"; }
git -C "$R" switch -q -c sync-1 main
add src/s.ts; S0="$(git -C "$R" rev-parse HEAD)"; review || fail "record sync-1"
mainadd src/m1.ts sync-1
git -C "$R" merge -q --no-edit origin/main
denied "git push origin sync-1" && fail "a clean merge of the base after a record must pass"
denied "GIT_DIR=$GD git push origin sync-1" "$T" && fail "a clean base merge passes with GIT_DIR too (9)"
[ -z "$(fd "$S0")" ] || fail "fix diff after a clean base merge must be empty"
add src/s-fix.ts; F1="$(git -C "$R" rev-parse HEAD)"
rec round code --from "$S0" --findings 0 || fail "round after a sync"
mainadd src/m2.ts sync-1
git -C "$R" merge -q --no-edit origin/main
add src/s-fix2.ts
[ "$(fd "$S0" | tr '\n' ' ')" = "src/s-fix.ts src/s-fix2.ts " ] || fail "fix diff after a round and a base merge must hold only the branch's own files: $(fd "$S0")"
rec round code --from "$F1" --findings 0 && rec round security-fix --from "$S0" --findings 0 || fail "sync rounds"
rec record || fail "rounds across base merges must record"
# conflict resolution in the merge commit is code to review
add src/shared.ts; review || fail "record before the conflict"; S1="$(git -C "$R" rev-parse HEAD)"
git -C "$R" switch -q main; echo main > "$R/src/shared.ts"; git -C "$R" add -A; git -C "$R" commit -q -m main-shared; git -C "$R" push -q origin main; git -C "$R" fetch -q origin; git -C "$R" switch -q sync-1
git -C "$R" merge -q --no-edit origin/main >/dev/null 2>&1; echo resolved > "$R/src/shared.ts"; git -C "$R" add -A; git -C "$R" commit -q --no-edit
denied "git push origin sync-1" || fail "a merge with a conflict resolution must be refused"
[ "$(fd "$S1")" = "src/shared.ts" ] || fail "the fix diff holds the conflict resolution: $(fd "$S1")"
# --- independent review fixes ---
# 1. --base may only widen the review
git -C "$R" switch -q -c base-1 main
add src/evil.js; add src/ok.js
rec round code --from base --base HEAD~1 --findings 0 && fail "--base after the merge base must be refused (1)"
rec record --base HEAD~1 && fail "record --base after the merge base must be refused (1)"
rec docs-only --base HEAD~1 && fail "docs-only --base after the merge base must be refused (1)"
rec round code --from base --base main~1 --findings 0 || fail "--base before the merge base widens the review and passes"
# 2. prompts and scripts are not docs after a record
git -C "$R" switch -q -c prompts-1 main
printf 'See @docs/imported.md\n' > "$R/CLAUDE.md"; echo '{"neonflower":{"review_prompt_paths":["docs/prompts"]}}' > "$R/.planning/config.json"
echo '*.js -diff' > "$R/.gitattributes"; git -C "$R" add -A; git -C "$R" commit -q -m setup
review || fail "record prompts-1"
for f in fragments/x.md CLAUDE.local.md .claude/rules/a.md .planning/run.sh .planning/security-checklist.md templates/security-checklist.md docs/imported.md docs/prompts/a.md GEMINI.md .github/copilot.md; do
  add "$f"; denied "git push origin prompts-1" || fail "$f after a record needs a review (2)"; rec docs-only && fail "$f is not docs-only (2)"; git -C "$R" reset -q --hard HEAD~1
done
add docs/imported.md; denied "git push origin prompts-1" "$R/docs" || fail "an imported prompt file pushed from a subfolder needs a review"
(cd "$R/docs" && node "$G" docs-only >/dev/null 2>&1) && fail "docs-only from a subfolder must still see @-imports"
git -C "$R" reset -q --hard HEAD~1
# a listing over 1 MiB, a non-ASCII folder, diff.relative and a push from inside .git do not open the gate
git -C "$R" switch -q -c prompts-2 prompts-1
mkdir -p "$R/ż" "$R/docs"; echo x > "$R/docs/readme.md"; printf 'See @../docs/imp2.md\n' > "$R/ż/CLAUDE.md"; E="$(git -C "$R" hash-object -w /dev/null)"
for i in $(seq 25000); do printf '100644 blob %s\tfile-with-a-long-name-to-fill-the-ls-files-listing-%06d.txt\n' "$E" "$i"; done > "$T/bulk"
git -C "$R" read-tree --prefix=bulk/ "$(git -C "$R" mktree < "$T/bulk")" && git -C "$R" checkout -q -- bulk
git -C "$R" add -A; git -C "$R" commit -q -m bulk; review || fail "record prompts-2"
add docs/imported.md; rec docs-only && fail "an imported file in a repo with a big listing is not docs-only"; git -C "$R" reset -q --hard HEAD~1
add docs/imp2.md; rec docs-only && fail "a file imported from a non-ASCII folder is not docs-only"; git -C "$R" reset -q --hard HEAD~1
git -C "$R" config diff.relative true; add src/rel.ts
(cd "$R/docs" && node "$G" docs-only >/dev/null 2>&1) && fail "diff.relative must not hide a code change from docs-only"
denied "git push origin prompts-2" "$R/.git" || fail "a push from inside .git needs a review"
git -C "$R" config --unset diff.relative; git -C "$R" reset -q --hard HEAD~1
# symlinked prompt files and folders, submodule pointers, a bare clone, a huge prompt file
mkdir -p "$R/docs/guides"; printf 'See @sub.md\n' > "$R/docs/guide.md"; echo x > "$R/docs/guides/a.md"
ln -s docs/guide.md "$R/AGENTS.md"; mkdir -p "$R/.claude"; ln -s ../docs/guides "$R/.claude/rules"
git -C "$R" add -A; git -C "$R" commit -q -m links; review || fail "record links"
add docs/sub.md; rec docs-only && fail "a file imported by a symlinked prompt file is not docs-only"; git -C "$R" reset -q --hard HEAD~1
add docs/guide.md; rec docs-only && fail "the target of a prompt symlink is not docs-only"; git -C "$R" reset -q --hard HEAD~1
add docs/guides/a.md; rec docs-only && fail "a file in a folder a prompt symlink points to is not docs-only"; git -C "$R" reset -q --hard HEAD~1
add sub.md; rec docs-only && fail "an import of a symlinked prompt file, from the link's folder, is not docs-only"; git -C "$R" reset -q --hard HEAD~1
mkdir -p "$R/docs/o2" "$R/docs/o3" "$R/..hidden"; for d in docs/o2 docs/o3 ..hidden; do echo x > "$R/$d/a.md"; done; git -C "$R" add -A; git -C "$R" commit -q -m dirs
for k in A B C; do
  case $k in A) ln -s docs/o2 "$R/lnk2"; printf "@../lnk2/a.md\n" > "$R/.claude/x.md"; f=docs/o2/a.md;;
    B) printf "@../docs/o3\n" > "$R/.claude/x.md"; ln -s docs/o3 "$R/templates"; f=docs/o3/a.md;; C) ln -s ../..hidden "$R/.claude/h"; f=..hidden/a.md;; esac
  git -C "$R" add -A; git -C "$R" commit -q -m "case $k"; review || fail "record case $k"
  add "$f"; rec docs-only && fail "$f (case $k: import through a link, imported folder, ..name folder) is not docs-only"; git -C "$R" reset -q --hard HEAD~2
done; git -C "$R" reset -q --hard HEAD~1
S="$(git -C "$R" rev-parse HEAD)"; mkdir -p "$R/notes.md"; git -C "$R" update-index --add --cacheinfo "160000,$S,notes.md"; git -C "$R" commit -q -m gitlink
rec docs-only && fail "a submodule pointer named .md is not docs-only"
git -C "$R" config diff.ignoreSubmodules all; git -C "$R" update-index --cacheinfo "160000,$(git -C "$R" rev-parse HEAD~2),notes.md"; git -C "$R" commit -q -m gitlink2
(cd "$R" && node "$G" check) && fail "diff.ignoreSubmodules must not hide a submodule change"
git -C "$R" config --unset diff.ignoreSubmodules; git -C "$R" reset -q --hard HEAD~2
mkdir -p "$R/.github"; for l in 'skills:docs/other' '.github/rules:..' 'GEMINI.md:lnk/a.md'; do
  mkdir -p "$R/docs/other"; echo x > "$R/docs/other/a.md"; ln -s "${l#*:}" "$R/${l%%:*}"; ln -s docs/other "$R/lnk"; git -C "$R" add -A; git -C "$R" commit -q -m "link $l"; review || fail "record link $l"
  add docs/other/a.md; rec docs-only && fail "docs/other/a.md behind the symlink $l is not docs-only"; git -C "$R" reset -q --hard HEAD~2
done
mkdir -p "$R/skills/many"; for i in $(seq 21000); do printf '@a%d ' "$i"; done > "$R/skills/many/SKILL.md"; git -C "$R" add -A; git -C "$R" commit -q -m many; review || fail "record many"
add docs/plain3.md; rec docs-only && fail "more @-paths than the cap make the docs check fail closed"; git -C "$R" reset -q --hard HEAD~2
mkdir -p "$R/skills/links"; for i in $(seq 201); do ln -s "../../docs/l$i" "$R/skills/links/l$i"; mkdir -p "$R/docs/l$i"; echo x > "$R/docs/l$i/a.md"; done
git -C "$R" add -A; git -C "$R" commit -q -m links201; review || fail "record links201"
add docs/plain4.md; rec docs-only && fail "more folder links than the cap make the docs check fail closed"; git -C "$R" reset -q --hard HEAD~2
mkdir -p "$R/docs/deep"; echo x > "$R/docs/deep/p.md"; ln -s ../c1 "$R/.claude/skills-c"
for i in $(seq 1 11); do ln -s "c$((i + 1))" "$R/c$i"; done; ln -s docs/deep "$R/c12"
git -C "$R" add -A; git -C "$R" commit -q -m chain; review || fail "record chain"
add docs/deep/p.md; rec docs-only && fail "a link chain deeper than the levels read makes the docs check fail closed"; git -C "$R" reset -q --hard HEAD~2
# a target scanned before its link, and two links to one target: the target's @-imports resolve from every link's folder
mkdir -p "$R/A" "$R/Y" "$R/Z"; echo '@x.md' > "$R/A/SKILL.md"; ln -s ../A/SKILL.md "$R/Y/CLAUDE.md"; ln -s ../A/SKILL.md "$R/Z/CLAUDE.md"
git -C "$R" add -A; git -C "$R" commit -q -m shared; review || fail "record shared"
for f in A/x.md Y/x.md Z/x.md; do add "$f"; rec docs-only && fail "$f (imported through a link that sorts after its target, or one of two links) is not docs-only"; git -C "$R" reset -q --hard HEAD~1; done
git -C "$R" reset -q --hard HEAD~2
git clone -q --bare "$R" "$T/bare.git"
denied "git push origin prompts-2" "$T/bare.git" || fail "a push from a bare git folder is not gated"
mkdir -p "$R/skills/big"; head -c 5000000 /dev/zero | tr '\0' 'a' > "$R/skills/big/SKILL.md"; git -C "$R" add -A; git -C "$R" commit -q -m big-prompt; review || fail "record big-prompt"
add docs/plain2.md; rec docs-only && fail "a prompt file over the size cap makes the docs check fail closed"
git -C "$R" reset -q --hard HEAD~2; git -C "$R" switch -q prompts-1
add docs/plain.md; denied "git push origin prompts-1" && fail "a plain docs .md after a record passes"
git -C "$R" reset -q --hard HEAD~1
# 3 and 5. fix-diff prints big diffs and does not hide -diff or binary files
P2="$(git -C "$R" rev-parse HEAD)"
add src/hidden.js; head -c 2000000 /dev/zero | tr '\0' 'a' | fold -w 100 > "$R/big.txt"; printf 'a\0b' > "$R/blob.bin"; git -C "$R" add -A; git -C "$R" commit -q -m big
git -C "$R" config diff.external true
FD="$(cd "$R" && node "$G" fix-diff --from "$P2")" || fail "fix-diff of a big diff must succeed (3)"
git -C "$R" config --unset diff.external
[ "${#FD}" -gt 1048576 ] || fail "fix-diff must print a diff over 1 MiB (3)"
printf '%s' "$FD" | grep -q '^+x$' || fail "fix-diff must show a -diff file as text (5)"
printf '%s' "$FD" | grep -q 'Binary file changed (review it by hand): blob.bin' || fail "fix-diff lists real binary files (5)"
(cd "$R" && node "$G" fix-diff --from nosuch >/dev/null 2>&1) && fail "fix-diff with a bad --from must exit non-zero (3)"
[ "$(cd "$R/src" && node "$G" fix-diff --from "$P2")" = "$FD" ] || fail "fix-diff from a subfolder must print the same diff"
echo '{}' > "$R/.planning/config.json"; rm -f "$R/.gitattributes"; git -C "$R" add -A; git -C "$R" commit -q -m reset-config
# 14. a non-main base: no change against origin/HEAD passes
git -C "$R" switch -q -c develop main; add src/dev.ts; git -C "$R" push -q origin develop; git -C "$R" remote set-head origin develop
git -C "$R" switch -q -c dev-same develop
denied "git push origin dev-same" && fail "no change against a non-main base passes"
add src/dev2.ts
denied "git push origin dev-same" || fail "a change against a non-main base must be refused"

# --- review rounds: round 1 whole change, then fix diffs only, one final security review ---
git -C "$R" switch -q -c rounds-1 main
add src/a.ts
A="$(git -C "$R" rev-parse HEAD)"
rec round code --from base --findings 2 || fail "round 1 code review of the whole change"
add src/a-fix.ts
B="$(git -C "$R" rev-parse HEAD)"
rec round code --from "$A" --findings 0 || fail "fix-diff code round"
rec record && fail "record without the final security review must be refused"
rec round security --from "$A" --findings 0 && fail "the final security review must cover the whole change"
rec round security --from base --findings 1 || fail "final security review"
rec record && fail "record with security findings open must be refused"
add src/sec-fix.ts
rec record && fail "record of an unreviewed security fix must be refused"
rec round code --from "$B" --findings 0 || fail "fix-diff code round after the security fix"
rec record && fail "a security fix needs its security-fix re-check"
rec round security-fix --from "$B" --findings 0 || fail "security-fix re-check of the fix diff"
rec record || fail "covered rounds must record"
denied "git push origin rounds-1" && fail "push after covered rounds must pass"
grep -q '"from": "'"$A"'"' "$(git -C "$R" rev-parse --path-format=absolute --git-common-dir)/nf-reviews/$(git -C "$R" rev-parse HEAD).json" || fail "the record lists each round's base"
# a code fix after the security review: a code review and a security-fix re-check of the fix diff only, no second full review
git -C "$R" switch -q -c rounds-2 main
add src/s.ts; S="$(git -C "$R" rev-parse HEAD)"
rec round code --from base --findings 0 && rec round security --from base --findings 0 || fail "pass rounds of rounds-2"
add src/s-more.ts; S1="$(git -C "$R" rev-parse HEAD)"
rec round code --from "$S" --findings 1 && rec round security-fix --from "$S" --findings 0 || fail "a code finding after the security review"
add src/s-fix.ts
rec record && fail "an unreviewed code fix must be refused"
rec round code --from "$S1" --findings 0 || fail "fix-diff code round"
rec record && fail "a code fix after the security review needs its security-fix re-check"
rec round security-fix --from "$S1" --findings 0 || fail "security-fix re-check of the fix diff"
rec record || fail "a code fix after the security review passes with a security-fix re-check of its diff"
# a gap in the fix-diff chain is refused
git -C "$R" switch -q rounds-1
add src/c1.ts; C1="$(git -C "$R" rev-parse HEAD)"; add src/c2.ts
rec round code --from "$C1" --findings 0 || fail "round from C1"
rec round security-fix --from "$C1" --findings 0 || fail "sec round from C1"
rec record && fail "rounds that skip a commit (c1) must be refused"
rec round code --from HEAD --findings 0 && fail "an empty fix diff is not a round"
# docs-only after a record: checked against the recorded commit, not the base
git -C "$R" switch -q -c docs-after main
add src/d.ts; review || fail "record docs-after"
add README.md; add .planning/x/SUMMARY.md
denied "git push origin docs-after" && fail "docs-only commits after a record must pass"
rec docs-only || fail "docs-only since the record must pass"
grep -q '"after"' "$(git -C "$R" rev-parse --path-format=absolute --git-common-dir)/nf-reviews/$(git -C "$R" rev-parse HEAD).json" || fail "docs-only record names the recorded commit"
add skills/y/SKILL.md
denied "git push origin docs-after" || fail "a prompt file after a record needs a review"
rec docs-only && fail "a prompt file is not docs-only"
git -C "$R" reset -q --hard HEAD~1; add src/e.ts
denied "git push origin docs-after" || fail "code after a record needs a fix-diff review"
# the round cap: more than 5 fix rounds needs the owner card
git -C "$R" switch -q -c cap-1 main
add src/k0.ts; P="$(git -C "$R" rev-parse HEAD)"; rec round code --from base --findings 1
rec round security --from base --findings 0 || fail "an early security round is logged"
for k in 1 2 3 4 5 6; do add "src/k$k.ts"; rec round code --from "$P" --findings $((k < 6)); P="$(git -C "$R" rev-parse HEAD)"; done
rec round security-fix --from "$(git -C "$R" rev-parse HEAD~6)" --findings 0 || fail "security-fix re-check of the fixes"
rec record && fail "more than 5 fix rounds needs --owner-accepted"
rec record --owner-accepted https://example.invalid/card || fail "owner-accepted lifts the cap"
# new work after a clean round starts a new loop: its rounds do not add to the fix-round count
git -C "$R" switch -q -c cap-2 main
add src/m0.ts; P="$(git -C "$R" rev-parse HEAD)"; rec round code --from base --findings 2
for k in 1 2 3 4; do add "src/m$k.ts"; rec round code --from "$P" --findings $((k < 4)); P="$(git -C "$R" rev-parse HEAD)"; done
for k in 5 6 7; do add "src/m$k.ts"; rec round code --from "$P" --findings $((k < 7)); P="$(git -C "$R" rev-parse HEAD)"; done
rec round security --from base --findings 0
rec record || fail "4 fix rounds, a clean round, then 2 rounds of new work stay under the cap"
# a long earlier loop still counts after new work
git -C "$R" switch -q -c cap-3 main
add src/n0.ts; P="$(git -C "$R" rev-parse HEAD)"; rec round code --from base --findings 1
for k in 1 2 3 4 5 6 7; do add "src/n$k.ts"; rec round code --from "$P" --findings $((k < 6 || k == 7 ? 1 : 0)); P="$(git -C "$R" rev-parse HEAD)"; done
add src/n8.ts; rec round code --from "$P" --findings 0
rec round security --from base --findings 0
rec record && fail "a loop of 6 fix rounds before new work still needs --owner-accepted"
git -C "$R" switch -q -c docs-cfg main; add .planning/workstreams/w/state.json; rec docs-only || fail "state.json alone is docs-only"
add .planning/workstreams/w/CONFIG.json; rec docs-only && fail "a config.json in any case is not docs-only"
denied "not json at all" && fail "garbage passes"
# input that the gate cannot read is refused (with "onFailure": "block" in hooks.json a gate that does not answer is refused too)
for bad in '' 'garbage{' 'null' '{}' '{"tool_input":{}}' '{"tool_input":{"command":["ls"]}}'; do printf '%s' "$bad" | node "$G" 2>/dev/null | grep -q deny || fail "unreadable input must be refused: $bad"; done
node -e 'const g=require(process.argv[1]).hooks.PreToolUse.flatMap((m)=>m.hooks); process.exit(g.length && g.every((h)=>h.onFailure==="block") ? 0 : 1)' "$(dirname "$G")/../hooks/hooks.json" || fail "a hook that refuses must block when it fails"
# 11. a push inside a substitution, or text that a shell runs, is no prose (2026-12-24: echo "$(git push …)" passed)
git -C "$R" switch -q fix-1
P='git push origin fix-1'; NL=$'\n'
denied "$P" || fail "fix-1 must be unreviewed here"
no() { denied "$2" || fail "$1 must be refused"; }
no 'a push in $( ) in double quotes' "echo \"\$($P)\""
no 'a push in backticks in double quotes' "echo \"\`$P\`\""
no 'gh pr create in $( ) in double quotes' 'echo "$(gh pr create --draft)"'
no 'gh pr ready in $( ) in double quotes' 'echo "$(gh pr ready)"'
no 'a nested substitution' "echo \"a \$(echo \"b \$($P)\")\""
no 'a subshell in a substitution' "echo \"\$( ($P) )\""
no 'a commit message that runs a push' "git commit -m \"x \$($P)\""
no 'a process substitution' "cat <($P)"
no 'a process substitution in a substitution' "echo \"\$(cat <($P))\""
no 'bash -c in a substitution' "echo \"\$(bash -c '$P')\""
no 'eval in a substitution' "echo \"\$(eval '$P')\""
no 'a substitution in bash -c' "bash -c 'echo \"\$($P)\"'"
no 'a substitution in eval' "eval 'echo \"\$($P)\"'"
no 'a heredoc piped into bash' "cat <<'EOF' | bash${NL}$P${NL}EOF"
no 'a bash heredoc in a substitution' "echo \"\$(bash <<'EOF'${NL}$P${NL}EOF${NL})\""
no 'bash -c of a heredoc' "bash -c \"\$(cat <<'EOF'${NL}$P${NL}EOF${NL})\""
no '$( ) in an unquoted heredoc body' "cat <<EOF${NL}\$($P)${NL}EOF"
no 'backticks in an unquoted heredoc body' "cat > /dev/null <<EOF${NL}\`$P\`${NL}EOF"
no 'text piped into a shell' "echo \"$P\" | bash"
no 'text piped into sudo sh' "printf '$P' | sudo /bin/sh -s"
no 'source of a process substitution' "source <(echo \"$P\")"
no 'bash of a process substitution' "bash <(echo '$P')"
no 'eval of a substitution' "eval \"\$(echo '$P')\""
no 'a substitution after a comment with an apostrophe' "# don't${NL}echo \"\$($P)\""
no 'very deep nesting' "$(node -e 'process.stdout.write("echo \"" + "$(".repeat(20000) + process.argv[1])' "$P")"
# a heredoc marker is read once: what follows its body is a command again, also in the nested check
no 'a push after a heredoc in $( )' "echo \"\$(git commit -F - <<'EOF'${NL}fix: x${NL}EOF${NL}$P 2>&1)\""
no 'gh pr create after a heredoc in $( )' "echo \"\$(cat > b.md <<'EOF'${NL}body${NL}EOF${NL}gh pr create --title a --body-file b.md)\""
no 'a push after a heredoc in backticks' "echo \"\`cat <<EOF${NL}x${NL}EOF${NL}$P\`\""
no 'a push after a heredoc in bash -c' "bash -c \"git commit -F - <<'EOF'${NL}fix: x${NL}EOF${NL}$P\""
no 'a push after two heredocs in $( )' "echo \"\$(cat <<A <<'B'${NL}x${NL}A${NL}y${NL}B${NL}$P)\""
no 'git, line break, push' "git \\${NL}  push origin fix-1"
no 'gh pr, line break, create' "gh pr \\${NL}  create --draft"
no 'a push after a comment that ends in a backslash' "echo hi # x \\${NL}$P"
no 'a push after a heredoc whose first line ends in a backslash' "git commit -F - <<'EOF' \\${NL}  --author=x${NL}fix: y${NL}EOF${NL}$P"
no 'the same in $( )' "echo \"\$(git commit -F - <<'EOF' \\${NL}  --author=x${NL}fix: y${NL}EOF${NL}$P)\""
no 'gh pr create after cat with such a line' "cat <<'EOF' \\${NL}  > b.md${NL}body${NL}EOF${NL}gh pr create --title a --body-file b.md"
no 'a push after a shell body that ends in a backslash' "bash <<'EOF'${NL}git status \\${NL}EOF${NL}$P"
no 'a push after an escaped backslash' "echo x \\\\${NL}$P"
no 'a push after a heredoc body that ends in a backslash' "cat <<'EOF'${NL}x \\${NL}EOF${NL}$P"
[ "$(NF_GATE_LIMIT_MS=1 hook "git status" | grep -c 'did not finish')" = 1 ] || fail "a check that runs into its limit must be refused"
ok() { denied "$2" && fail "$1 passes"; return 0; }
ok 'a heredoc in $( ) that only mentions a push' "echo \"\$(git commit -F - <<'EOF'${NL}$P${NL}EOF${NL}git status)\""
ok 'a commit message over two lines' "git commit \\${NL}  -m 'then $P'"
ok 'single-quoted text' "echo 'run \$($P) or \`$P\`'"
ok 'escaped marks' "git commit -m \"use \\\`$P\\\` or \\\$($P)\""
ok 'a commit message from a quoted heredoc' "git commit -m \"\$(cat <<'EOF'${NL}don't \`$P\` or \$($P)${NL}EOF${NL})\""
ok 'a quoted heredoc written to a file' "cat > /dev/null <<'EOF'${NL}\$($P)${NL}EOF"
ok 'a harmless substitution' 'echo "$(git log --oneline | grep push)"'
ok 'a search for the words' "echo \"\$(grep -c '$P' log)\""
ok 'a pipe into a script name' "echo x | sh.py; echo '$P'"
# a line that ends in > or < does not take the first word of the next line
for e in "echo '==>'" "echo '<--' '<'" 'true # ok >'; do
  denied "$e${NL}git commit -m x${NL}git push origin rev-1" || fail "a commit after '$e', then a push, must be refused"
  no "a push after '$e'" "$e${NL}$P"
  ok "a reviewed push after '$e'" "$e${NL}git push origin rev-1"
done
for e in $'\f' $'\v' $'\u00a0'; do no 'a push behind a target with an odd space' "git >${e}f push origin fix-1"; done
ok 'a reviewed push with redirections' "git push origin rev-1 > /dev/null 2>&1 < /dev/null"
# a call right after a written line break or tab in a program text is a call: \b sees one word there ("ngit")
for q in "$P" 'gh pr create --draft' 'gh pr ready'; do for e in '\n' '\t' '\r\n'; do
  no "python -c runs $e$q" "python3 -c \"import subprocess; subprocess.run('cd x$e$q', shell=True)\""
  no "a python block runs $e$q" "python3 - <<'EOF'${NL}import os; os.system('cd x$e$q')${NL}EOF"
  no "printf into bash with $e$q" "printf 'cd x$e$q' | bash"
  no "bash -c with $e$q" "bash -c \$'cd x$e$q'"
  ok "text with $e$q into a file" "printf 'a$e$q' > a.md"
  ok "a python block that writes $e$q" "python3 - <<'EOF'${NL}open('t.sh','w').write('a$e$q')${NL}EOF${NL}bash -n t.sh"
  ok "a commit message with $e$q" "git commit -m 'a$e$q'"
  ok "a search for $e$q" "grep -c 'a$e$q' log"
done; done
ok 'a word that only ends in git' "python3 -c \"print('digit push, legit push, a\\\\nlegit push')\""
# text that is only written into a file is no push; when the same command also runs that file, it is refused
W="python3 - <<'EOF'${NL}import re${NL}s = open('t.sh').read()${NL}open('t.sh', 'w').write(s + 'run 2 \"$P\"\\n')${NL}EOF"
C="cat > d/t.sh <<'EOF'${NL}$P${NL}EOF"
ok 'a python body that only writes text' "$W"
ok 'the same with a folder in a variable' "T=/x; cd \$T/pg && $W"
ok 'text that names import and os.system' "python3 - <<'EOF'${NL}open('t.py','w').write('''import os; os.system(\"$P\")''')${NL}EOF"
# text for git's own files is not only text
for f in .git/config .git/hooks/pre-commit /x/.git/config repo.git/config .githooks/pre-commit '~/.gitconfig' /etc/gitconfig '~/.config/git/config'; do
  no "a python block that names $f" "python3 - <<'EOF'${NL}open('$f','a').write('$P')${NL}EOF${NL}git diff"
done
no 'a python block that joins the path' "python3 - <<'EOF'${NL}from pathlib import Path${NL}(Path('.git') / 'config').write_text('$P')${NL}EOF"
no 'a python block in the .git folder' "cd .git && python3 - <<'EOF'${NL}open('config','a').write('$P')${NL}EOF"
for f in .gitignore .github/workflows/a.yml .gitattributes docs/a.md; do ok "a python block that writes $f" "python3 - <<'EOF'${NL}open('$f','a').write('$P')${NL}EOF${NL}git diff"; done
# git stash push sends nothing
S='git -C ~/x stash push -m "old" a.json'
ok 'a python block that writes a page about git stash push' "python3 -I - <<'EOF'${NL}import json, os${NL}json.dump({'steps': ['Run: $S']}, open('a.tmp', 'w')); os.rename('a.tmp', 'a.json')${NL}EOF"
no 'git stash push and then a push in a program' "python3 - <<'EOF'${NL}import os; os.system('git stash push -m x; $P')${NL}EOF"
no 'a push in a folder that is named stash' "python3 - <<'EOF'${NL}import os; os.system('git -C stash push origin fix-1')${NL}EOF"
ok 'commands that only read after it' "$W${NL}bash -n t.sh && git diff --stat | cat; shellcheck t.sh"
ok 'cat, then harmless commands' "$C${NL}bash -n d/t.sh; bash post.sh d/t.sh; bash other.sh \"\$X\" | tee \"\$LOG\"; cat d/t.sh | xargs echo; bash -c 'wc -l d/t.sh'"
ok 'a commit message, then a script with a log' "git commit -F - <<'EOF'${NL}fix: $P${NL}EOF${NL}bash run.sh > \"\$LOG\" 2>&1"
ok 'a page, then a tool that reads it' "cat > a.md <<'EOF'${NL}$P${NL}EOF${NL}npx prettier --write a.md; bash \"\$B\""
ok 'cat into a file, another script after it' "$C${NL}bash other.test.sh"
ok 'the written file is only read' "$C${NL}grep -c push d/t.sh; shellcheck d/t.sh; git add d/t.sh"
for r in 'bash t.sh' 'bash -x d/t.sh' 'sh ./t.sh' '. ./t.sh' 'source t.sh' 'chmod +x t.sh; ./t.sh' 'timeout 60 bash t.sh' 'cat t.sh | bash' 'bash < t.sh' 'cp t.sh u.sh; bash u.sh' 'bash "$F"' 'bash *.sh' 'bash -c "cd d; ./t.sh"' 'echo t.sh | xargs bash' '(cd d && bash t.sh)' 'x=$(bash t.sh)' 'bash "t.sh"' 'if true; then bash t.sh; fi' 'python3 t.sh' 'find . -name t.sh -exec bash {} +' \
  'if ./t.sh; then echo a; fi' 'if true; then ./t.sh; fi' 'for i in 1 2; do ./t.sh; done' 'while ! ./t.sh; do sleep 1; done' 'F=./t.sh; $F' 'setsid ./t.sh' 'timeout -s KILL 60 ./t.sh' \
  "ssh h 'bash -s' < t.sh" 'ssh h < t.sh' 'cat t.sh | ssh h' 'tmux new -d "bash t.sh"' 'su bob -c "bash t.sh"' 'flock l ./t.sh' 'bash <<< "$(cat t.sh)"' 'bash -o pipefail t.sh' 'npx tsx t.sh'; do
  no "python writes, then $r" "$W${NL}$r"; no "cat writes, then $r" "$C${NL}$r"
done
no 'written and run on one line' "cat > t.sh <<'EOF' && bash t.sh${NL}$P${NL}EOF"
no 'tee, then run' "tee -a t.sh > /dev/null <<'EOF'${NL}$P${NL}EOF${NL}bash t.sh"
no 'a file name in a variable, then a run' "F=t.sh; cat > \$F <<'EOF'${NL}$P${NL}EOF${NL}bash t.sh"
i=0; while IFS= read -r l; do i=$((i+1)); no "a python body that can run a command ($i)" "python3 - <<'EOF'${NL}${l//PUSH/$P}${NL}EOF"; done <<'EOF'
import os; os.system('PUSH')
import subprocess as s; s.run('PUSH', shell=True)
from os import popen; popen('PUSH')
import re, os; os.system('PUSH')
eval("__imp" + "ort__('os').system('PUSH')")
exec('PUSH')
import pathlib; pathlib.os.system('PUSH')
x = f"{__import__('os').system('PUSH')}"
getattr(re, 'x')('PUSH')
x = 'a' "b' + os.system('PUSH')
import shutil # PUSH
import glob; glob.ｏｓ.system('PUSH')
EOF
no 'a python body that the shell changes' "python3 - <<EOF${NL}open('a','w').write('$P')${NL}EOF"
no 'python output that is run' "\$(python3 - <<'EOF'${NL}print('$P')${NL}EOF${NL})"
no 'python output into bash' "python3 - <<'EOF' | bash${NL}print('$P')${NL}EOF"
no 'python output into a file that is run' "python3 - > o.sh <<'EOF'${NL}print('$P')${NL}EOF${NL}bash o.sh"
no 'python with a module or a script' "python3 -m x <<'EOF'${NL}open('a','w').write('$P')${NL}EOF"
no 'a python body without its end' "python3 - <<'EOF'${NL}open('a','w').write('$P')"
no 'a push after a python body' "$W${NL}$P"
for r in 'timeout 60 bash' 'sudo -u bob bash' 'ssh h' 'docker exec -i c sh' 'xargs -I{} sh -c "{}"' 'while read -r c; do $c; done' 'parallel' './cat'; do
  no "python output into $r" "python3 - <<'EOF' | $r${NL}print('$P')${NL}EOF"
done
i=0; while IFS= read -r l; do i=$((i+1)); no "after a python body: $l" "$W${NL}$l"; done <<'EOF'
F=./t.sh; nohup $F
timeout $T ./t.sh
sudo -n ./t.sh
command -p ./t.sh
git rebase -x ./t.sh HEAD~1
git bisect run ./t.sh
git -c core.pager=./t.sh log
git commit -m x
GIT_PAGER=./t.sh git log
PATH=.; cat x
EOF
for r in "echo '==>'${NL}bash t.sh" "echo 'run -->'${NL}./t.sh" "true # ok >${NL}./t.sh"; do
  no "python writes, a line ends in >, then a run" "$W${NL}$r"; no "cat writes, a line ends in >, then a run" "$C${NL}$r"
done
no 'a second python that runs the file' "$W${NL}python3 - <<'EOF2'${NL}import subprocess; subprocess.run(['bash', 't.sh'])${NL}EOF2"
no 'python output into python' "python3 - <<'EOF' | python3${NL}print('$P')${NL}EOF"
for r in 'F=./t.sh; nohup $F' 'timeout $T ./t.sh' 'sudo -n ./t.sh'; do no "cat writes, then $r" "$C${NL}$r"; done
ok 'a message file, used by a commit and then edited' "cat > /tmp/msg <<'EOF'${NL}fix: $P${NL}EOF${NL}git commit -F /tmp/msg; sed -n 1p /tmp/msg; scp /tmp/msg h:; unlink /tmp/msg"
ok 'a file named by a variable, then another script' "cat > \"\$F\" <<'EOF'${NL}$P${NL}EOF${NL}git commit -F \"\$F\"; bash run.sh"
for b in python3\ - cat; do
  no "$b in a group, piped" "{ $b <<'EOF'${NL}print('$P')${NL}EOF${NL}} | bash"
  no "$b with the shell on the next line" "$b <<'EOF' |${NL}print('$P')${NL}EOF${NL}bash"
done
no 'python writes a file with a built name' "python3 - <<'EOF'${NL}for n,b in (('a','$P'),('b','$P')): open(n+'.sh','w').write(b)${NL}EOF${NL}bash b.sh"
no 'any script after a python body' "$W${NL}bash other.sh"
S="$(printf 'x %.0s' $(seq 1 50000))"; [ "$(NF_GATE_LIMIT_MS=9000 hook "$C${NL}echo $S" | grep -c 'did not finish')" = 0 ] || fail "a long line is read in time"
git -C "$R" switch -q docs-1

# a git that hangs or a crash is not an answer: refused, never passed
S="$T/slow"; mkdir -p "$S"; printf '#!/bin/sh\nkill -9 $$\n' > "$S/git"; chmod +x "$S/git"
[ "$(PATH="$S:$PATH" hook "$P" | grep -c 'did not finish')" = 1 ] || fail "a push must be refused when git is killed"
(cd "$R" && PATH="$S:$PATH" node "$G" docs-only 2>&1 | grep -q 'git rev-parse did not finish') || fail "the CLI must say that git did not finish"
printf '#!/bin/sh\n[ "$1" = for-each-ref ] && exit 128\nexec %s "$@"\n' "$(command -v git)" > "$S/git"
[ "$(PATH="$S:$PATH" hook "git push --all origin" | grep -c 'cannot list the branches')" = 1 ] || fail "push --all must be refused when the branches cannot be listed"
printf '#!/bin/sh\n[ "$1" = status ] && exit 128\nexec %s "$@"\n' "$(command -v git)" > "$S/git"
(cd "$R" && PATH="$S:$PATH" node "$G" docs-only 2>&1 | grep -q 'git status failed') || fail "a failed git status is not a clean tree"
rm "$S/git"
# a repo git refuses to read (another user's), or a .planning nobody may read, is still a gated repo
[ "$(GIT_TEST_ASSUME_DIFFERENT_OWNER=1 hook "git -c safe.directory=* push origin fix-1" | grep -c '"deny"')" = 1 ] || fail "a push must be refused in a repo of another user"
if [ "$(id -u)" != 0 ]; then
  chmod 000 "$R/.planning"; denied "$P" || { chmod 755 "$R/.planning"; fail "a push must be refused when .planning cannot be read"; }; chmod 755 "$R/.planning"
fi
# a config.json that is not JSON hides review_prompt_paths: nothing counts as docs
printf '{ "neonflower": ' > "$R/.planning/config.json"; git -C "$R" add -A; git -C "$R" commit -q -m 'broken config'
git -C "$R" switch -q -c docs-2; git -C "$R" update-ref refs/remotes/origin/main HEAD; add notes.md
rec docs-only && fail "docs-only must refuse when config.json cannot be read"
git -C "$R" update-ref refs/remotes/origin/main main; git -C "$R" switch -q docs-1; git -C "$R" reset -q --hard HEAD~1

N="$T/plain"; git init -q -b main "$N" && git -C "$N" commit -q --allow-empty -m init
denied "git push origin main" "$N" && fail "a repo without .planning is not gated"
git clone -q --bare "$N" "$N/bare.git"
denied "git push origin main" "$N/bare.git" || fail "a bare repo is refused, also below a repo that is not gated"
# a bare repo git refuses to answer for: the push overrides that with its own -c safe.*, the gate must refuse with the reason
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.bareRepository GIT_CONFIG_VALUE_0=explicit
refused() { [ "$(hook "$2" "$3" | grep -c 'git does not answer')" = 1 ] || fail "$1 must be refused with its reason"; }
B="$T/bare.git"; ln -s "$B/refs" "$T/link"
refused 'a push from a bare repo (safe.bareRepository)' "git -c safe.bareRepository=all push origin main" "$B"
refused 'a push from a folder in a bare repo' "git -c safe.bareRepository=all push origin main" "$B/refs"
refused 'a push from a link into a bare repo' "git -c safe.bareRepository=all push origin main" "$T/link"
refused 'git -C <bare repo> push' "git -c safe.bareRepository=all -C $B push origin main" "$T"
git -C "$R" config alias.p push; git --git-dir="$B" config alias.p push
denied "git -c safe.bareRepository=all p origin main" "$B" || fail "an alias git does not show may push: must be refused"
denied "git -c safe.bareRepository=all fetch-pack x; git -c safe.bareRepository=all submodule status" "$B" && fail "a real git command is no alias"
denied "git nosuch" "$T" && fail "an unknown command outside a repo is not refused"
unset GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0
GIT_TEST_ASSUME_DIFFERENT_OWNER=1 refused 'a push from a bare repo of another user' "git -c safe.directory=* push origin main" "$B"
GIT_TEST_ASSUME_DIFFERENT_OWNER=1 denied "git -c safe.directory=* p origin fix-1" || fail "an alias push in another user's repo must be refused"
git -C "$R" config --unset alias.p
# worktree layouts: the bare repo is .bare behind a .git file, or .git itself; the root has no checkout and no .planning
for L in "$T/layout1" "$T/layout2"; do
  mkdir -p "$L/notes"; D=.bare; [ "$L" = "$T/layout2" ] && D=.git
  git clone -q --bare "$R" "$L/$D"; [ $D = .git ] || echo 'gitdir: ./.bare' > "$L/.git"
  git -C "$L" worktree add -q "$L/wt" fix-1
  for d in "$L" "$L/notes" "$L/$D" "$L/wt"; do
    denied "git push origin fix-1" "$d" || fail "an unreviewed push from $d must be refused"
    GIT_TEST_ASSUME_DIFFERENT_OWNER=1 denied "git -c safe.directory=* push origin fix-1" "$d" || fail "a push from $d of another user must be refused"
  done
  hook "git push origin fix-1" "$L" | grep -q 'has no checkout' || fail "the refusal at $L must say that the folder has no checkout"
  denied "git --git-dir=.git push origin fix-1" "$L" || fail "--git-dir=.git at $L must be refused"
  mkdir -p "$L/$D/nf-reviews"; H="$(git -C "$L" rev-parse fix-1)"
  echo "{\"sha\":\"$H\",\"code_review\":\"pass\",\"security_review\":\"pass\"}" > "$L/$D/nf-reviews/$H.json"
  denied "git push origin fix-1" "$L" && fail "a reviewed commit passes from $L"
  # the root has no config.json on disk: review_prompt_paths comes from the commit
  mkdir -p "$L/wt/docs/llm"; echo '{"neonflower":{"review_prompt_paths":["docs/llm/"]}}' > "$L/wt/.planning/config.json"
  git -C "$L/wt" add -A; git -C "$L/wt" commit -q -m paths; H="$(git -C "$L" rev-parse fix-1)"
  echo "{\"sha\":\"$H\",\"code_review\":\"pass\",\"security_review\":\"pass\"}" > "$L/$D/nf-reviews/$H.json"
  echo x > "$L/wt/docs/a.md"; git -C "$L/wt" add -A; git -C "$L/wt" commit -q -m doc
  denied "git push origin fix-1" "$L" && fail "a docs file after a record passes from $L"
  echo x > "$L/wt/docs/llm/a.md"; git -C "$L/wt" add -A; git -C "$L/wt" commit -q -m prompt
  denied "git push origin fix-1" "$L" || fail "a file in review_prompt_paths is not docs, also from $L"
  # git takes the root for a checkout (core.bare=false): the commit says that the repo is gated
  git --git-dir="$L/$D" config core.bare false
  denied "git push origin fix-1" "$L" || fail "a push from $L with core.bare=false must be refused"
done
git clone -q --no-checkout "$R" "$T/nocheckout"
denied "git push origin HEAD:x" "$T/nocheckout" && fail "a commit without a change against the base passes"
git -C "$T/nocheckout" update-ref refs/heads/f origin/fix-1 2>/dev/null || git -C "$T/nocheckout" fetch -q origin fix-1:f
denied "git push origin f" "$T/nocheckout" || fail "a clone without a checkout is gated by its commits"
GIT_TEST_ASSUME_DIFFERENT_OWNER=1 denied "git -c safe.directory=* push origin f" "$T/nocheckout" || fail "another user's clone without a checkout must be refused"
# a cd into a file fails and the push runs where it was; an unknown command elsewhere does not hide a push the gate cannot read
git -C "$R" switch -q fix-1
denied "cd src/app.ts; git push origin fix-1" || fail "a push after a cd into a file must be refused"
denied "git -C $T zz; x() { git push origin fix-1; }; x" || fail "an unknown git command must not hide a push in a function"
denied 'cd $DIR && git st' "$N" && fail "an unknown git command in a folder in a variable is not refused"
denied 'git -C $DIR st' && fail "an unknown git command with -C \$DIR is not refused"
git -C "$R" switch -q docs-1
# what stays not gated: a repo without .planning (also from its .git folder, or a main checkout of another user), and no repo at all
denied "git push origin main" "$N/.git" && fail "the .git folder of a repo without .planning is not gated"
GIT_TEST_ASSUME_DIFFERENT_OWNER=1 denied "git -c safe.directory=* push origin main" "$N" && fail "another user's repo without .planning is not gated"
denied "git push origin main" "$T" && fail "a folder without a repo is not gated"
printf '#!/bin/sh\nkill -9 $$\n' > "$S/gh"; chmod +x "$S/gh"
[ -z "$(PATH="$S:$PATH" hook "gh pr ready 5" "$N")" ] || fail "a gh that does not finish must not refuse a repo that is not gated"
[ "$(PATH="$S:$PATH" hook "gh pr ready 5" | grep -c 'cannot read the head commit')" = 1 ] || fail "a gh that does not finish must refuse a gated repo"
[ -z "$(hook "git -C $N/.git/HEAD lfs ls-files" "$N")" ] || fail "a git command in a folder that is a file is not refused"
# a copy without the hook files of its repo does not push, gated or not (a sparse copy, a clone without a checkout)
H="$T/hooked"; git init -q -b main "$H" && mkdir -p "$H/.githooks" "$H/sub" && printf '#!/bin/sh\n' > "$H/.githooks/pre-push" && chmod +x "$H/.githooks/pre-push" && echo x > "$H/sub/a"
git -C "$H" add -A && git -C "$H" commit -q -m init
nohooks() { hook "$@" | grep -q 'does not hold that file'; }
for d in "$H" "$H/sub" "$H/.git"; do [ -z "$(hook "git push origin main" "$d")" ] || fail "a full copy pushes from $d"; done
git clone -q --no-checkout "$H" "$T/light" && git clone -q --sparse "$H" "$T/sparse" && git -C "$T/sparse" sparse-checkout set --no-cone /sub/
git -C "$H" worktree add -q --no-checkout "$T/lightwt" -b light-1 && git -C "$H" config alias.up push
[ ! -e "$T/sparse/.githooks" ] && [ -e "$T/sparse/sub/a" ] || fail "the sparse copy of the test is not sparse"
for d in light sparse sparse/sub lightwt; do nohooks "git push origin main" "$T/$d" || fail "a push from $d without the hook files must be refused"; done
nohooks "cd $T/light && git push -u origin HEAD" "$H" || fail "cd into the copy must be refused"
nohooks "git -C $T/light push" "$H" || fail "git -C into the copy must be refused"
nohooks "git up origin main" "$T/lightwt" || fail "a push alias in the copy must be refused"
for c in "git status" "git push origin --delete old" "git push origin :old" "gh pr create --title x" "git log --grep 'git push'"; do nohooks "$c" "$T/light" && fail "not a push of the copy: $c"; done
git -C "$T/light" config core.hooksPath "$H/.githooks"
[ -z "$(hook "git push origin main" "$T/light")" ] || fail "a hooks path to a full copy is fine"
git -C "$T/light" config core.hooksPath .githooks
nohooks "git push origin main" "$T/light" || fail "a relative hooks path in the copy leads nowhere"
git -C "$T/light" checkout -q HEAD -- .githooks
[ -z "$(hook "git push origin main" "$T/light")" ] || fail "the copy pushes after the hook files are restored"
# the text names commands that work from a subfolder too, and none for a layout without a checkout
git clone -q --sparse "$H" "$T/cone" && git -C "$T/cone" sparse-checkout set sub && rm -rf "$T/cone/.githooks"
nohooks "git push origin main" "$T/cone/sub" || fail "a cone copy without the hook files must be refused"
hook "git push origin main" "$T/cone/sub" | grep -q "git -C '$T/cone' checkout HEAD -- .githooks" || fail "the text names the top folder"
git -C "$T/cone" sparse-checkout add .githooks && git -C "$T/cone" checkout -q HEAD -- .githooks
[ -z "$(hook "git push origin main" "$T/cone/sub")" ] || fail "the named commands restore a cone copy"
git clone -q --bare "$H" "$T/hbare" && hook "git push origin main" "$T/hbare" | grep -q 'Push from a worktree of the branch' || fail "a bare repo with hook files in the branch"
echo '{"neonflower":{"review_gate":false}}' > "$R/.planning/config.json"
denied "git push origin docs-1" && fail "review_gate false turns the gate off"
echo "review-gate self-test ok"
