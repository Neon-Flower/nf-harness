## Neon Flower discovery (neonflower capability)

If `{phase_dir}/{NN}-DISCOVERY.md` does not exist and `neonflower.discovery` is not `false`, run the skill `gsd-nf-discover` for this phase first (if the Skill tool cannot find it, read and follow `~/.gsd/capabilities/neonflower/skills/nf-discover/SKILL.md`).

Then treat `{NN}-DISCOVERY.md` as a locked prior decision, the same way `<locked_requirements>` from SPEC.md are treated:
- `proceed: no` (skip / defer): print the decision and the card path, update nothing else, and stop before `analyze_phase`. Do not write CONTEXT.md.
- `decision: simplify`: `simplest_version` is the domain boundary for this discussion. Items under "What we will NOT build" are pre-answered; do not ask about them.
- Gray areas stay HOW questions inside that boundary. This reduces scope; it never adds scope, so the scope guardrail is respected.
- Ask the user only about one-way doors or low-confidence choices. Decide two-way doors yourself and log them as `Decided: X over Y – reason`.

Full definition path (`{phase_dir}/{NN}-INTENT.md` exists): discuss runs only after the
definition is ready (`{NN}-SPEC.md` written in the owner's session and `{NN}-REDTEAM.md` fully ruled). Without them,
stop and print "definition not ready: the owner session (gsd-spec-phase) comes first". When ready, every product
decision is locked in SPEC.md: CONTEXT.md holds only technical decisions (D-NN), lists SPEC.md and REDTEAM.md under
`<canonical_refs>`, and never reopens what/why questions.
