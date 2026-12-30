#!/usr/bin/env bash
# Self-test for the dependency part of pr-scan.yml and weekly-scan.yml: runs the workflows' own lines.
# Needs python3 with PyYAML, git and jq. With OSV=<path of osv-scanner 2.8.0> it also runs the scanner (network).
# Run: bash tests/osv-scan.test.sh [folder of the workflows]
set -u
D="${1:-$(cd "$(dirname "$0")/.." && pwd)/.github/workflows}"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT; bad=0
get() { python3 -c 'import sys, yaml
j = yaml.safe_load(open(sys.argv[1]))["jobs"][sys.argv[2]]
print(j.get("with", {}).get("scan-args", "-r\n./") if len(sys.argv) < 4 else next((s["run"] for s in j["steps"] if sys.argv[3] in (s.get("id"), s.get("name"))), "exit 9"))' "$D/$1" "${@:2}"; }
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: $2, expected $3"; bad=1; fi; }

# 1. which names start the scan of a pull request: the lines of the step that set deps_re
eval "$(get pr-scan.yml scan list | grep -E '^ *deps_re\+?=')"
starts() { if grep -qiE "$deps_re" <<< "$1"; then echo yes; else echo no; fi; }
for f in package-lock.json npm-shrinkwrap.json yarn.lock pnpm-lock.yaml bun.lock uv.lock poetry.lock pdm.lock pylock.toml pylock.dev.toml Pipfile.lock \
  requirements.txt dev-requirements.txt requirements/base.txt deps/base.in go.mod Cargo.lock Gemfile.lock gems.locked composer.lock pubspec.lock package_config.json \
  pom.xml a.pom gradle.lockfile buildscript-gradle.lockfile gradle/verification-metadata.xml a.csproj a.vbproj a.fsproj a.deps.json Directory.Packages.props \
  Directory.Build.props packages.config packages.lock.json conan.lock mix.lock renv.lock Package.resolved cabal.project.freeze stack.yaml.lock a.spdx a.spdx.json A.SPDX.yml \
  bom.json bom.xml a.cdx.json a.cdx.xml osv-scanner-custom.json osv-scanner.toml vendor/zlib/a.c third_party/x/y/b.hpp Libs/x/a.H package.json pyproject.toml go.sum build.gradle build.gradle.kts; do
  check "$f starts the scan" "$(starts "$f") $(starts "app/x/$f")" "yes yes"
done
for f in README.md src/a.py my-pubspec.lock pubspec.lock.md pubspec.yaml osv-scanner.toml.bak verification-metadata.xml txt tsconfig.json bom.py src/a.c vendor/a.py myvendor/x/a.c; do check "$f starts no scan" "$(starts "$f")" no; done
# the names of the result files start with the run id
check 'the result files carry the run id' "$(python3 -c 'import sys, yaml; print(yaml.safe_load(open(sys.argv[1]))["jobs"]["dependencies"]["with"].get("matrix-property"))' "$D/pr-scan.yml")" '${{ github.run_id }}-'
# a file with a line break in its name: the list step with a gh that answers from a file
get pr-scan.yml scan list > "$T/liststep.sh"; mkdir "$T/bin"; printf '#!/bin/sh\ncase "$*" in *changed_files*) wc -l < "$NAMES" ;; *) cat "$NAMES" ;; esac\n' > "$T/bin/gh"; chmod +x "$T/bin/gh"
names() { for n in "$@"; do jq -nc --arg n "$n" '{status: "added", filename: $n}'; done > "$T/names"; : > "$T/out"; PATH="$T/bin:$PATH" NAMES="$T/names" REPO=o/r PR=1 RUNNER_TEMP="$T" GITHUB_OUTPUT="$T/out" bash "$T/liststep.sh" > /dev/null 2>&1; echo "$? $(grep '^deps=' "$T/out")"; }
check 'the list step: a lock file' "$(names a.py app/uv.lock)" '0 deps=true'
check 'the list step: no dependency file' "$(names a.py)" '0 deps=false'
check 'the list step: a line break in a name' "$(names $'x\ny/uv.lock')" '1 '
names app/UV.LOCK uv.lock REQUIREMENTS.TXT Requirements.txt dev-requirements.txt NOTES.TXT Libs/x/a.H A.SPDX.yml Package.resolved > /dev/null
check 'the list step: names in another case' "$(tr '\n' ' ' < "$T/case.txt")" 'app/UV.LOCK REQUIREMENTS.TXT Requirements.txt '
check 'the list step: files that are no manifests' "$(tr '\n' ' ' < "$T/other.txt")" 'NOTES.TXT Libs/x/a.H '; : > "$T/other.txt"; : > "$T/case.txt"
# a requirements file with another name, named by an include
get pr-scan.yml scan includes > "$T/includes.sh"; I="$T/inc"; mkdir -p "$I/req"; git init -q "$I"
printf 'a==1\n  -r req/deps.list # more\n--constraint=limits\n' > "$I/requirements.txt"; git -C "$I" add -A
inc() { printf '%s\n' "$@" > "$T/changed.txt"; : > "$T/deps.txt"; : > "$T/out"; (cd "$I" && RUNNER_TEMP="$T" GITHUB_OUTPUT="$T/out" bash "$T/includes.sh") || echo failed; echo "$(cat "$T/out") $(tr '\n' ' ' < "$T/deps.txt")"; }
check 'an included file starts the scan' "$(inc a.py req/deps.list limits)" 'deps=true req/deps.list limits '
check 'another file does not' "$(inc a.py xdeps.list)" ' '
printf -- '-r "my deps.list"\n-c %s # x\n-rplain.list\n' "'q.list'" > "$I/requirements.txt"; echo '*.txt binary' > "$I/.gitattributes"; git -C "$I" add -A
check 'includes in quotes and without a space' "$(inc 'my deps.list' q.list plain.list)" 'deps=true my deps.list q.list plain.list '
rm "$I/requirements.txt"; git -C "$I" add -A; check 'a repo without includes' "$(inc a.py)" ' '
# a changed dependency file that is a link, or that the scanner cannot read
get pr-scan.yml scan 'dependency files can be read' > "$T/links.sh"; mkdir "$T/l"; echo x > "$T/l/yarn.lock"; ln -s yarn.lock "$T/l/uv.lock"; git init -q "$T/l"
if [ -n "${OSV:-}" ]; then ln -s "$(realpath "$OSV")" "$T/bin/osv-scanner"; else printf '#!/bin/sh\necho "End status: fake"\n' > "$T/bin/osv-scanner"; chmod +x "$T/bin/osv-scanner"; fi
links() { printf '%s\n' "$@" > "$T/deps.txt"; (cd "$T/l" && PATH="$T/bin:$PATH" RUNNER_TEMP="$T" bash -e "$T/links.sh" > /dev/null 2>&1; echo $?); }
check 'a real file and a removed one pass' "$(links yarn.lock gone.lock)" 0
check 'a link fails the step' "$(links yarn.lock uv.lock)" 1
echo x > "$T/l/YARN.LOCK"; echo YARN.LOCK > "$T/case.txt"; check 'a name in another case fails the step' "$(links YARN.LOCK)" 1; : > "$T/case.txt"
printf '\xff\xfed\x00=\x00=\x001\x00' > "$T/l/requirements-win.txt"; check 'a UTF-16 file fails the step' "$(links requirements-win.txt)" 1
ln -s yarn.lock "$T/l/LICENSE.txt"; echo LICENSE.txt > "$T/other.txt"; check 'a link that is no manifest passes' "$(links LICENSE.txt)" 0
echo LICENSE.txt > "$T/more.txt"; check 'an included file must not be a link' "$(links LICENSE.txt)" 1; : > "$T/more.txt"; : > "$T/other.txt"
printf '%sTitle\n=====\nTitle ===== x\n' $'\xef\xbb\xbf' > "$T/l/notes.txt"; check 'a byte order mark in a text file with a line of = passes' "$(links notes.txt)" 0
B=$'\xef\xbb\xbf'; mkdir -p "$T/l/-d"; echo "${B}{}" | tee "$T/l/-d/package-lock.json" > "$T/l/package-lock.json"; echo "${B}a" > "$T/l/robots.txt"; echo "${B}a==1" > "$T/l/requirements.txt"; echo "${B}GEM" > "$T/l/gems.locked"
echo "$B<Project/>" > "$T/l/a.csproj"; mkdir "$T/l/vendor"; echo "$B//" > "$T/l/vendor/a.c"; echo '{"lockfileVersion":1,"dependencies":{}}' > "$T/l/npm-shrinkwrap.json"
check 'a byte order mark in a lock file fails the step' "$(links package-lock.json)" 1
check 'a byte order mark in a text file passes' "$(links robots.txt)" 0
for f in requirements.txt gems.locked -d/package-lock.json; do check "a byte order mark in $f fails the step" "$(links "$f")" 1; done
for f in a.csproj vendor/a.c; do check "a byte order mark in $f passes" "$(links "$f")" 0; done
if [ -n "${OSV:-}" ]; then
  mkdir "$T/l/b"; echo '{"lockfileVersion":3,"packages":{"node_modules/x":{"version":4}}}' > "$T/l/b/package-lock.json"; echo '{,' > "$T/l/b/bun.lock"; echo '[[package]' > "$T/l/b/poetry.lock"
  echo 'packages: [' > "$T/l/b/pnpm-lock.yaml"
  for f in package-lock.json bun.lock poetry.lock pnpm-lock.yaml; do check "a broken $f fails the step" "$(links "b/$f")" 1; done
  check 'a broken file that the pull request does not change passes' "$(links npm-shrinkwrap.json yarn.lock)" 0
fi
printf '#!/bin/sh\nexit 1\n' > "$T/bin/osv-scanner.no"; chmod +x "$T/bin/osv-scanner.no"; mv "$T/bin/osv-scanner" "$T/o"; mv "$T/bin/osv-scanner.no" "$T/bin/osv-scanner"
check 'a scanner that does not finish fails the step' "$(links yarn.lock)" 1

# 2. the weekly list of exceptions
get weekly-scan.yml backlog 'osv-scanner exceptions' > "$T/list.sh"
R="$T/repo"; mkdir -p "$R/app"; git init -q "$R"
list() { (cd "$R" && git add -A && GITHUB_STEP_SUMMARY="$T/sum" bash "$T/list.sh" 2>&1); }
check 'no settings file' "$(list)" '### osv-scanner: 0 exception(s) in use'
printf '\xef\xbb\xbf' > "$R/app/osv-scanner.toml"; cat >> "$R/app/osv-scanner.toml" <<'S' # a byte order mark is fine
[[IgnoredVulns]]
id = "GHSA-open"
[[IgnoredVulns]]
id = "GHSA-dated"
ignoreUntil = 2999-01-02
reason = """not | reached
::error::<b> ##[error]"""
[[ignoredvulns]]
ID = "GHSA-lower"
effectiveUntil = 2999-01-02T00:00:00Z
[[IgnoredVulns]]
id = "GHSA-expired"
ignoreUntil = 2020-01-02
[[IgnoredVulns]]
id = "GHSA-zero"
effectiveUntil = 0001-01-01T00:00:00Z
[[IgnoredVulns]]
id = "GHSA-today"
ignoreUntil = TODAY
[[IgnoredVulns]]
id = "GHSA-zero-and-expired"
effectiveUntil = 0001-01-01T00:00:00Z
ignoreUntil = 2020-01-01
[[PackageOverrides]]
name = "lib"
ecosystem = "npm"
ignore = true
[[PackageOverrides]]
name = "licence-only"
license.override = ["MIT"]
S
sed -i "s/TODAY/$(date -u +%F)/" "$R/app/osv-scanner.toml"
: > "$T/sum"; out="$(list)"
check 'the summary holds the same list' "$(cat "$T/sum")" "$out"
check 'the list' "$out" '### osv-scanner: 5 exception(s) in use

| Exception | Until | Reason | File |
|---|---|---|---|
| GHSA-open | no end date | no reason | app/osv-scanner.toml |
| GHSA-dated | 2999-01-02 | not &#124; reached ::error::&lt;b> ##&#91;error] | app/osv-scanner.toml |
| GHSA-zero | no end date | no reason | app/osv-scanner.toml |
| GHSA-lower | 2999-01-02 | no reason | app/osv-scanner.toml |
| package npm lib | no end date | no reason | app/osv-scanner.toml |'
echo 'broken = [' > "$R/app/osv-scanner.toml"; list > /dev/null; check 'a settings file that cannot be read fails the step' "$([ $? != 0 ] && echo fails)" fails

# 3. the real scanner with the arguments of the workflows
if [ -n "${OSV:-}" ]; then
  P="$T/pr"; mkdir -p "$P/app"; git init -q "$P"
  echo '{"name":"x","version":"1.0.0","lockfileVersion":3,"packages":{"":{"name":"x","version":"1.0.0"},"node_modules/lodash":{"version":"4.17.15"}}}' | tee "$P/package-lock.json" > "$P/app/package-lock.json"
  ids() { (cd "$P" && "$OSV" --format=json --output="$T/$1.json" $(get "$1" dependencies) > "$T/log" 2>&1; jq '[.results[].packages[].vulnerabilities[]] | length' "$T/$1.json" 2>&1 || tail -3 "$T/log"); }
  all="$(ids pr-scan.yml)"; check 'the package has findings' "$([ "$all" -gt 0 ] && echo yes)" yes
  jq -r '.results[].packages[].vulnerabilities[].id' "$T/pr-scan.yml.json" | sort -u | sed 's/.*/[[IgnoredVulns]]\nid = "&"/' | tee "$P/osv-scanner.toml" > "$P/app/osv-scanner.toml"
  check 'pull request: an exception hides nothing' "$(ids pr-scan.yml)" "$all"
  check 'weekly: the exceptions count' "$(ids weekly-scan.yml)" 0
  rm "$P/osv-scanner.toml" "$P/app/osv-scanner.toml"; echo package-lock.json > "$P/app/.gitignore"
  check 'pull request: .gitignore hides nothing' "$(ids pr-scan.yml)" "$all"
  check 'weekly: .gitignore hides nothing' "$(ids weekly-scan.yml)" "$all"
  P="$T/none"; mkdir "$P"; git init -q "$P"; echo 'User-agent: *' > "$P/robots.txt"
  check 'pull request: a repo without dependency files' "$(ids pr-scan.yml)" 0
else echo 'skip the scanner itself: OSV is not set'; fi
[ $bad = 0 ] && echo "osv-scan self-test ok"; exit $bad
