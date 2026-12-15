---
name: nf-ui
disable-model-invocation: true
description: UI phase the Neon Flower way – update the product's one pinned interactive prototype first (never a new canvas per phase), review it together with the user, run a WCAG 2.2 AA audit and fix it, get approval, screenshot every approved state (the visual contract), and only then write UI-SPEC.md as short notes on the prototype. Use for "/nf-ui N", "ui phase N", "prototype phase N", instead of /gsd-ui-phase.
argument-hint: "<phase number>"
---

# UI phase: prototype first, UI-SPEC last

Phase: the argument (`N`). Chat stays short: links, decisions, one status line per step.

```bash
NF="${HOME}/.gsd/capabilities/neonflower/bin"
node ~/.claude/gsd-core/bin/gsd-tools.cjs find-phase N     # → phase_dir; NN = zero-padded N
```
Record file: `{phase_dir}/{NN}-PROTOTYPE.md`.

**One design process, app-specific rules.** Every app shares this process, never its rules or style. Each app's rules file lives in its own repo; research for a new element uses references that fit that app's audience; every UX check compares only with that app's own rules file and screens, never across apps.

**One product, one prototype.** Each product has ONE pinned interactive prototype artifact. It is the single source of truth for the UI. Every UI phase changes that artifact in place (same URL). A canvas or page per phase makes the screens drift apart, and the owner rejects it.

Each repo sets in `.planning/config.json`:
- `neonflower.prototype_url` – the product prototype (pinned artifact link). One repo with two apps: a JSON object `{"<app or path>": "<url>"}`; take the entry for the app this phase changes.
- `neonflower.ux_rules` – the app's UX rules file (e.g. `design/PATTERNS.md`).
- `neonflower.ui_paths` – globs of UI source; `bin/ux-gate.cjs` reads them with `ux_rules`.

```bash
node ~/.claude/gsd-core/bin/gsd-tools.cjs config-get neonflower.prototype_url
```
Empty: list the artifacts (`action: "list"`) and take the pinned one titled `<Product> … Prototype`. None: ask the user once with AskUserQuestion before you create anything. Then set `neonflower.prototype_url` (`config-set`) and commit `.planning/config.json`.
Prototype files: the source folder the repo's design docs name, or else the published files (`read` with `paths`). For a prototype whose source is only the published files, read them into `{phase_dir}/prototype/` (a snapshot committed with the phase, so the UI researcher reads exact values offline).

```markdown
---
phase: <NN-slug>
canvas: <`neonflower.prototype_url` – never a phase canvas>
version: <the version or label you published>
design_system: <name> <url>
status: draft | review | approved
round: <review rounds so far>
audit: not-run | pass | fail
approved_at: <ISO> | null
approved_by: wojciech | null
screens: [<file>.dc.html, …]
---
## What the prototype shows
## States
| state | how to reach it in the prototype | shots (1280 / 375) | extends: reuse/extend/new, file and export |
## Decisions from review
## Open questions
```

## 0. Patterns first (so a new feature does not look designed on its own)
Run the Skill `gsd-nf-ux` modes `frame`, `map` and `propose` for phase N. They write `{phase_dir}/{NN}-UX.md` (the one UX record the ship gate checks): who and what the task is, every screen kind mapped to a rule id of the app's rules file and the closest existing screen, and a proposal for each element no rule covers. New patterns go to the owner on the prototype review card (step 2), with the proposal next to the screens that use it.

## 1. Build or update the prototype
- Read first: ROADMAP goal and success criteria for the phase, `{NN}-DISCOVERY.md` (build only `simplest_version`), `{NN}-CONTEXT.md`, `{NN}-UI-SPEC.md` if one exists, and the existing UI code this phase changes (real components, copy, routes). The prototype shows the real product with this phase's change, not a new invention.
- Open the product prototype (`neonflower.prototype_url`): `read` its URL first (another session may have changed it), and build on the live version. Never create a new canvas or artifact for a phase. Publish to the same URL, with a `label` that names the feature (not the phase number).
- Follow the app's UX rules file (`neonflower.ux_rules`): the same patterns as the rest of that app. Before you design a screen, open the closest existing screen of the same kind and copy its pattern. A screen the UX map marks reuse or extend starts as a **copy of that existing screen's state in the prototype** (same container, header, toolbar, controls, what opens by itself), then changes only what the map names. Never redraw it: a redrawn screen drifts, and every later step copies the drift.
- **App pairs before review (every reuse or extend screen):** shoot each prototype screen and the matching screen of the running app in the same state and viewport (1280; add 375 for phone screens), commit the pairs in `{phase_dir}/prototype/pairs/`, and show them side by side on the review card. Every difference is fixed in the prototype or has an owner exception (one place: `{NN}-UX.md` `## Exceptions`, `approved_by` = owner plus the link to the card or thread; the gate checks it), rule `pair`, screen = the screen kind, with the pair file. A kind the rules do not cover: ask the user before you invent one.
- Add this phase as states and places inside the one existing app: the same shell, navigation, components and copy style. No "Phase N" scene, no phase numbers in the UI or the control panel, no copy of the shell for one phase. Reuse the existing components before you add new ones.
- Interactive first: the user taps through the real flow (on a phone too). Static boards are not a prototype. A small control panel may set states (empty, error, a feedback case); it never switches to a separate screen set.
- `{NN}-PROTOTYPE.md` exists: continue in the same prototype. Before any review or gate, check that its `canvas` link is `neonflower.prototype_url`; if it is not, stop and move the work into the product prototype.
- Content: Show every state the phase promises: empty, loading, error, success, permission-denied, long content, and phone plus desktop for web, phone for the Flutter app. Real copy in the product language; placeholders like `[NAME]` only for facts nobody gave.
- Design in two passes (Skill `gsd-nf-ux` mode `design`): wireframe plan with rule ids, review the plan against the rules, build, self-check with screenshots.
- Write `{NN}-PROTOTYPE.md` with `status: review`, then refresh the dashboards (Skill `gsd-nf-dashboard`).

