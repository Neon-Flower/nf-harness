# Learned rules (nf-ux, design process)

Rules the weekly retro added from outside signals: the owner's prototype comments, problems the critic missed, critic
findings the owner overruled, UX fixes after approval.
Only process rules live here (how to design, critique, check). Design rules for an app go into that app's `PATTERNS.md`
(owner approves); a rule here never names one app's screens and never overrides an app rule or a guardrail.
Max 50. Change one rule per ID (ADD, EDIT, RETIRE); at most 3 rule changes per retro, shared with other learned-rule files. Every change is tier B (an Opus review against the evidence), because every nf-ux run reads this file. Review dates and citations: `ux-learn.cjs due`.
Cite the ID in the UX record when you apply one (`## Check` evidence or `## Critique` outcome).

Format:

```
### L-UX-001 · Short title
- Rule: what to do, specific (the mode, the check, the threshold).
- Why: evidence by reference (artifact comment link, UX.md path, PR); 2 events or 1 severe.
- Metric: review rounds per UI phase, or owner-found problems the critic missed, with its value when added.
- Added: 2026-11-27 · Review: 2026-12-11 · Status: probation
```

### L-UX-001 · Minor findings in fix work go to the backlog, not to the owner
- Rule: in a hotfix or release-fix branch (not a new feature or a phase's new screen), a critic or gate finding of severity 2 or less on any screen goes into one backlog item per app area; the UX record lists it under `## Exceptions` with approver `owner` and the link to the owner's standing-rule card. Severity 3 or 4 still stops the push and goes to the owner. Never open an owner card for a severity 0-2 finding in fix work, and never start another critic round only to clear such findings.
- Why: in fix work, several lanes went through 4 to 6 owner rounds, each round on new severity-2 findings; the owner then set the standing rule.
- Metric: owner cards for UX exceptions or findings per week, all apps .
- Added: 2026-12-04 · Review: 2026-12-18 · Status: probation
