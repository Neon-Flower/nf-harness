#!/usr/bin/env bash
# nf-ship docs gate for one repo. Run inside that repo's work folder.
# Usage: docs-gate.sh <path to NN-DOCS.md> <base ref> [repo name]
# Exit 0: pass. Exit 1: DOCS.md missing, or the diff changes source but no docs path and no row of this repo says "not needed".
# Exit 2: git cannot read the diff, or .planning/config.json is not readable JSON (its docs_paths are unknown).
set -uo pipefail
DOCS="${1:?DOCS.md path}"; BASE="${2:?base ref}"; REPO="${3:-$(basename "$(git rev-parse --show-toplevel)")}"
[ -f "$DOCS" ] || { echo "nf-ship docs gate: $DOCS is missing. Run the docs step first." >&2; exit 1; }
[ ! -e .planning/config.json ] || node -e 'JSON.parse(require("fs").readFileSync(".planning/config.json", "utf8"))' 2>/dev/null || { echo "nf-ship docs gate: .planning/config.json is not readable JSON, so docs_paths is unknown." >&2; exit 2; }
P="$(bash "$(dirname "$0")/nf-config.sh" neonflower.docs_paths "$PWD")"
[ -z "$P" ] && P="README.md,docs/"
# accepts a JSON list or a comma-separated string
P="$(printf '%s' "$P" | tr -d '[]"' | tr ',' '\n' | sed 's/^ *//;s/ *$//' | grep .)"
DIFF="$(git diff --name-only "$BASE"...HEAD)" || { echo "nf-ship docs gate: git diff $BASE...HEAD failed, so the changed files are unknown. Check the base ref." >&2; exit 2; }
src=0; doc=0
while IFS= read -r f; do
  [ -n "$f" ] || continue
  hit=0
  while IFS= read -r p; do case "$f" in "$p"|"${p%/}"/*) hit=1;; esac; done <<< "$P"
  if [ $hit = 1 ]; then doc=1; continue; fi
  # shortcut: tests, planning and CI files count as not user-facing; everything else does
  case "$f" in .planning/*|.github/*|*test/*|*tests/*|*__tests__/*|*.test.*|*.spec.*|*_test.*) ;; *) src=1;; esac
done <<< "$DIFF"
[ $src = 0 ] || [ $doc = 1 ] && { echo "nf-ship docs gate: ok ($REPO)"; exit 0; }
grep -iE "^\|[[:space:]]*$REPO[[:space:]]*\|.*not needed[^|]*[[:alnum:]]" "$DOCS" >/dev/null && { echo "nf-ship docs gate: ok ($REPO, no docs change; reason in DOCS.md)"; exit 0; }
echo "nf-ship docs gate: $REPO changes source but no docs path ($(printf '%s' "$P" | tr '\n' ' ')) and no '$REPO' row in $DOCS says 'not needed – <reason>'." >&2
exit 1
