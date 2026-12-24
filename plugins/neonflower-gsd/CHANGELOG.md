# Changelog

## 0.22.4

- Review gate: a push, `gh pr create` or `gh pr ready` inside `$( )`, `<( )` or backticks is refused, also inside double quotes and in an unquoted heredoc body (`echo "$(git push …)"` passed as prose, also for an unreviewed head). Text that a shell runs counts as commands: `… | bash`, `cat <<EOF | bash`, `source <(…)`, `eval "$(…)"`. Single quotes, escaped marks and quoted heredocs stay text; a plain push of a reviewed head passes as before. A PR body or commit message with real backticks in double quotes is refused, because the shell runs them: use single quotes, `\`` or `--body-file`.
- Review gate: a push after a here-document inside `$( )`, backticks or `bash -c "…"` is refused (its `<<EOF` marker was read twice, so the push counted as text; an old hole). `git \` + line break + `push` is read as one line.
- Review gate: a check that takes longer than 25 s, or whose process fails, ends in a refusal. The hook limit is 30 s, and a hook that runs into it lets the call through.
- Known limits: a pipe into a shell is not seen after a line break or behind a wrapper with options (`| sudo -u me bash`, `| timeout 60 bash`); nor a push on a continued line after a here-document marker (`<<'EOF' && \`) or after a `#` (`git -c a=b#1 \`). `bash -c "…"` with a here-document whose text mentions a push is refused: run it without `bash -c`. The gate protects against slips, not against an attacker.

## 0.22.3

- Push gate: the docs-only check reads prompt files and imports from the commit, follows prompt symlinks fully (a target imported from every linking folder), and fails closed on any error or when the whole check runs past one 20 s deadline.

## 0.22.2

- Review gate re-checks only the fix diff (owner 2026-12-17): a code fix after the security review needs a code review and a `security-fix` re-check of its diff; `record` no longer asks for a second full security review.
