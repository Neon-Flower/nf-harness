# neonflower-gsd

A Claude Code plugin that is also a GSD capability. It changes GSD (OpenGSD `@opengsd/gsd-core` ≥ 1.16) without editing any GSD file, so `/gsd-update` stays safe.

| What | How it works |
|---|---|
| **Gap budget** | One automatic gap-closure round per phase (`neonflower.gap_rounds`). After that, a decision card: ship with overrides / one more round / cut scope. A `plan:post` gate blocks a second round until `<NN>-GAP-DECISION.md` exists. Fix-now policy: every defect (blocker to cosmetic) and every verifier quality fix is planned in the phase; only new scope leaves the phase, as a scope proposal for the owner. The card recommends one more round while any defect is left. |
| **Verifier / planner / executor rules** | Skills `nf-verifier-rules`, `nf-planner-rules`, `nf-executor-rules`, loaded through `agent_skills` in `.planning/config.json` and again through a `SubagentStart` hook. |
| **Architecture decisions in the plan check** | Skill `nf-plan-checker-rules` adds one dimension to `gsd-plan-checker` (loaded through `agent_skills` and a `SubagentStart` hook): each plan step that contradicts a recorded decision (`docs/decisions.md`, the `Key Decisions` section of `.planning/PROJECT.md`, `neonflower.architecture_decisions`) is a blocker with the decision source and line and the smallest change that follows it, so it goes back to the planner in the normal revision loop. A plan that needs a decision changed is flagged `Decision change needed` for the owner. No sources = one SKIPPED line. |
| **Discovery** | `nf-discover` runs at `discuss:pre`: build / simplify / skip / defer from user value, prior art, simplest version and effort. Writes `<NN>-DISCOVERY.md` and `.claude/visuals/discovery-<NN>.html`. Asks only on one-way doors or low confidence. `proceed: no` blocks planning. |
| **Full definition path** | For new concepts and one-way doors. The owner writes `<NN>-INTENT.md` first; `nf-discover` then researches deeper and ends in ranked open questions (no draft spec); the owner and an AI run `gsd-spec-phase` interactively (`<NN>-SPEC.md`); `nf-redteam` (Opus, fresh session) writes `<NN>-REDTEAM.md` with at most 5 kill-assumptions as questions; the owner rules each and writes one accepted-risk sentence. A definition gate (outside this plugin) then releases planning. `discuss:pre` waits for it and keeps CONTEXT.md technical. |
| **Phase dashboard** | `bin/render-dashboard.cjs` writes `.claude/visuals/gsd-dashboard.html` (tabs Discover / Plan / Execute / Verify, "Needs you" box, gap-budget meter). Refreshed by hooks on every `.planning/` write and at the end of each turn; the page reloads itself every 15–60 s. |
| **Remote dashboard** | The "GSD lanes" Artifact (`neonflower.remote_dashboard`) shows every project and workstream on one page, on any device. After discuss, each execute wave, verify and ship, `nf-dashboard` uploads that lane's rows (`render-dashboard.cjs --lane-json`). The `Stop` hook keeps it fresh: when a session ends a turn and the lane's GSD state differs from the last published state, it asks that session once to publish (at most once per 10 minutes per worktree; the marker `nf-remote-dashboard.json` lives in the worktree's git dir). A new lane must be added to the page's lane list by asking Claude. |
| **Autonomous UAT** | `verify:pre` fragment: run every test yourself first (browser pane, Claude-in-Chrome, iOS Simulator, computer-use), ask once at the end, report `Done / Decided for you / Needs you`. |
| **Prototype first** | `/gsd-nf-ui N` replaces `/gsd-ui-phase N`: adds the phase to the product's one pinned interactive prototype (same URL, no canvas per phase), reviews it with you, runs a WCAG 2.2 AA audit (`bin/proto-a11y.cjs` plus a manual pass) and fixes it, asks for approval, shows each reused or extended prototype screen next to the running app's screen (an open consistency item blocks approval), screenshots every approved state with the file and export it extends (the visual contract the planner, executor and verifier build and check against), and only then writes UI-SPEC.md as short notes on the prototype (if they disagree, the prototype wins). The UI researcher refuses to write a UI-SPEC without an approved prototype (`neonflower.prototype_first`). |
| **UX pipeline** | Skill `nf-ux`: one designer process for every app, rules per app (`neonflower.ux_rules`, a `PATTERNS.md` with `## P-NN` rules). Modes frame → map → propose → two-pass design → fresh-eyes critique (a new subagent, NN/g heuristics, severity 0–4) → check (prototype, then the live build) → record, plus `quick` (quick tasks, hotfixes) and a milestone `scorecard`. All write one record per change, `{NN}-UX.md` or `.planning/quick/<id>/UX.md`. `bin/ux-gate.cjs` blocks a diff that touches `neonflower.ui_paths` without a complete record, a Map row without a committed pair of screenshots (new and closest existing screen), shots or prompt changed since the critique (`critic_prompt` hash from `ux-gate.cjs --critic-prompt`; it proves the inputs are unchanged, not that a critic ran), a failed owner check (layout side, toolbar height, header density, the same number of primary actions (at most one), repeated identifiers), with an approved prototype state that has no committed build shot next to the prototype shot (or differs from it without an owner exception), with an unknown rule id, a reuse or extend Map row without a flow match (or with a difference nobody planned), a rule change without the right approver (owner for new and changed rules, EM for clarifications) or an overdue hotfix prototype sync. It runs in `ship-checks.sh`, and a pinned copy runs in the product repos' pre-push hook and CI. |
| **Design learning loop** | `bin/ux-learn.cjs` keeps one inbox line per outside signal (`~/.neonflower-em/ux-inbox.jsonl`; its text is never printed, so it never reaches a prompt; the retro gets counts and evidence links per app): the owner's prototype comments, problems the critic missed, critic findings he overruled, UX fixes after approval. A weekly retro (a fresh curator) turns them into rule proposals for one app's `PATTERNS.md` (owner approves), `L-UX-NNN` process rules in `skills/nf-ux/lessons.md` (tier B, at most 3 rule changes per retro, review dates by `ux-learn.cjs due`), and critic replay cases (kept outside this public repo, they hold product screens). Metrics: review rounds per UI phase, owner-found problems the critic missed. |
| **Ship pipeline** | `/nf-ship N` ships every repo the phase touched (this repo plus `neonflower.linked_repos`, found by `bin/phase-repos.sh` from `phase-N` branches and `(N-…)` commit scopes). Per repo: docs (update the pages under `neonflower.docs_paths` for each change users can see, write `<NN>-DOCS.md`, `bin/docs-gate.sh` blocks the PR when source changed but no doc did and no row says why) → simplify → one pass: every check (code review, security review, UX gate, and the EM's live check and realistic cases when it runs them) in parallel on one commit, one sorted finding list, one fix round, then the fix diff only (`nf-review`, more than 5 fix rounds in one loop needs an owner card) → local checks (`neonflower.check_commands`, mirroring PR CI) → `/gsd-ship` opens the PR → watch CI and fix until green (max 3 rounds) → asks you whether to merge. A `ship:pre` gate blocks plain `/gsd-ship` unless the checks passed on the current commit (`bin/ship-checks.sh` marks it inside `.git`). |
| **Review before push** | No push and no PR without a code review AND a security review of the exact commit, for phases, quick tasks and hotfixes alike. Skill `nf-review` (owner rule 2026-12-16, one pass): on one commit, in parallel, the `code-review` skill (`high --max-findings all`) and the security review of the whole change (the `security-review` skill plus a fresh subagent against `skills/nf-review/security-checklist.md` (generic rules) plus the repo's `.planning/security-checklist.md`); every finding goes into one sorted list, classed blocking or minor. Blocking findings are fixed by pattern (every place with the same mistake, plus a test) in one fix round, minor ones in the same commit or the backlog; then a fresh subagent gets the findings and the fix diff and checks only whether each is fixed and whether the fix added a critical, high or security problem (old code is not reviewed again; after this check only those block). Every blocking finding is fixed; more than 5 fix rounds in one loop needs an owner decision card (a round with 0 findings ends a loop, so new work on a reviewed branch starts a new one). Each round is logged with its base (`review-gate.cjs round`), and `record` writes `<git common dir>/nf-reviews/<sha>.json` only when the code rounds chain from the merge base to the commit and the security rounds chain from the full review to it (a code fix after the security review needs only a code review and a security-fix re-check of its diff). A `PreToolUse` hook (`bin/review-gate.cjs`) refuses `git push`, `gh pr create` and `gh pr ready` in repos with `.planning/config.json` when the commit has no record, and its message tells the session to run `nf-review` – so quick tasks and hotfixes get the reviews at their push without changing GSD. A record for an older commit does not count. It checks every commit a push would send (named refspecs, `--all`/`--mirror` branches, the current branch of a bare push) and fails closed: a push or PR it cannot read (a wrapper like `bash -c`, `eval` or `xargs`, a subshell or substitution, a variable refspec, `push.default=matching`, a `remote.*.push` refspec, a push alias, `--head owner:branch`, a PR head not in the clone) is refused with "say the push plainly". It follows `cd`, `pushd`, `git -C`, `--git-dir` and `GIT_DIR`, reads `bash|sh|zsh -c` and `eval` strings and heredocs fed to a shell as commands, treats heredocs fed to `cat`, `tee` or `git commit -F` and quoted prose (commit messages, PR bodies) as data, and refuses a push named in a heredoc or quoted string fed to anything else (`ssh`, `python`, `xargs`). Git alias chains are followed up to 5 steps. Exception: a diff of only docs `.md` and `.planning/` files (`.md`, `.json` state except any `config.json`, screenshots) passes with `review-gate.cjs docs-only` (records "docs-only, no review"), and docs-only commits after a recorded commit pass with that record (compared with the recorded commit, not the base; a merge of the base branch adds nothing, a conflict resolution in it needs review; `review-gate.cjs fix-diff --from <rev>` prints the fix diff without base changes); renames count both paths, and every non-`.md` file (also under `.planning/`) and prompt files (`SKILL.md`, `CLAUDE*.md` such as `CLAUDE.local.md`, `AGENTS.md`, `GEMINI.md`, any `security-checklist.md`, files under `.claude/` and `.github/`, `.md` files under `agents/`, `commands/`, `skills/`, `hooks/`, `fragments/`, `templates/`, `prompts/`, `rules/`, `workflows/`, `references/`, files that a prompt file imports with `@path`, and the paths in the repo's `neonflower.review_prompt_paths`) need both reviews. Tags (in every form) and branch deletions are not gated. |

## Install (once per machine)

```bash
claude plugin marketplace add Neon-Flower/nf-harness
claude plugin install neonflower-gsd@nf-harness
```

The next session start runs `hooks/autoinstall.sh`. It installs the capability into `~/.gsd/capabilities/neonflower/` and stages the skills as `~/.claude/skills/gsd-nf-*`. It re-runs only when the bundle or the GSD version changes, or when a staged or installed copy carries `disable-model-invocation` (a gsd-core restage copied it). The plugin's own `skills/*/SKILL.md` carry `disable-model-invocation: true`, so each nf skill is listed to the model once, as `gsd-nf-*` (the name GSD `agent_skills` and the callers use); the staged and installed copies drop that line.

Per project, merge a profile into `.planning/config.json` (adds keys, never removes; `--dry-run` to preview):

```bash
node ~/.gsd/capabilities/neonflower/bin/apply-profile.cjs ~/.gsd/capabilities/neonflower/profiles/config.web.json .
```

Use `config.flutter.json` for Flutter apps (UAT through the iOS Simulator).

Optional, clip the GSD command list (keeps the 30 commands that cover 98 % of real use):

```bash
cp ~/.gsd/capabilities/neonflower/profiles/gsd-surface.json ~/.claude/.gsd-surface.json
```

Then run `/gsd-surface profile full` once to restage.

## Config keys (`.planning/config.json`)

| Key | Default | Meaning |
|---|---|---|
| `neonflower.gap_rounds` | 1 | Automatic gap rounds before the decision card. The tripwire gate always enforces 1. |
| `neonflower.gap_tripwire` | true | Block a second gap round without `<NN>-GAP-DECISION.md`. |
| `neonflower.discovery` | true | Run discovery before discuss. |
| `neonflower.dashboard` | true | Render the dashboard at `verify:post`. |
| `neonflower.autonomy_level` | doors | `ask-all`, `doors` (ask only on one-way doors), `none`. |
| `neonflower.remote_dashboard` | "" | Link of the GSD lanes Artifact; empty = local dashboard only. |
| `neonflower.check_commands` | "" | Local ship checks; empty = `build_command && test_command`. |
| `neonflower.docs_paths` | `README.md,docs/` | Per repo: docs nf-ship keeps current (JSON list or comma-separated). Example: `["apps/docs/src/content/docs/", "CHANGELOG.md"]`. |
| `neonflower.linked_repos` | "" | Other repos a phase also changes, comma-separated paths. |
| `neonflower.prototype_first` | true | UI-SPEC only after an approved prototype. |
| `neonflower.ui_paths` | "" | Per repo: globs of UI source; a diff touching them needs a UX record. Example: `["apps/admin/src/", "packages/design-system/src/"]`. |
| `neonflower.prototype_url` | "" | Per repo: link of the product's one pinned prototype artifact (`nf-ui`). Two apps in one repo: a JSON object `{"<app or path>": "<url>"}`. Empty = `nf-ui` finds or asks for it once, then sets it. |
| `neonflower.approvers` | `wojciech,owner` | Per repo: names whose `approved_by` (name plus a link) counts as the owner in UX records (`bin/ux-gate.cjs`). JSON list or comma-separated. |
| `neonflower.architecture_decisions` | "" | Per repo: more files of recorded architecture decisions for the plan check, after `docs/decisions.md` and the `Key Decisions` of `.planning/PROJECT.md`. JSON list or comma-separated. |
| `neonflower.ux_rules` | "" | Per repo: the app's UX rules file (`packages/design-system/PATTERNS.md`, `design/PATTERNS.md`). |
| `neonflower.ship_gate` | true | Block `/gsd-ship` until local checks passed on this commit. |
| `neonflower.review_gate` | true | Refuse `git push`, `gh pr create`, `gh pr ready` until both reviews are recorded for the commit (`nf-review`). |
| `neonflower.review_prompt_paths` | [] | Per repo: more paths (folders or files) that agents load as prompts; a change there needs both reviews, never docs-only. JSON list or comma-separated. |
| `neonflower.uat_tools` | auto | `auto`, `browser`, `chrome`, `ios-sim`, `computer-use`. |

## Develop

```bash
node bin/render-dashboard.cjs --self-test
bash bin/phase-repos.test.sh
bash bin/plan-gates.test.sh   # both plan:post gates on GSD 1.24.0 and 1.26.0 (npm, about 1 min)
bash bin/docs-gate.test.sh
bash bin/review-gate.test.sh            # about 1 min
bash bin/review-gate-commands.test.sh   # which commands it reads, a few seconds
bash hooks/autoinstall.test.sh
node bin/proto-a11y.cjs --self-test
node bin/ux-gate.cjs --self-test
node bin/ux-learn.cjs --self-test
node bin/render-dashboard.cjs --cwd <project> [--phase N] [--json]
CLAUDE_PLUGIN_ROOT=$PWD bash hooks/autoinstall.sh    # reinstall the capability from this checkout
node ~/.claude/gsd-core/bin/gsd-tools.cjs loop render-hooks verify:pre --raw   # see what GSD injects
```

Bump `version` in `.claude-plugin/plugin.json` and `capability.json` together. Product repos run `bin/ux-gate.cjs` in CI through the reusable workflow `.github/workflows/ux-gate.yml` of this repo (pinned to a tag); a pre-push hook that runs a copy needs that copy refreshed when the script changes.

UX gate rollout per app: ONE product PR that adds the rules file (`PATTERNS.md`), `neonflower.ui_paths` and `neonflower.ux_rules`, the pinned gate, the `check-fast.sh` step and the CI workflow together. `ui_paths` without the rules file blocks every UI change.

## After every `/gsd-update` (upstream release checklist)

1. `node ~/.claude/gsd-core/bin/gsd-tools.cjs capability list` shows `neonflower` with `status: active`. If not, start a new session (autoinstall re-runs on a new GSD version).
2. `gsd-tools loop render-hooks <point> --raw` for `discuss:pre`, `plan:pre`, `plan:post`, `verify:pre`, `verify:post`, `ship:pre` lists the neonflower entries.
3. `grep -c render-hooks ~/.claude/gsd-core/workflows/{discuss-phase,plan-phase,verify-work,ship}.md` is above 0 for each file.
4. Read the CHANGELOG entries for the verifier, verify-work and gap closure. If upstream now does part of the gap budget or browser UAT (issue open-gsd/gsd-core#3858), remove our text instead of fighting it.
5. `/gsd-surface profile full` and `node bin/render-dashboard.cjs --self-test`.
6. Put our `effort:` lines back: the update writes the GSD defaults (executor and verifier high, planner xhigh, plan-checker low). Before the update:

   ```bash
   B="$HOME/gsd-agents-before"; mkdir "$B" && cp -a ~/.claude/agents/gsd-*.md "$B/"
   ```

   After the update and step 5 (an agent without an `effort:` line before gets none):

   ```bash
   B="$HOME/gsd-agents-before"
   for f in "$B"/gsd-*.md; do t="$HOME/.claude/agents/$(basename "$f")"; [ -f "$t" ] || continue
     E="$(sed -n '2,/^---$/{/^effort:/p;}' "$f")" awk 'NR==1{print;next} !d&&/^effort:/{next} !d&&/^---$/{if(ENVIRON["E"]!="")print ENVIRON["E"];d=1} {print}' "$t" > "$t.new" && mv "$t.new" "$t"
   done
   diff <(cd "$B" && grep -H '^effort:' gsd-*.md) <(cd ~/.claude/agents && grep -H '^effort:' $(ls "$B")) && echo "effort lines are back" && rm -r "$B"
   ```

## Known limits

- `plan:pre` gates run only inside GSD's UI-spec branch, so both gates sit at `plan:post`: they stop the run after the planner wrote the plans, before execution.
- The review gate trusts the local `origin/<base>` ref, and each round's `--findings` count is what the session reports. A new round 1 starts a new chain and resets the 5-fix-round count; a rebase needs round 1 again.
- The review gate is a guard against mistakes, not a security control. Branch rules and the merge review stay the control.
- The review gate sees commands of the Bash tool only: a push inside a script file, or from a plain terminal, is not checked. The record is a local file the session writes: it says the session ran the reviews, and a session could forge it; it cannot prove a reviewer found everything.
- The review gate fails safe on some harmless commands in gated repos: quoted text that names a push and goes to a command that could run it (`python -c "...git push..."`, `npm run x -- "git push"`, `ssh`) is refused, and so is a push whose folder is in a variable (`cd $DIR && git push`). Say the push plainly instead.
- `/gsd-ship` (1.16) runs only gates before the PR and only steps after it, so the ship flow is a wrapper skill, not injected text.
- Contributions at `execute:wave:*` never reach the executor or verifier subagent in GSD 1.16; the rules reach them through `agent_skills` and the `SubagentStart` hook instead.
- Old VERIFICATION reports carry no round counter, so the dashboard shows "≥1" for phases verified before this plugin.
- Whether the desktop preview honours the page's auto-refresh is not verified; reload by hand if it does not.
