---
name: nf-ship
disable-model-invocation: true
description: Ship ALL work of a GSD phase across every repo it touched – per repo docs updated (NN-DOCS.md gate), simplify, one pass with every check (code review, security review, UX gate) in parallel on one commit and one fix round, local checks green; then one PR per repo (this repo through /gsd-ship), all linked; watch every PR's CI and fix until green; then ask whether to merge. Use for "/nf-ship N", "ship phase N", "ship it".
argument-hint: "<phase number>"
---

# Ship a phase (Neon Flower), in every repo it touched

Phase: the argument (`N`). Run every step yourself; ask the user only where this file says so. Keep chat output to short status lines.

```bash
NF="${HOME}/.gsd/capabilities/neonflower/bin"
```

## 0. Find the repos
```bash
bash "$NF/phase-repos.sh" N "$PWD"
```
Each output line: `repo root <TAB> worktree <TAB> branch <TAB> phase-N commits <TAB> base`. The repo whose root is this project (the one holding `.planning` for phase N) is the **planning repo**; the others are **linked repos** (`neonflower.linked_repos` in `.planning/config.json`).
- Print the list as one line per repo: `<repo name> <branch> (<n> commits)`.
- Exit 4 (two candidate branches in one repo) or a warning about commits of other phases: ask the user which branch, with AskUserQuestion, before anything else.
- No output: nothing to ship; say so and stop.

**Where to work in each repo:** the `worktree` column. When it is `-`, the branch is not checked out anywhere: create one with `git -C <repo root> worktree add <repo root>-ship-N <branch>` and remove it at the end. Never switch branches in a folder that has another branch checked out: other sessions use those folders. Before working in a folder, check `git -C <dir> branch --show-current` equals the branch; if it doesn't, stop and tell the user.

Do steps 1–4 for **each repo in the list**, linked repos first, the planning repo last. Run them inside that repo's work folder.

## 1. Docs
`{phase_dir}` is phase N's folder in the planning repo; `NN` is its padded number. One `{phase_dir}/NN-DOCS.md` holds the rows of all repos.
1. List the changes users can see in this repo: UI, behaviour, CLI, API, config or deploy. Sources: the phase `*-SUMMARY.md` files and `git diff <base>...HEAD`.
2. Docs paths: `bash "$NF/nf-config.sh" neonflower.docs_paths "$PWD"` (empty = `README.md`, `docs/`). For each change, find the page under those paths that describes it and update it. When the repo keeps an unreleased "what's new" file in its docs paths (for example `apps/docs/whats-new-unreleased.md`), add one line per change there too. Do not invent pages for internal changes.
3. Add this repo's rows to `NN-DOCS.md` (create it with the header when missing):
   ```
   | repo | change | doc page | status |
   |---|---|---|---|
   | <repo name> | <change> | <path or -> | updated / not needed – <reason> |
   ```
   No change users can see: one row `| <repo name> | - | - | not needed – <reason> |`.
4. Commit: `docs(N): update docs` (in this repo; `NN-DOCS.md` in the planning repo).
5. Gate: `bash "$NF/docs-gate.sh" {phase_dir}/NN-DOCS.md <base> <repo name>`. Exit 1: fix the docs or the row, then run it again. The repo's own `neonflower.check_commands` (step 4) checks the docs themselves; do not add another docs checker.

## 1b. UX record (every repo with `neonflower.ui_paths`)
Run the Skill `gsd-nf-ux` mode `record`: each approved new or changed pattern (from `{NN}-UX.md` `## Proposals`, UX fixes made during verify) goes into the app's rules file in this PR and under `## Recorded`. Commit it. The gate itself runs in the pass (step 3). `ship-checks.sh` (step 4) runs the same gate, so the ship gate cannot pass without it. Quick tasks and hotfixes use the same gate through the product repo's pre-push hook and CI.

## 2. Simplify
Run the Skill `simplify` on this branch's changes (`git diff <base>...HEAD`). If files changed, commit: `refactor(N): simplify`.

