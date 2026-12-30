# Changelog

## 0.22.13

- Review gate: a Python text block that can only read and write text (no import, call or f-string that reaches a command) is data, like a block for `cat`, when the rest of the command only reads (`cat`, `git diff`, `grep`, `bash -n` and similar). Until now a test file or a page that names a push could not be written that way.
- Review gate: a text block that names a push is refused when the same command also runs the file it is written to (a shell, `source`, a direct call, a launcher, a pipe into a shell, a copy of the file).
- So: write the file in one command and run it in the next.
- Review gate: a push or a PR command right after a written line break or tab (`\n`, `\r`, `\t`) in a program text is seen. Until now `'cd x\ngit push'` passed in a Python block, in `python -c` and in `printf … | bash`.
- Review gate: a line that ends in `>` or `<` (`echo '==>'`) no longer hides the first word of the next line.
- Review gate: a Python text block for git's own files (`.git`, `.githooks`, a git config file) is not text only.
- Review gate: `git stash push` is no push.

## 0.22.12

- Review gate: a push from a copy that does not hold the repo's own `.githooks/pre-push` (a sparse copy, a clone without a checkout) is refused in every repo, gated or not. Git skips a missing hook without a word. The text names the command that restores the files.

## 0.22.11

- Review gate: when the hook does not answer (time-out, crash, no Node), the command does not run (`onFailure: "block"`, Claude Code 2.1.295 or later). Input that it cannot read is refused.
  A refusal is now exit code 2 with the reason on stderr (the JSON on stdout stays): a hook that ends with exit 0 and prints something that is not valid JSON does not stop the command, also with `onFailure`.
  If the gate itself is broken: `"disableAllHooks": true` in `~/.claude/settings.json` turns all hooks off, also in running sessions. Take it out again after the repair.

## 0.22.10

