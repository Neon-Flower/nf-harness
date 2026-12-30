#!/usr/bin/env bash
# Self-test for the commands review-gate.cjs reads: a push after a command that moves the branch, and every spelling of the PR
# commands. Every branch here has a passing record, so a refusal comes from the command alone.
# Run: bash bin/review-gate-commands.test.sh [review-gate.cjs]
set -u
G="${1:-$(cd "$(dirname "$0")" && pwd)/review-gate.cjs}"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
R="$T/app"; N="$T/plain"; bad=0; NL=$'\n'
git init -q --bare -b main "$T/origin.git"
git init -q -b main "$R" && mkdir -p "$R/.planning" && echo '{}' > "$R/.planning/config.json"
git -C "$R" add -A && git -C "$R" commit -q -m init && git -C "$R" remote add origin "$T/origin.git" && git -C "$R" push -q origin main && git -C "$R" fetch -q origin
git -C "$R" switch -q -c fix-1 && echo x > "$R/a.ts" && git -C "$R" add -A && git -C "$R" commit -q -m a
(cd "$R" && node "$G" round code --from base --findings 0 && node "$G" round security --from base --findings 0 && node "$G" record) >/dev/null || { echo "FAIL: record"; exit 1; }
git init -q -b main "$N" && git -C "$N" commit -q --allow-empty -m init
git -C "$R" config alias.ci commit; git -C "$R" config alias.cc ci; git -C "$R" config alias.save '!git add -A && git commit -m wip'; git -C "$R" config alias.st status

hook() { node -e 'process.stdout.write(JSON.stringify({tool_name:"Bash",cwd:process.argv[2],tool_input:{command:process.argv[1]}}))' "$1" "${2:-$R}" | node "$G" 2>/dev/null; }
no() { local o; o="$(hook "$2" "${4:-$R}")"; grep -q '"deny"' <<< "$o" && grep -q -- "${3:-}" <<< "$o" || { echo "FAIL must be refused: $1: ${o:0:200}"; bad=1; }; }
ok() { local o; o="$(hook "$2" "${3:-$R}")"; [ -z "$o" ] || { echo "FAIL must pass: $1: ${o:0:200}"; bad=1; }; }
P='git push origin fix-1'; M='in one command'

# --- 1. a push in one command with a git command that moves the branch ---
ok 'a push of the reviewed commit' "$P"
for c in 'commit -am x' 'merge origin/main' 'switch main' 'checkout fix-1' 'reset --hard HEAD~1' 'rebase origin/main' 'cherry-pick abc' 'revert HEAD' 'pull --rebase' 'am x.patch'; do
  no "git ${c%% *} && push" "git $c && $P" "git ${c%% *} and the push"
