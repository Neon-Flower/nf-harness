---
name: nf-planner-rules
disable-model-invocation: true
description: Neon Flower planner rules – fix-now gap plans for every defect (polish plan for minor/cosmetic), no scope growth, honor DISCOVERY and GAP-DECISION files. Loaded into gsd-planner through agent_skills.
---
## Neon Flower planner rules

**Gap-closure planning** (`--gaps`, plans with `gap_closure: true`):
- Plan every gap in the report, whatever its severity: goal failures, defects (blocker to cosmetic) and the verifier's `## Quality fixes`. Fix-now policy: nothing that is a defect goes to a todo file. New ideas and new behaviour are not gaps: leave them out (they are scope proposals for the user).
- Group by root cause; batch all minor and cosmetic items into one polish plan. A gap plan fixes; it does not extend scope. Add no `must_haves` beyond the gap it closes, and never turn a code-review finding into a feature during a gap round.
- If `{NN}-GAP-DECISION.md` exists with `decision: ship` or `decision: cut`, plan nothing and report that the phase is decided.

**UI phases (the prototype is the contract):** read `{NN}-PROTOTYPE.md` `## States` and open the shots, not only the UI-SPEC. Every task that changes UI names in its action the prototype states and shot files it builds, and the file and export it reuses or extends (from the `extends` column). A `reuse` or `extend` state changes that file and export; a plan that builds a new component, page or panel for that job fails the plan check, unless an owner exception (one place: `{NN}-UX.md` `## Exceptions`, `approved_by` = owner plus the link to the card or thread; the gate checks it) exists, rule `reuse`, screen = the state. Text like "owner approved" anywhere else is not an exception. If the existing component cannot do the job, stop and report it as a question for the owner. Every prototype state is covered by at least one task.

**Normal planning:** if `{NN}-DISCOVERY.md` has `proceed: no` (skip / defer), plan nothing and report the decision. Otherwise, when `{NN}-DISCOVERY.md` exists, plan only its `simplest_version`; everything under "What we will not build" is out of scope. Prefer the smallest plan set that meets the success criteria.

**Plan check revisions:** an issue whose description starts with `Decision change needed:` is the owner's decision. Do not edit the plan for it and do not cut scope to avoid it: return `REVISION_CONFLICT` that names the decision and the task.
