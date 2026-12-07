## Neon Flower planning discipline (neonflower capability)

**Gap-closure planning** (`--gaps`, plans with `gap_closure: true`):
- Plan every gap in the report, whatever its severity: goal failures, defects (blocker to cosmetic) and the verifier's `## Quality fixes`. Fix-now policy: nothing that is a defect goes to a todo file. New ideas and new behaviour are not gaps: leave them out (they are scope proposals for the user).
- Group by root cause; batch all minor and cosmetic items into one polish plan. A gap plan fixes; it does not extend scope. Add no `must_haves` beyond the gap it closes, and never turn a code-review finding into a feature during a gap round.
- If `{NN}-GAP-DECISION.md` exists with `decision: ship` or `decision: cut`, plan nothing and report that the phase is decided.

**Normal planning:** if `{NN}-DISCOVERY.md` has `proceed: no` (skip / defer), plan nothing and report the decision. Otherwise, when `{NN}-DISCOVERY.md` exists, plan only its `simplest_version`; everything under "What we will not build" is out of scope. Prefer the smallest plan set that meets the success criteria.