- Joins the open pull requests #7, #10, #14, #15, #16 and #17.
- `docs_paths` may be a JSON array or a comma-separated string (#7).
- Scan workflows: the tools are installed outside the checkout, two actions are raised, the gitleaks settings come from the default branch of the calling repo (#10, #16).
- For repos that call the scan workflows: the weekly job fails when zizmor wrote no valid report, and a new entry in `.gitleaks.toml` or `.gitleaksignore` works after its own PR is merged. `extend.path` is not supported.

## 0.22.9

Review gate:

- `npm version <new>` (also pnpm and yarn) before a push in the same command is refused: it commits and tags. `npm version` alone and `--no-git-tag-version` pass.
- An instruction text for `node …/em-run-step.cjs` is data. A text with the words git and push ("push a tag") was refused as a hidden push. Only when the whole command is that one call, without escapes, substitutions or a second command; everything else is read as before.

## 0.22.8

Review gate:

- A push, `gh pr create` or `gh pr ready` is refused when a git command that moves the branch stands before it in the same command (commit, merge, switch, checkout, reset, rebase, cherry-pick, revert, pull, am, `branch -f`, `fetch <src>:<branch>`, `gh pr checkout`; also through an alias, a wrapper, in `bash -c`, a group or an `if`). The gate runs before the command, so it checked the old commit. Commit first, then push in the next command. A push first and a `git switch` after it still passes.
- The other spellings of the PR commands are gated: `gh pr new`, flags before the words (`gh -R o/r pr create`, `gh pr -R o/r ready`), and `gh api` calls that open a PR or mark it ready (a write to `…/pulls`, the GraphQL mutations). Reading PRs with `gh api` passes.
- A push from a folder that the same command makes first (`git worktree add`) is refused, and an apostrophe in a comment line no longer hides the commands after it.

## 0.22.7

- The two `plan:post` gates (discovery says do not proceed, gap budget) work with GSD core 1.24.0 and 1.26.0. Since 1.25.0 GSD refuses a gate command that names the old phase folder placeholder, and `onError: skip` turned that error into a pass: both gates stopped blocking. They read `GSD_GATE_PHASE_DIR` now. GSD 1.24 does not set it, so there they read the folder from the arguments of the calling GSD process. The plugin and GSD core can be updated in any order.
- Both gates block with a clear message when the phase folder was not passed or does not exist. They passed before.
- `bin/plan-gates.test.sh` runs both gates on both GSD versions, each in its own trial HOME.

## 0.22.6

- Review gate: a push from a bare repo that git refuses to answer for (`safe.bareRepository`, or another user's repo) is refused with that reason, also when the push overrides it with its own `-c safe.*`. It counted as "not a gated repo". An unknown git command there is refused too: it may be an alias that pushes. Another user's linked worktree or submodule is refused even without `.planning`, because the gate cannot tell.
- Review gate: a push from the root of a worktree layout (a bare `.bare` behind a `.git` file, or a bare `.git`) needs a review record like any other. The root has no `.planning`, so it counted as not gated. When `config.json` is not on disk, the gate reads it from the commit (also for a clone without a checkout, and for `review_prompt_paths`). In such a layout of a repo without the gate, push from the worktree of the branch.
- UX gate: `--files` takes each name as it is. A leading or trailing space was cut off, so a record or a UI file could be mistaken for another file. A padded line still counts as a UI file.

## 0.22.5

- UX gate: overdue prototype syncs block again in big repos. The list of all files was over node's default output limit of 1 MiB, the error was caught, and the check silently found no records. A read that fails or is cut now ends in exit 2 with the git command that failed; so does a `.planning/config.json` that is not valid JSON (it counted as "no ui_paths, nothing to check"). A file whose name has non-ASCII letters is seen.
- Review gate: a git that times out or is killed, and a crash of the check, refuse the push (they counted as "not a gated repo" or passed). A failed `git status` is not a clean tree; a `config.json` that cannot be read means nothing counts as docs. A repo that git refuses to read (another user's) or whose `.planning` cannot be read is still gated, and `git push --all` is refused when the branches cannot be listed.
- Docs gate: exit 2 when git cannot read the diff (a wrong base ref passed as "no source change") or `config.json` is not valid JSON. Ship checks: a failed `git status` does not mark the commit ready. `proto-a11y`: exit 2 when the folder has no screens.
- Reusable workflows `ux-gate` and `pr-scan`: an error when GitHub lists fewer files than the PR changes (its limit is 3000). A changed file with a line break in its name is scanned for secrets.
- Before you update: records with `prototype: sync-needed` and a past `sync_due` block every UI change of that repo. Product repos run a pinned copy (`scripts/nf-ux-gate.cjs`) that needs a refresh.

## 0.22.4

- Review gate: a push, `gh pr create` or `gh pr ready` inside `$( )`, `<( )` or backticks is refused, also inside double quotes and in an unquoted heredoc body (`echo "$(git push …)"` passed as prose, also for an unreviewed head). Text that a shell runs counts as commands: `… | bash`, `cat <<EOF | bash`, `source <(…)`, `eval "$(…)"`. Single quotes, escaped marks and quoted heredocs stay text; a plain push of a reviewed head passes as before. A PR body or commit message with real backticks in double quotes is refused, because the shell runs them: use single quotes, `\`` or `--body-file`.
- Review gate: a push after a here-document inside `$( )`, backticks or `bash -c "…"` is refused (its `<<EOF` marker was read twice, so the push counted as text; an old hole). `git \` + line break + `push` is read as one line.
- Review gate: a check that takes longer than 25 s, or whose process fails, ends in a refusal. The hook limit is 30 s, and a hook that runs into it lets the call through.
- Known limits: a pipe into a shell is not seen after a line break or behind a wrapper with options (`| sudo -u me bash`, `| timeout 60 bash`); nor a push on a continued line after a here-document marker (`<<'EOF' && \`) or after a `#` (`git -c a=b#1 \`). `bash -c "…"` with a here-document whose text mentions a push is refused: run it without `bash -c`. The gate protects against slips, not against an attacker.

## 0.22.3

- Push gate: the docs-only check reads prompt files and imports from the commit, follows prompt symlinks fully (a target imported from every linking folder), and fails closed on any error or when the whole check runs past one 20 s deadline.

## 0.22.2

- Review gate re-checks only the fix diff (owner 2026-12-17): a code fix after the security review needs a code review and a `security-fix` re-check of its diff; `record` no longer asks for a second full security review.
