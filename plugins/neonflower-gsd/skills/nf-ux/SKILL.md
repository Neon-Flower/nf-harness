---
name: nf-ux
disable-model-invocation: true
description: The Neon Flower UX designer process for every UI change in every app – frame, map to the app's rules, propose new patterns, design in two passes, fresh-eyes critique, build QA, record the rules, plus the quick-task/hotfix path and the milestone scorecard. Writes the one UX record (UX.md) that bin/ux-gate.cjs checks. Called by nf-ui, the verifier and nf-ship; use directly for "design X", "new screen", "is this consistent", "ux check", "ux scorecard".
argument-hint: "<mode: frame|map|propose|design|critique|check|record|quick|scorecard> [phase N | quick <id> | hotfix <date>]"
---

# nf-ux: one design process, app-specific rules

**Owner rules.** One designer process for every app. Patterns, rules and style belong to each app, because the audiences differ. Each app has ONE interactive prototype; its control panel only sets use cases and states. Light UI, not a control room: few controls, phone friendly. Never compare one app with another.

**Learned rules.** Read `lessons.md` next to this file (installed: `~/.gsd/capabilities/neonflower/skills/nf-ux/lessons.md`), rules `L-UX-NNN` about the process. Cite the ID in the UX record when you apply one. App design rules are never there: they are in the app's rules file.

## The app
Read `neonflower.ux_rules` and `neonflower.ui_paths` from the repo's `.planning/config.json` (`bash "$NF/nf-config.sh" neonflower.ux_rules`, `NF=~/.gsd/capabilities/neonflower/bin`). The rules file (`PATTERNS.md`) starts with a header: audience, devices, tone, research references, prototype link. Each rule is:

```markdown
## P-NN Name
status: stable | trial
use when: …
do: …
don't: …
example: <screen or route>
```
The gate reads ids only from `## P-NN` headings. No rules file: stop and say so; the app needs one first (owner approves it once).

## The UX record (one per change)
Phase: `{phase_dir}/{NN}-UX.md`. Quick task or hotfix: `UX.md` in its `.planning/quick/<id>/` folder. Commit it with the change; `bin/ux-gate.cjs` blocks a UI diff without it.

```markdown
---
scope: phase 48 | quick <id> | hotfix <YYYY-MM-DD>
verdict: pass | fail | none        # none = the UI diff changes nothing users see; needs reason:
reason: <only with none>
critic: pass                       # skipped only with verdict: none (no UI users see)
critic_prompt: <hash>              # last line of ux-gate.cjs --critic-prompt; proves shots and prompt are unchanged since the critique (not that a critic ran); new shots need a new critic run
prototype: synced | sync-needed    # sync-needed: quick task or hotfix only, with sync_due
sync_due: <YYYY-MM-DD: today for a quick task, the next working day for a hotfix>
---
## Frame
## Map
| screen kind | rule | closest existing screen | reuse / extend / new |
## Proposals
## Critique
| screen | heuristic or rule | severity 0-4 | evidence | outcome (fixed / exception) |
## Screens
| screen kind (as in Map) | new (shot) | existing (shot, or none for a new kind) | side | toolbar | header | action | ids |
## Flow match
| screen kind (as in Map) | reference flow | steps compared | difference | same / planned / fail |
## Prototype match                # phase with an approved prototype: one row per {NN}-PROTOTYPE.md ## States row (verifier)
| state | prototype shot | build shot | differences | same / fail |
## Check
| rule | screen | pass / fail / n.a. | evidence (file:line or screenshot) |
## Recorded
| rule | new / changed / clarified | approved_by |
## Exceptions
| rule | screen | why | approved_by |
```
`approved_by`: who, then the link to the decision card or thread where they said yes (`wojciech https://claude.ai/artifact/…`). `wojciech` for new and changed rules and for every exception; `em` is enough for a clarification (more examples, clearer words, same meaning). The gate refuses a name without a link. Exceptions and check rows match on rule (or heuristic, H1–H10) plus screen. A proposal the owner turned down: write `rejected` in it.

## Modes (a UI phase runs them in this order)

### frame
One line each under `## Frame`: who (from the rules header), the job, how often, which device. Source: `{NN}-DISCOVERY.md`, ROADMAP goal. Frequency decides patterns: a rare multi-step task with dependent steps may be a wizard; a frequent task never is.

### map
List every screen kind the change needs (list, add, create, detail, settings, edit, delete, confirm, empty, loading, error, status, permission). For each: the rule id and the closest existing screen of the same kind in this app. Reuse first; "extend" means the rule fits with a small change; "new" only when nothing fits. Before "new", ask the Polaris question: have the existing patterns been pushed as far as they go?