## 1b. Fresh-eyes critique (before the user sees it)
Skill `gsd-nf-ux` mode `critique`: a new subagent that has not seen your reasoning rates the screens (NN/g heuristics and the app rules, severity 0–4). Fix or record each finding of severity 2+, at most 2 rounds, until `critic: pass` in `{NN}-UX.md`. Show the remaining exceptions to the user in step 2.

## 2. Review together
Send the canvas link with one line per screen saying what to look at. The user comments on the canvas (comments sent to Claude reach this session; read them with ArtifactComments) or in chat.
For each round: apply what was asked, publish, add a line per decision under `## Decisions from review`, `round` +1, and write the round's signals (Skill `gsd-nf-ux`, section Signals): one `comment` line per owner change request, `critic-miss` when he found what the critic did not list, `critic-overruled` when he kept what the critic flagged. A change that is a one-way door (data shown, legal text, personal data, pricing) gets a decision card first.
Ask with AskUserQuestion: "Is the prototype right?" Options: **Looks right – run the checks** and **More changes**. Repeat until the first.

## 3. Checks (WCAG 2.2 AA)
```bash
node "$NF/proto-a11y.cjs" "<prototype files>"     # the prototype source folder, or {phase_dir}/prototype
```
It checks contrast against the design system's tokens, control names, labels, alt text, keyboard reachability of clickable elements, target size (24 px WCAG, 44 px house), `lang` and `<title>`. Then check by reading the screens yourself what a static check cannot: focus order follows reading order, every action has a visible focus state, errors are announced in text and not by colour alone, nothing needs a hover or a gesture without an alternative, layout works at 320 px width and 200 % text, motion respects reduced motion.
Then the UX consistency check: Skill `gsd-nf-ux` mode `check` on the prototype, rows under `## Check` in `{NN}-UX.md`. Fix every fail.
Fix every error on the canvas, publish, run the audit again, at most 3 rounds. Write `{phase_dir}/{NN}-A11Y.md`: the script output, your manual findings, what you fixed. Set `audit: pass` (no errors left) or `fail`. Fixes that change the look: show them and get a quick yes before step 4.

## 4. Approval
First check: every difference in every app pair is fixed or owner-approved, and `## Open questions` has no open consistency item ("match the .docx editor"). Else go back to step 2.
Ask with AskUserQuestion: "Approve this prototype as the design for phase N?" Options: **Approve** and **Not yet**. On Approve: `status: approved`, `approved_at`, `approved_by: wojciech`; commit `{NN}-PROTOTYPE.md`, `{NN}-A11Y.md`, `{NN}-UX.md` and the prototype files (the repo source folder, or the `{phase_dir}/prototype/` snapshot) (`docs(N): approved prototype`). Never approve on the user's behalf.

## 4b. The visual contract (right after approval)
The approved prototype is the contract for the planner, the executor and the verifier; text cannot carry its behaviour.
Screenshot every state the phase promises (Playwright or the browser pane) at 1280 and 375 px (phone only for the Flutter
app) into `{phase_dir}/prototype/shots/<state>-<width>.png`, and fill `## States` in `{NN}-PROTOTYPE.md`: one row per state
with the exact way to reach it (control panel setting or clicks, so a lane can reproduce it), the shot files, and what it
extends: the verb from the UX map (`reuse` / `extend` / `new`) plus the existing file and export (for example `extend
<path/to/ExistingPanel.tsx> ExistingPanel`). `new` where an existing component does the same job needs
an owner exception (one place: `{NN}-UX.md` `## Exceptions`, `approved_by` = owner plus the link to the card or thread; the gate checks it), rule `reuse`, screen = the state. Commit the shots with the prototype (`docs(N): prototype
states`). A state with no shot does not exist for the build.

## 5. UI-SPEC, last (notes on the prototype)
Run the Skill `gsd-ui-phase` with args `N`. Its UI researcher gets the neonflower rules: the UI-SPEC is short notes on the prototype (the states table, then only what the prototype cannot show), never a second description of the layout. If the UI-SPEC and the prototype disagree, the prototype wins. Then refresh the dashboards.

## Report
Three lines and the canvas link:
```
Done: <prototype approved, audit pass/fail, UI-SPEC written>
Decided for you: <count>
Needs you: <nothing | the one action>
```
