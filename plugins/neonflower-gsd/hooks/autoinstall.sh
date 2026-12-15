#!/usr/bin/env bash
# Installs (or refreshes) the bundled GSD capability at global scope when the bundle or the GSD version changed.
# Stages the capability's skills into the runtime skills dir the way gsd-core's own surface restage does
# (gsd-<stem>/SKILL.md + .gsd-capability-skill marker), so a later /gsd-surface or /gsd-update can prune them.
set -u
ROOT="${CLAUDE_PLUGIN_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
CFG="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
GSD_HOME="${GSD_HOME:-$HOME}"
TOOLS="$CFG/gsd-core/bin/gsd-tools.cjs"
CAP_ID="neonflower"
[ -f "$ROOT/capability.json" ] && [ -f "$TOOLS" ] || exit 0
command -v node >/dev/null 2>&1 || exit 0
if command -v shasum >/dev/null 2>&1; then H=(shasum -a 256); else H=(sha256sum); fi
hash_bundle() {
  { (cd "$ROOT" && find capability.json fragments skills bin -type f 2>/dev/null | LC_ALL=C sort | while IFS= read -r f; do "${H[@]}" "$f"; done); cat "$CFG/gsd-core/VERSION" 2>/dev/null; } | "${H[@]}" | awk '{print $1}'
}
STATE="$GSD_HOME/.gsd/capability-auto-install-$CAP_ID.hash"
NEW="$(hash_bundle)"; OLD=""; [ -r "$STATE" ] && OLD="$(cat "$STATE")"
# The plugin's own skills carry disable-model-invocation, so the model lists each nf skill once (as gsd-nf-*, the name
# GSD agent_skills and the callers use). Staged and installed copies must not carry it: a gsd-core restage copies the installed one.
FLAG='^disable-model-invocation: true$'
CAP="$GSD_HOME/.gsd/capabilities/$CAP_ID"
flagged() { for f in "$CAP"/skills/*/SKILL.md "$CFG"/skills/gsd-nf-*/SKILL.md; do [ -L "$(dirname "$f")" ] && continue; grep -q "$FLAG" "$f" 2>/dev/null && return 0; done; return 1; }
if [ "$NEW" = "$OLD" ] && [ -f "$CAP/capability.json" ] && ! flagged; then exit 0; fi
if [ -f "$GSD_HOME/.gsd/capabilities/$CAP_ID/capability.json" ]; then
  node "$TOOLS" capability remove "$CAP_ID" --scope global >/dev/null 2>&1 || true
fi
OUT="$(node "$TOOLS" capability install "$ROOT" --scope global --yes 2>&1)" || { echo "neonflower-gsd: capability install failed: $(printf '%s' "$OUT" | tail -3)" >&2; exit 0; }
for f in "$CAP"/skills/*/SKILL.md; do [ -f "$f" ] && grep -q "$FLAG" "$f" && { grep -v "$FLAG" "$f" > "$f.tmp" && mv "$f.tmp" "$f"; }; done
# shortcut: stage skills ourselves (gsd-core stages third-party skills only during a surface restage), upgrade when gsd-tools gains a restage command
for d in "$ROOT"/skills/*/; do
  stem="$(basename "$d")"; dest="$CFG/skills/gsd-$stem"
  [ -f "$d/SKILL.md" ] || continue
  [ -L "$dest" ] && continue
  mkdir -p "$dest" && grep -v "$FLAG" "$d/SKILL.md" > "$dest/SKILL.md" && printf '%s\n' "$CAP_ID" > "$dest/.gsd-capability-skill"
done
mkdir -p "$(dirname "$STATE")" && printf '%s\n' "$NEW" > "$STATE"
echo "neonflower-gsd: GSD capability '$CAP_ID' installed/refreshed (gsd-core $(cat "$CFG/gsd-core/VERSION" 2>/dev/null))."