### propose (only for "new")
Per new element, under `## Proposals`: 2–4 references that fit THIS app's audience (the rules header lists them; links), current good practice, max 2 options described by their effect on the user, your pick, the visible control count before → after, the phone view. Add it with GOV.UK's criteria: useful, not already in the rules, usable, consistent, works in more than one place. The owner decides on the prototype review card (nf-ui step 2; the phase decisions card is already past), one batch per phase. A new pattern in a quick task or hotfix stops it: it becomes a phase.

### design (two passes, in the app's one prototype)
1. **Plan:** an ASCII wireframe per screen with the rule id on each part, the states, and the copy in the product language.
2. **Review the plan** against the rules and the Frame. Anything that is not a rule of this app or a proposal: change it, and say what you changed.
3. **Build** in the app prototype (nf-ui owns the artifact rules: same URL, states not scenes).
4. **Self-check** with screenshots at 375 and 1280 px (phone first for a phone app). Remove one control before you finish.

### critique (fresh eyes, before the owner sees it)
Start a NEW subagent (Agent tool, general-purpose, never a fork) with only: the screenshots of each changed screen, a screenshot of the closest existing screen of the same kind, the rules file, the one-line Frame. Do not send your reasoning, proposals or earlier critiques. Prompt:

> You review screens of one product for a design team. You did not design them. Audience and rules are in the attached rules file. For each screen, list problems only (no praise, no fixes): the screen, the NN/g heuristic (H1 status, H2 real-world words, H3 control and undo, H4 consistency, H5 error prevention, H6 recognition, H7 efficiency, H8 minimal design, H9 error recovery, H10 help) or the rule id it breaks, severity 0–4 (0 not a problem, 1 cosmetic, 2 minor, 3 major, 4 blocks the task; weigh how often, how bad, how lasting), and the evidence (what you see where). Compare each screen with the existing screen of the same kind: any difference in container, button placement, wording or flow is an H4 finding unless the rules allow it. Count the visible controls. Return a table.

**Flow match (every Map row marked reuse or extend).** "Reuse" is a claim about the whole flow, not one screen (a
build can show another card, skip an auto-open and hide a list while each single screen still passes the critic). For each such row, give the critic both flows
as screenshot sequences in the same steps, from the trigger to the next screen (for example: start → running → done →
what opens next → first action), from the real dev stack: the reference (the "closest existing screen" in Map) and the
new one. Add to the prompt:

> For each pair of flows, compare step by step: what opens by itself, the container, the order and number of elements,
> the main action and its label, what is shown and what is folded, the wording of status and warnings. List every
> difference. Return one row per Map row: screen kind, reference flow, steps compared, the differences, and "same" (no
> difference) or "differs".

Write its rows under `## Flow match`. A difference is `planned` only when Map (extend) or an approved proposal names it;
every other difference is `fail` and blocks until it is fixed (build again, compare again) or has an owner-approved row
under `## Exceptions` (rule `flow`, screen = the screen kind). Never mark your own row `same`: the column comes from the
critic.

**Screen pairs and the owner's five checks (every Map row, phase and quick).** The 514 critic was the building lane's own
subagent, saw the prototype with the lane's notes, and nobody put the built screen next to the running .docx screen. So:
1. On the real dev stack, shoot each changed screen and the closest existing screen of the same kind (Map column 3), in the
   same state and viewport (1280; add 375 for phone screens). Commit the shots next to the record (for example
   `screens/review-new.png`, `screens/review-existing.png`) and fill the first three `## Screens` columns. A reuse or
   extend row always needs the existing shot; a new kind of screen may write `none`.
2. Commit, then `node "$NF/ux-gate.cjs" --critic-prompt <record>`. It prints the whole prompt: the pairs, the rules file and
   the five questions. Start a NEW agent (Agent tool, general-purpose, never a fork, or a new session) and send that output
   verbatim and nothing else: no Frame, no Map, no plans, no notes, no "owner approved" hints.
3. Copy its answers into the `side`, `toolbar`, `header`, `action`, `ids` columns and its findings into `## Critique`;
   set `critic_prompt:` from the prompt's last line. The five checks: same layout side, same toolbar height, same header
   density, the same number of primary actions (at most one), no repeated identifiers. Anything but same / pass / n.a. blocks until the screen is fixed
   and shot again (new shots change the hash, so the critic runs again), or the owner approves an exception (rule = the
   column name, screen = the screen kind). Never write a check cell yourself.

Write its table under `## Critique`. Every finding of severity 2 or more gets an outcome: `fixed`, or an exception with a reason under `## Exceptions` (owner approves exceptions in the review). Severity 3–4 not fixed blocks. At most 2 rounds on the prototype and 1 round on the build, then set `critic: pass`. Quick tasks and hotfixes run the critic too; `critic: skipped` is only for `verdict: none`.

