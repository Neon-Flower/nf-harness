---
name: nf-dashboard
disable-model-invocation: true
description: Refresh the Neon Flower phase dashboards – the local .claude/visuals/gsd-dashboard.html and this lane on the remote "GSD lanes" Artifact. Use for "show the dashboard", "where are we", and after discuss, each execute wave, verify and ship.
---

# Refresh the dashboards

Run from the project root. Be quick: this is bookkeeping, not a task. Do not describe the dashboard content in chat.

## 1. Local file
```bash
R="${HOME}/.gsd/capabilities/neonflower/bin/render-dashboard.cjs"
[ -f "$R" ] || R="${CLAUDE_PLUGIN_ROOT}/bin/render-dashboard.cjs"
node "$R" --cwd "$PWD"
```

## 2. Remote lane (skip silently if any step is unavailable)
1. `URL=$(node ~/.claude/gsd-core/bin/gsd-tools.cjs config-get neonflower.remote_dashboard 2>/dev/null | tr -d '"')`. Empty → stop here.
2. Write this lane's rows: `node "$R" --cwd "$PWD" --lane-json "$(mktemp -d)"`. It prints `{"lane": "<id>", "file": "<path>"}`.
3. Upload the file: Artifact tool, `url` = `$URL`, `asset: true`, `file_path` = that path. Keep the returned `/_blob/<id>`.
4. Load `ArtifactData` with ToolSearch if needed. `get` collection `datasets`, doc `<lane id>`.
   - Found: `update` it with `if_version` = its version and `data` = `{"source": {"kind": "file", "url": "<new /_blob/…>", "name": "<lane id>.json", "format": "json"}, "updated": {"at": "<now ISO>", "by": "Claude (neonflower-gsd)"}}`. Then delete the previous file: Artifact tool `action: "delete"`, `url`, `path` = the old blob id (the 32 characters after `/_blob/` of the url you just replaced).
   - Not found: `set` it with `title` (short lane name), `description` ("GSD state of <project> <workstream>, written by GSD sessions after each step. Not live: the data is in .planning on Wojciech's computer."), the `source` and `updated` above, and `fixed: true`. Then say once: "New lane <id> is stored but not on the GSD lanes page yet – ask Claude to add it to the page's lane list."
5. After a successful step 4: `node "$R" --cwd "$PWD" --mark-published`. This records the published state, so the Stop hook stops asking until the lane changes again.
6. A refused write (not signed in, no Artifact tools in this session): say so in one line and continue the workflow. Never retry in a loop.

The Stop hook asks for step 2 by itself when the lane state changed since the last publish (at most once per 10 minutes per worktree). Then do only step 2 and stop.

## Output
One line: `.claude/visuals/gsd-dashboard.html` (and `+ GSD lanes` when step 2 ran).