## 3. One pass: every check on one commit, one fix round
Owner rule 2026-12-16: find all issues in one pass, not in serial find-fix rounds. The commit after step 2 is the **pass commit**. When the EM already ran the pass before the demo, the branch has its record (the EM's message names the commit; the records are in `<git common dir>/nf-reviews/`): `node "$NF/review-gate.cjs" check` exits 0 → this step is done; else the commits since that record (docs, simplify) get only nf-review step 7 (fix-diff check from the recorded commit, new record), never a second pass.
1. **All checks at once on the pass commit:** the Skill `gsd-nf-review` with args `<base>` (it runs the code review and the security review of the whole change in parallel), and in the same pass, for a repo with `neonflower.ui_paths`, `node "$NF/ux-gate.cjs" --base <base>` (exit 1 prints each missing piece: no UX record for a UI diff, a fail row, an unknown rule id, a rule change without the right approver, an overdue hotfix prototype sync).
2. **One sorted list:** the UX gate's findings and the EM's findings (live check and realistic cases on the same commit, sent in the EM's message) go into nf-review's one list, sorted blocking first. Do not start fixing before the list holds every check of the pass.
3. **One fix round** for the whole list (`fix(N): review findings`), then nf-review checks the fix diff only (code and security), and the UX gate runs again when the fix touched UI. After that only critical or high findings block (and any security finding; the UX gate must still exit 0); the rest goes to the backlog todo. More than 5 fix rounds in one loop: do not ship; nf-review asks with one decision card (fix by hand / accept and ship / stop).
It ends by recording the reviewed commit; `bin/review-gate.cjs` refuses `git push`, `gh pr create` and `gh pr ready` without that record. Any code commit after the record (step 4 formatter or fix, step 6 CI fix) needs one fix-diff check (code and security) and a new record before its push. A docs-only commit after the record needs nothing.

## 4. Local checks
```bash
bash "$NF/ship-checks.sh"
```
It reads that repo's own `neonflower.check_commands`.
- Exit 0: green. Exit 3: commit the formatter's changes (`style(N): format`) and run again.
- Exit 1: fix, commit (`fix(N): local checks`), run again; at most 3 attempts, then stop and tell the user what still fails.
- Exit 2: no checks configured in that repo. Ask the user for the command once, add `neonflower.check_commands` to that repo's `.planning/config.json` (create `{"neonflower": {...}}` when the repo has no `.planning`), commit, run again.
Never skip, weaken or delete a test or a check to get green.
While you fix, run only the failing tests, not the full suite. Run step 4 once, after the last fix, and never run the repo's full check script by hand as well: when the repo has a pre-push hook, the push runs the full checks again (neonpublic: `scripts/check-fast.sh`, median 22 min for a code change), so push in the background.
A change in one repo that another repo depends on (a shared contract, a generated client): re-run the dependent repo's checks too.

## 5. Open the PRs
Run the step 1 gate (`docs-gate.sh`) again for each repo first. Do not open any PR while it fails.
1. **Linked repos:** `git push -u <remote> <branch>` (always name the remote and branch), then
   `gh pr create --base <base branch> --head <branch> --title "Phase N: <phase name> (<repo name>)" --body "<what this repo's part does, 3–6 bullets>\n\nShips together with phase N in: <other repos>"`.
2. **Planning repo:** run the Skill `gsd-ship` with args `N` in its work folder. The neonflower ship gate passes only because step 4 marked this exact commit green; if you committed after step 4, run step 4 again first. At its "Run a code review before merge?" question choose **Skip review** yourself: step 3 already checked the code (code and security). Answer no other question it would ask unless it is a real blocker.
3. **Link them:** add one line to every PR body with `gh pr edit <n> --repo <owner/name> --body-file <file>` (read the body first, append): `Ships together with: <url of each other PR>`.

## 6. Wait for CI on every PR, fix until green
Watch all PRs at once, in the background when the session supports it; it can take more than 10 minutes, so do not poll in a loop yourself:
```bash
gh pr checks <n> --repo <owner/name> --watch --interval 30
```
- A check fails: read the log (`gh run view <run-id> --repo <owner/name> --log-failed`), fix it in that repo, run step 4 there, commit (`fix(N): ci <check name>`), run one `gsd-nf-review` fix-diff check on it (code and security of that diff only; the review gate needs a record for the new commit), push. Collect every failure of a round first and push each repo once per round: CI minutes are limited. At most 3 rounds, then stop and report each failing check with a one-line cause.
- A failure that needs another PR of this phase merged first (CI builds against the other repo's main): do not change code. Note the order and continue.
- A failure that is not the code (missing secret, quota, outage, flaky infrastructure): do not change code; tell the user in one line.

## 7. Ask to merge
When every PR is green (or waits only for another PR of this phase), ask once with AskUserQuestion: "Phase N PRs are green: <repo #n, …>. Merge them?" Options: **Merge all** and **Not now**. Say the merge order in the option text: a repo whose CI needs another repo's main merges after it; otherwise linked repos first, the planning repo last.
- Merge all: for each, in that order, `gh pr merge <n> --repo <owner/name> --<method> --delete-branch` (method: squash when the repo allows it, from `gh repo view <owner/name> --json squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed`). If a later PR's CI must re-run after an earlier merge, wait for it (step 6 rules) before merging it. Then refresh the dashboards (Skill `gsd-nf-dashboard`).
- Not now: leave the PRs open.
Remove any worktree you created in step 0.

## Report
End with exactly three lines and one PR link per repo:
```
Done: <what shipped, for users>
Decided for you: <count of review fixes, CI fixes and two-way decisions>
Needs you: <nothing | the one action>
```