### check (rules pass; prototype at nf-ui step 3, build in the verifier)
One `## Check` row per rule × changed screen: pass / fail / n.a. with evidence. On the build, test live first (the real dev stack, not the code alone):
1. Run the main flow and every state (empty, loading, error, long content, no permission); destructive actions ask first and name the object.
2. Viewports per platform: web 375, 768, 1280; Flutter phone only; no sideways scroll, targets 44 px.
3. Build next to the approved prototype: same container, order, copy, controls. Then the flow match on the build
   (see critique): the reference flow and the new flow as screenshot sequences, compared by the critic.
4. Keyboard order, visible focus, labels; errors in text, not colour alone.
5. Tokens and design-system components only, no new hex or one-off component.
6. Console clean, copy in the product language (call Skill `design:ux-copy` for button, empty-state and error text).
Then run the critique once more on build screenshots. Set `verdict: pass` only when no fail is left (or each has an owner-approved exception).

### record (nf-ship step 1b)
Each approved new or changed pattern goes into the rules file as `## P-NN` with `status: trial` (it becomes `stable` after a release without UX findings on it). List it under `## Recorded`. Then run the gate: `node "$NF/ux-gate.cjs"` (exit 1 prints each fix).

### quick (quick tasks and prod hotfixes that touch `ui_paths`)
Frame (one line) → map → check on the build, with the screen pairs and fresh critic for every Map row and the flow match for each reuse or extend row → record if a rule was clarified → gate. No new patterns (stop, it becomes a phase). Prototype: background lanes cannot publish artifacts, so the record says `prototype: sync-needed` and the EM publishes the prototype change: for a quick task the same day, before the ready-to-merge thread (`sync_due` = today); for a prod hotfix by the next working day. The EM then sets `prototype: synced`. After `sync_due` the gate blocks the app's next UI change. A session that can publish (not a lane) updates the prototype itself and writes `synced`. A hotfix with a fail ships only with an exception the owner approves on the release card. A UI diff that users cannot see (a rename, a refactor): `verdict: none` with `reason:`.

### scorecard (once per milestone, per app)
The top 3 tasks of the app on a prod demo org (never real customer data). Run each task; the critic rates it as above. Write `reports/ux-scorecard-<app>-<YYYY-MM-DD>.md` in the app repo: task, steps, findings, severity, one score 1–5 per task. Findings of severity 2+ become backlog items (`/gsd-capture`), not owner cards. Add the two loop metrics for the milestone from `node "$NF/ux-learn.cjs" signals --days <milestone days> --repos <app>=<repo dir>`: review rounds per UI phase, and owner-found problems the critic missed.

## Rules every app's rules file must answer
When an app's rules file has no rule for one of these, propose one (mode propose) before you design that kind of screen:
- **Where settings live:** one page per object, in sections (Polaris settings template), not a tab per concern.
- **Create container by size:** dialog for 1–4 fields; side panel when the page must stay visible; a full page with steps only for 3+ dependent steps (Carbon create flows, NN/g wizards). A card never turns into a centred wizard.
- **Change an answer:** "Zmień" opens that one field and returns to the summary (GOV.UK check answers), never one whole step back.
- **Add:** one primary "Dodaj" with a menu of kinds of the same object; no disabled create buttons; the main action is not repeated in the menu (Atlassian split button, NN/g).
- **Life cycle:** what users create, they can edit and delete; delete asks for confirmation and names the object.
- **Same family, same flow:** objects of one family share one create and settings template.
- **Words:** one noun on button, heading, message and empty state ("Dodaj źródło", "Dodano 3 źródła").
- **Light:** count visible controls; more controls need a reason.

## Signals (learning loop, outside signals only)
Write one inbox line per signal, with the evidence reference (a link or a path); never your own opinion of the work. The line's text stays in the inbox for people: no command prints it, so it never reaches a prompt. The weekly retro curator gets counts and evidence references and reads the evidence at its source:
```bash
node "$NF/ux-learn.cjs" signal <kind> "<what, one line>" --app <repo name> --evidence <artifact comment link | UX.md path | PR> [--severe]
```
- `comment`: each owner prototype comment that asks for a change (nf-ui step 2, one line per comment; also each line you add under `## Decisions from review`).
- `critic-miss`: the owner names a problem that is not in `## Critique` for that screen (`--severe` when it blocks the task or breaks an app rule).
- `critic-overruled`: the owner keeps a design the critic rated 2+ (the critic was wrong, or the rule is).
- `late-fix`: a UX fix after the prototype was approved: in verify or UAT, on staging, in a hotfix. Evidence: the UX.md row or the PR.

## Report
Three lines: `Done: <modes run, verdict>`, `Decided for you: <count>`, `Needs you: <nothing | the decisions card or the exception>`.
