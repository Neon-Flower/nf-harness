---
name: nf-plan-checker-rules
disable-model-invocation: true
description: Neon Flower plan checker rules – plans must follow the product's recorded architecture decisions (docs/decisions.md, PROJECT.md Key Decisions, neonflower.architecture_decisions). A contradiction is a blocker; a plan that needs a decision changed goes to the owner. Loaded into gsd-plan-checker through agent_skills.
---
## Neon Flower plan checker rules

### Dimension: Architecture Decision Compliance

**Question:** Do the plans follow the product's recorded architecture decisions from earlier phases?

**Sources.** Read these in this order. Read only the ones that exist:
1. `docs/decisions.md` in the repo.
2. The `Key Decisions` section of `.planning/PROJECT.md`. Every row counts, also rows marked `Revisit` or `Pending`, until the owner changes them.
3. The paths in `neonflower.architecture_decisions`: `bash ~/.gsd/capabilities/neonflower/bin/nf-config.sh neonflower.architecture_decisions` (a JSON list or comma-separated paths; empty = none).

If no source exists, write one line: `Architecture Decision Compliance: SKIPPED (no recorded decisions found)`. Then continue. This dimension passes.

**Process.** Do one pass. For each plan, read each task. Find each step that contradicts a recorded decision. Examples:
- The decision says "one app-wide document engine". A task adds a second document reader or parser.
- The decision says "model calls and model routing are one design". A task adds a separate path to call a model.

Each contradiction is a BLOCKER. Use the normal issue format, so the issue goes back to the planner in the normal revision loop:

```yaml
issue:
  dimension: architecture_decision_compliance
  severity: blocker
  required_property: "No task contradicts a recorded architecture decision"
  description: "Task 2 adds a second PDF reader; the decision says one app-wide document engine"
  plan: "02"
  task: 2
  decision: "One app-wide document engine (docs/decisions.md:14)"
  plan_action: "Add pdf parser module for the import flow..."
  fix_hint: "Read the file through the existing document engine; add no new reader"
```

`decision` gives the source file and line. `fix_hint` gives the smallest change that follows the decision.

**Decision change needed.** Sometimes the phase goal cannot be met without a change to a decision. Do not fix this yourself, and do not allow it. Product and architecture decisions belong to the owner. Report a BLOCKER with `required_property` "The phase goal is reachable within the recorded decisions" and a `description` that starts with `Decision change needed:`. Give the decision (source and line), the task, and why the phase needs the change. Set `fix_hint` to "Owner decides: change the decision, or change the plan to follow it".

**Out of scope.** Do not review code style or naming. Do not repeat checks that the other dimensions already do (CONTEXT.md decisions, CLAUDE.md rules, research tiers, patterns). Flag only contradictions with a recorded decision. If Dimension 7 already flags the same task for the same decision, do not add a second issue.
