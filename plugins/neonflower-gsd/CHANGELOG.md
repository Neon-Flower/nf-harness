# Changelog

## 0.22.4

- Review gate: a push, `gh pr create` or `gh pr ready` inside `$( )`, `<( )` or backticks is refused, also inside double quotes and in an unquoted heredoc body (`echo "$(git push …)"` passed as prose, also for an unreviewed head). Text that a shell runs counts as commands: `… | bash`, `cat <<EOF | bash`, `source <(…)`, `eval "$(…)"`. Single quotes, escaped marks and quoted heredocs stay text; a plain push of a reviewed head passes as before. A PR body or commit message with real backticks in double quotes is refused, because the shell runs them: use single quotes, `\`` or `--body-file`.

## 0.22.3

- Push gate: the docs-only check reads prompt files and imports from the commit, follows prompt symlinks fully (a target imported from every linking folder), and fails closed on any error or when the whole check runs past one 20 s deadline.

## 0.22.2

- Review gate re-checks only the fix diff (owner 2026-12-17): a code fix after the security review needs a code review and a `security-fix` re-check of its diff; `record` no longer asks for a second full security review.
