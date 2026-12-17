# Changelog

## 0.22.3

- Push gate: the docs-only check reads prompt files and imports from the commit, follows prompt symlinks fully (a target imported from every linking folder), and fails closed on any error or when the whole check runs past one 20 s deadline.

## 0.22.2

- Review gate re-checks only the fix diff (owner 2026-12-17): a code fix after the security review needs a code review and a `security-fix` re-check of its diff; `record` no longer asks for a second full security review.
