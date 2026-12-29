#!/usr/bin/env bash
# Self-test for the gitleaks step of pr-scan.yml: runs the step's own script with a fake gh (the default branch is a folder).
# Needs gitleaks, jq and python3 with PyYAML. Run: bash tests/pr-scan.test.sh [pr-scan.yml]
set -u
W="${1:-$(cd "$(dirname "$0")/.." && pwd)/.github/workflows/pr-scan.yml}"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT; bad=0
python3 -c 'import sys, yaml
print(next(s["run"] for s in yaml.safe_load(open(sys.argv[1]))["jobs"]["scan"]["steps"] if s.get("name", "").startswith("secrets (gitleaks")))' "$W" > "$T/step.sh" || exit 1
mkdir "$T/bin"; cat > "$T/bin/gh" <<'S'
#!/bin/sh
# gh api … repos/o/r/contents/<file> -f ref=trunk: the file from $MAIN, 404 when it is not there, 500 with GH_FAIL
for a in "$@"; do case $a in repos/o/r/contents/*) f="${a#repos/o/r/contents/}";; ref=*) ref="${a#ref=}";; esac; done
[ -z "${GH_FAIL:-}" ] || { echo 'gh: Server Error (HTTP 500)' >&2; exit 1; }
[ "$ref" = trunk ] && [ -f "$MAIN/$f" ] && exec cat "$MAIN/$f"
echo '{"message":"Not Found"}'; echo 'gh: Not Found (HTTP 404)' >&2; exit 1
S
chmod +x "$T/bin/gh"
TOKEN="ghp_$(printf %s 'R7tKq2ZsV9' 'xW4mNc8YbL' 'p3HdJ6gFuA' 'e5TkQw')" # made up; joined here so that no scanner reads it in this file
ALLOW=$'[extend]\nuseDefault = true\n[allowlist]\npaths = [\'\'\'^src/\'\'\']'
case_() { MAIN="$T/$1/main"; PR="$T/$1/pr"; mkdir -p "$MAIN" "$PR/src"; echo "token = \"$TOKEN\"" > "$PR/src/a.txt"; }
want() { # <case> <found|clean|error> <changed files…>
  local name="$1" exp="$2" out rc got; shift 2
  out="$(cd "$PR" && PATH="$T/bin:$PATH" MAIN="$MAIN" REPO=o/r DEFAULT_BRANCH=trunk FILES="$(jq -nc '$ARGS.positional' --args -- "$@")" bash "$T/step.sh" 2>&1)"; rc=$?
  if [ $rc = 0 ]; then got=clean; elif grep -q 'leaks found' <<< "$out"; then got=found; else got=error; fi
  if [ $got = "$exp" ]; then echo "ok   $name: $got"; else echo "FAIL $name: $got, expected $exp"; tail -3 <<< "$out"; bad=1; fi
}
case_ plain;       want 'a secret, no settings' found src/a.txt
case_ own-config;  echo "$ALLOW" > "$PR/.gitleaks.toml"; want 'the PR adds a .gitleaks.toml that allows its secret' found src/a.txt .gitleaks.toml
want 'the same when the list does not name the .gitleaks.toml' found src/a.txt
case_ own-edit;    printf '[extend]\nuseDefault = true\n' > "$MAIN/.gitleaks.toml"; echo "$ALLOW" > "$PR/.gitleaks.toml"; want 'the PR edits the .gitleaks.toml' found src/a.txt .gitleaks.toml
case_ own-ignore;  echo 'src/a.txt:github-pat:1' > "$PR/.gitleaksignore"; want 'the PR adds a .gitleaksignore' found src/a.txt .gitleaksignore
case_ two-files;   echo hi > "$PR/src/a.txt"; echo x > "$PR/.gitleaksignore"; echo "token = \"$TOKEN\"" > "$PR/.gitleaksignore.changed"
want 'a secret in a file next to the .gitleaksignore' found .gitleaksignore .gitleaksignore.changed
case_ dash-name;   echo "token = \"$TOKEN\"" > "$PR/--help"; want 'a secret in a file named like an option' found --help
case_ main-config; echo "$ALLOW" > "$MAIN/.gitleaks.toml"; want 'the default branch allows the path' clean src/a.txt
case_ main-ignore; echo 'src/a.txt:github-pat:1' > "$MAIN/.gitleaksignore"; want 'the default branch ignores the finding' clean src/a.txt
case_ clean;       echo hi > "$PR/src/a.txt"; want 'no secret' clean src/a.txt
export GH_FAIL=1;  want 'the settings cannot be read' error src/a.txt
[ $bad = 0 ] && echo "pr-scan self-test ok"; exit $bad
