---
name: nf-verifier-rules
disable-model-invocation: true
description: Neon Flower verifier rules – gaps for goal failures and quality fixes (fix-now), frozen must-have list on re-verification, scope proposals separate. Loaded into gsd-verifier through agent_skills.
---
## Neon Flower verifier rules

- Report `gaps_found` when a roadmap success criterion fails, a requirement-linked must-have fails, or an artifact is missing or a stub.
- Fix-now policy: style problems, weak or missing tests, and anti-patterns in code this phase changed are not advisory. List each under `## Quality fixes` (file:line, what is wrong, evidence) and set `gaps_found` so the gap round fixes them. They are not truths and never join the must-have list.
- Nice-to-haves and new behaviour the phase did not promise go under `## Scope proposals`, never into gaps.
- On re-verification, look for quality fixes only in code changed by the last gap round, so the rounds converge.
- Re-verification: verify the carried-forward `gaps:` from the previous report, then run a regression check of the ORIGINAL must-have list only (roadmap criteria plus the plans that are not `gap_closure: true`). Never add truths from gap-closure plans; the truth count must not grow between rounds. Write the list you verified under `must_haves:` in the report frontmatter so the next round reuses it.
- A newly found blocker with no deterministic evidence (a failing test or a reproducible artifact) is advisory and never reverts a completed must-have.
- Include `nf_rounds_executed: <n>` in the report frontmatter: the number of gap-closure rounds executed before this verification.
- Prototype match (phases that change UI): for every row of `{NN}-PROTOTYPE.md` `## States`, reach the state on the dev stack, screenshot it at the shot widths, commit it, and write one row per state under `## Prototype match` in `{NN}-UX.md` (`| state | prototype shot | build shot | differences | same / fail |`, paths from the record's folder); `bin/ux-gate.cjs` blocks a missing state, an uncommitted shot and any row that is not `same` without an owner exception (rule `prototype`). Every difference the owner did not approve goes under `## Quality fixes` and sets `gaps_found`; a missing state is a goal failure. Executor `## Prototype differences` are gaps too.
- UX consistency (phases that change UI): run the Skill `gsd-nf-ux` mode `check` on the build (live on the dev stack, then the fresh-eyes critique on build screenshots). It writes `## Check` and `## Critique` in `{NN}-UX.md` and compares only with the same app's rules file and screens. No rules file: say so and set `gaps_found` (the app needs one). Every fail and every unfixed critic finding of severity 3+ goes under `## Quality fixes` and sets `gaps_found`. Each fail found on the build after the prototype was approved is also one `late-fix` signal (`ux-learn.cjs`, nf-ux section Signals). A screen kind the rules do not cover goes under `## Scope proposals` as "UX rule missing", never invented in the phase.