done
no 'commit; push' "git commit -m 'a b'; $P" "$M"
no 'commit, new line, push' "git add -A${NL}git commit -m x${NL}$P" "$M"
no 'commit with a heredoc message, then push' "git commit -F - <<'EOF'${NL}fix: x${NL}EOF${NL}$P" "$M"
no 'commit in an if, then push' "if ! git diff --cached --quiet; then git commit -m x; fi; $P" "$M"
no 'commit in a group, then push' "{ git add -A; git commit -m x; } && $P" "$M"
no 'commit in a subshell, then push' "(git commit -m x) && $P" "$M"
no 'commit in $( ), then push' "out=\$(git commit -m x 2>&1); $P" "$M"
no 'commit in bash -c, then push' "bash -c 'git commit -m x' && $P" "$M"
no 'commit, then push in bash -c' "git commit -m x && bash -c '$P'" "$M"
no 'commit and push in bash -c' "bash -c 'git commit -m x && $P'" "$M"
no 'git -C commit, then push' "git -C $R commit -m x && $P" "$M"
no 'env and options before commit' "GIT_EDITOR=true git -c user.name=x commit -m x && $P" "$M"
no 'an alias of commit, then push' "git ci -m x && $P" "$M"
no 'an alias of an alias' "git cc -m x && $P" "$M"
no 'a shell alias that commits' "git save && $P" "$M"
no 'commit, then gh pr create' 'git commit -m x && gh pr create --draft --title x' "$M"
no 'switch, then gh pr ready' 'git switch fix-1 && gh pr ready' "$M"
no 'a commit in $( ) with the word push in its message' "out=\$(git commit -m 'fix push' 2>&1); $P" "$M"
no 'an alias of commit in $( )' "out=\$(git ci -m x); $P" "$M"
no 'commit through a wrapper' "rtk git commit -m x && $P" "$M"
no 'commit through xargs' "echo m | xargs git commit -m && $P" "$M"
no 'commit in eval' "eval git commit -m x; $P" "$M"
no 'commit in a function' "f() { git commit -m x; }; f; $P" "$M"
no 'commit in bash -c in an if' "if true; then bash -c 'git commit -m x'; fi; $P" "$M"
no 'git branch -f' "git branch -f fix-1 main && $P" "$M"
no 'git fetch into a branch' "git fetch origin main:fix-1 && $P" "$M"
no 'gh pr checkout, then push' 'gh pr checkout 5 && git push' "$M"
no 'gh pr checkout, then gh pr ready' 'gh pr checkout 5 && gh pr ready' "$M"
no 'a new worktree in the same command' "git worktree add -b n ../wt && cd ../wt && git commit -m x && git push origin n" "$M"
no 'a push from a folder that does not exist yet' "git worktree add -b n ../wt && cd ../wt && git push origin n" 'does not exist yet'
no 'a commit after a comment with an apostrophe' "# don't forget the lint${NL}git commit -m 'fix it'${NL}$P" "$M"
no 'git symbolic-ref that sets HEAD' "git symbolic-ref HEAD refs/heads/other && $P" "$M"
no 'git checkout with a last --' "git checkout other -- && $P" "$M"
ok 'a comment that names a move, then push' "# git commit is already done${NL}$P"
ok 'git fetch into origin/, then push' "git fetch origin main:refs/remotes/origin/main '+refs/heads/*:refs/remotes/origin/*' && $P"
ok 'files from a commit, then push' "git checkout main -- a.ts && $P"
ok 'reading refs, then a PR' 'BASE=$(git symbolic-ref refs/remotes/origin/HEAD | sed s,.*/,,); gh pr create --base "$BASE" --title x'
ok 'a comment with an apostrophe, then push' "# don't wait${NL}$P"
ok 'push, then switch' "$P && git switch main"
ok 'git status, add, fetch and an alias of status, then push' "git status; git st; git add -A; git fetch origin; $P"
ok 'names that hold the words' "git log --grep commit; git merge-base main fix-1; git add merge.ts; $P"
ok 'a message that names them' "echo 'git commit and git merge'; $P"
ok 'a commit without a push' "git commit -m 'then git push'"
ok 'commit, then delete a remote branch' 'git switch main && git push origin --delete old'
ok 'commit and push where the gate is off' 'git commit -m x && git push origin main' "$N"

# npm version commits and tags
for c in 'npm version patch' 'npm version 1.2.3 -m "v%s"' 'npm --prefix app version minor' 'rtk npm version patch' 'yarn version --patch' 'pnpm version major' "bash -c 'npm version patch'" 'V=$(npm version patch)' 'V=`npm version patch`' 'echo "$(npm version patch)"' 'npm --loglevel silent version patch' 'pnpm --filter app version patch' 'yarn workspace a version --patch' 'yarn version --prerelease'; do
  no "$c, then push" "$c && $P" 'npm version and the push'
done
for c in 'npm version' 'npm version --json' 'npm version patch --no-git-tag-version' 'npm run version patch' 'npm view x version' 'V=$(npm view x version)' 'npm version patch -w app' 'npm version # show' 'npm version patch --help' 'echo npm version patch' '# npm version patch'; do
  ok "$c, then push" "$c$NL$P"
done
no 'a flag that only a comment names' "npm version patch # --no-git-tag-version$NL$P" 'npm version and the push'
# em-run-step takes its text as data
E='node "$EM/em-run-step.cjs"'
ok 'an instruction that names a push' "$E resume lane-a \"Fix the git hook. Do not push a tag, then git push origin x later.\""
ok 'the same with options before and after' "NF=1 node /p/bin/em-run-step.cjs start lane-a --prompt 'use git, never push a tag' --fresh"
ok 'a plain \${NAME} in the path' 'node "${EM}/em-run-step.cjs" resume a "use git, never push a tag"'
no 'an instruction, then an unreviewed push' "$E resume lane-a 'use git, push a tag' && git commit -m x && $P" 'cannot read'
no 'a push in $( ) inside the instruction' "$E resume lane-a \"x \$($P)\"" 'cannot read'
for c in "$E resume a 'don'\\''t stop' && $P && echo 'done'" "$E resume a \$'Don\\'t stop' && $P && echo 'done'" "$E resume a don\\'t; ssh h \"$P\"; echo 'x'" "node em-run-step.cjs # it's$NL$P${NL}echo 'x'" "$E resume a \"\$(echo \"it's\")\" && $P && echo 'done'" "$E resume a \"\${X:-\"it's\"}\" && $P && echo 'done'" "$E resume a \"\`echo \"it's\"\`\" && $P && echo 'done'"; do
  no "a push behind quotes that pair wrongly: $c" "$c" 'cannot read'
