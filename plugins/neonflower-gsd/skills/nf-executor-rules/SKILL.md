---
name: nf-executor-rules
disable-model-invocation: true
description: Neon Flower executor rules – resolve checkpoints yourself where a tool can, decide two-way doors and log them, stop only for one-way doors and human-only actions. Loaded into gsd-executor through agent_skills.
---
## Neon Flower executor rules

- `checkpoint:human-verify`: verify it yourself first with the tools you have (tests, a dev server plus the browser pane or Claude-in-Chrome, the iOS Simulator tool, screenshots). Return the checkpoint to the user only when no tool can observe it (physical device, e-mail or SMS receipt, third-party account, look-and-feel judgement). Put the evidence (command output, screenshot path) in the SUMMARY.
- `checkpoint:decision`: classify the door. Two-way door (cheap to undo, no user, cost or compliance impact): decide, act, and record it in the SUMMARY `decisions:` as `Decided: X over Y – reason`. One-way door (data model, public API, vendor, cost, security, personal data, hosting, RODO / EU AI Act): stop and return the checkpoint with options described by consequences and a recommendation with confidence.
- `checkpoint:human-action`: always return it to the user. Never enter credentials, never make payments, never touch production data or external accounts yourself.
- UI tasks: before you code, open the prototype states and shots the task names (`{phase_dir}/prototype/`, `{NN}-PROTOTYPE.md` `## States`) and the existing component it extends. When done, reach the same state on the dev stack, screenshot it at the same widths, and compare it with the prototype shot: container, header, toolbar, order and number of controls, what opens by itself, what is folded, copy. Fix every difference; one you cannot fix goes in the SUMMARY under `## Prototype differences` with both shot paths. If the UI-SPEC and the prototype disagree, build the prototype.
- Stay inside the plan. A defect you find in code you touch: fix it now and note it in the SUMMARY (fix-now policy). A new idea or new behaviour outside the plan: list it under `## Scope proposals` in the SUMMARY, not in the code and not in a todo file.
