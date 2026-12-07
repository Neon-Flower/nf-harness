## Neon Flower gap budget (neonflower capability, `neonflower.gap_rounds`, default 1)

After verification, count the gap-closure rounds already executed in this phase: `rounds_executed` = 1 if any `*-PLAN.md` with `gap_closure: true` has a matching `*-SUMMARY.md`, plus 1 for each further `re_verification` entry in `{NN}-VERIFICATION.md` that followed a `gaps_found` status.

**If gaps remain** (VERIFICATION status `gaps_found`, or UAT gaps of any severity) **and `rounds_executed >= gap_rounds`:**
- Do not suggest `/gsd-plan-phase N --gaps` and do not spawn the planner.
- Present one decision card with exactly these options, described by consequence (user effect, time, risk, undo cost):
  - **A) One more round (recommended while any defect is left)** – gap-closure plans for all remaining gaps, grouped by root cause.
  - **B) Ship with known gaps** – add `overrides:` entries to the `{NN}-VERIFICATION.md` frontmatter as in `gsd-core/references/verification-overrides.md` (`must_have`, `reason`, `accepted_by: wojciech`, `accepted_at`). Each gap becomes a roadmap item with an owner and a phase, never a loose follow-up. Never recommend B for a defect.
  - **C) Cut scope** – mark the related success criterion as descoped in `ROADMAP.md` and remove the half-built part.
  Give one recommendation with confidence. Use AskUserQuestion when available; otherwise wait for the reply. Recommend A unless a further round cannot fix the gap (external blocker) – then say so.
- Record the pick in `{phase_dir}/{NN}-GAP-DECISION.md` with frontmatter `decision: ship | round | cut`, `round: <rounds_executed + 1>`, `decided_by: wojciech`, `decided_at: <ISO timestamp>`, and a short body. Append one line to `docs/decisions.md`. The plan:post tripwire blocks a further round until this file exists.

**If `rounds_executed < gap_rounds`:** continue as the workflow describes and plan all gaps, minor and cosmetic included (fix-now policy).