done
for c in "$E resume a --check bash -c \"\$(echo \"it's\")\" && $P && echo 'done'" "cat <<!${NL}it's${NL}!${NL}echo ' ; node em-run-step.cjs resume a x ' && $P && echo ''" "node() { shift; eval \"\$@\"; }; node em-run-step.cjs \"$P\"" "node -r/x/em-run-step.cjs run.cjs '$P'" "node '-r/x/em-run-step.cjs' run.cjs '$P'" "$E resume a 'x'$NL ssh h '$P'"; do
  no "not one plain call: $c" "$c" 'cannot read'
done
ok 'an instruction of several lines' "$E resume lane-a \"Use git.${NL}Do not push a tag; then stop && report.\""
no 'another script with the same text' "node run.cjs 'git push origin fix-1'" 'cannot read'
no 'the name only as an argument' "node run.cjs em-run-step.cjs 'git push origin fix-1'" 'cannot read'

# --- 2. the other spellings of the PR commands: the branch has a second commit without a record ---
echo y >> "$R/a.ts"; git -C "$R" commit -q -am b; H='has no passing review record'
no 'gh pr create' 'gh pr create --draft --title x' "$H"
no 'gh pr new' 'gh pr new --draft --title x' "$H"
no 'gh -R o/r pr create' 'gh -R o/r pr create --title x' "$H"
no 'gh --repo=o/r pr create' 'gh --repo=o/r pr create --title x' "$H"
no 'gh pr -R o/r create' 'gh pr -R o/r create --title x' "$H"
no 'gh pr --repo o/r new' 'gh pr --repo o/r new --title x' "$H"
no 'gh pr -R o/r ready' 'gh pr -R o/r ready' "$H"
no 'gh pr new --head' 'gh pr new --head fix-1 --title x' "$H"
no 'gh pr new in $( )' 'echo "$(gh pr new --title x)"' 'cannot read'
no 'gh pr -R in bash -c' "bash -c 'gh pr -R o/r create --title x'" "$H"
no 'gh pr new through xargs' 'echo x | xargs gh pr new --title' 'cannot read'
A='gh api opens a PR'
no 'gh api pulls -f' 'gh api repos/o/r/pulls -f title=x -f head=fix-1 -f base=main' "$A"
no 'gh api -X POST pulls --input' 'gh api -X POST /repos/o/r/pulls --input b.json' "$A"
no 'gh api --method=POST pulls' 'gh api --method=POST "repos/o/r/pulls"' "$A"
no 'gh api with a heredoc body' "gh api repos/o/r/pulls --input - <<'EOF'${NL}{\"title\":\"x\"}${NL}EOF" "$A"
no 'gh api in $( )' 'url=$(gh api repos/o/r/pulls -f title=x --jq .html_url)' 'cannot read'
no 'gh api graphql createPullRequest' "gh api graphql -f query='mutation { createPullRequest(input: {title: \"x\"}) { clientMutationId } }'" "$A"
no 'gh api graphql markPullRequestReadyForReview' "gh api graphql -f query='mutation(\$i: ID!) { markPullRequestReadyForReview(input: {pullRequestId: \$i}) { clientMutationId } }' -f i=PR_1" "$A"
no 'the mutation in an if' "if gh api graphql -f query='mutation { markPullRequestReadyForReview(input: {}) { clientMutationId } }'; then echo ok; fi" 'cannot read'
no 'the mutation through a wrapper' "rtk gh api graphql -f query='mutation { createPullRequest(input: {}) { clientMutationId } }'" 'cannot read'
no 'gh api pulls -f in an if' 'if gh api repos/o/r/pulls -f title=x; then echo ok; fi' 'cannot read'
ok 'gh api: a list of PRs in a loop' 'for r in a b; do gh api -X GET repos/o/$r/pulls -f state=open; done'
ok 'gh api: a list of PRs in an if' 'if gh api -X GET repos/o/r/pulls -f state=open; then echo ok; fi'
ok 'gh pr list, view, checks, edit' 'gh pr list; gh pr view 5; gh pr checks 5; gh pr -R o/r view 5; gh pr edit 5 --title new'
ok 'gh pr ready --undo' 'gh pr ready 5 --undo'
ok 'gh pr list --search ready' 'gh pr list --search ready --state open'
ok 'gh api: a list of PRs' 'gh api repos/o/r/pulls --paginate --jq ".[].number"'
ok 'gh api: a list of PRs with fields' 'gh api -X GET repos/o/r/pulls -f state=open'
ok 'gh api: a comment on a PR' 'gh api repos/o/r/pulls/5/comments -f body=x'
ok 'gh api: a GraphQL query' "gh api graphql -f query='query { viewer { login } }'"
ok 'a list of PRs in $( )' 'n=$(gh api repos/o/r/pulls --jq length); echo $n'
ok 'python that reads the PR list' "python3 -c 'import os; os.system(\"gh api repos/o/r/pulls\")'"
ok 'gh pr new where the gate is off' 'gh pr new --title x' "$N"
[ $bad = 0 ] && echo "review-gate commands self-test ok"; exit $bad
