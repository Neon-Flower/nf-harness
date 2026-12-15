---
name: nf-ui-rules
disable-model-invocation: true
description: Neon Flower UI researcher rules – the approved prototype is the contract; UI-SPEC is short notes on it (states, shots, what the prototype cannot show), never a second description of the layout; block without an approved prototype. Injected into gsd-ui-researcher.
---
## Neon Flower UI rules (the prototype is the contract)

1. Look for `{phase_dir}/{NN}-PROTOTYPE.md`.
2. **Missing, or `status` is not `approved`:** unless `bash ~/.gsd/capabilities/neonflower/bin/nf-config.sh neonflower.prototype_first` prints `false`, write nothing and return `## UI-SPEC BLOCKED` with the reason: "No approved prototype for phase N. Run /gsd-nf-ui N: it builds the prototype, reviews it with the user, audits it, and then writes the UI-SPEC."
3. **Approved, but `## States` is empty or a listed shot file is missing:** return `## UI-SPEC BLOCKED`: "The approved prototype has no state screenshots. Run /gsd-nf-ui N step 4b."
4. **Approved with states:** the prototype and its shots are the design. A text spec drops behaviour (tab rules per viewport, selection after an action, small animations, truncation), so the UI-SPEC does not restate the layout. Write only:
   - `Design source` at the top: the canvas link, the approval date, the snapshot folder, and the line "If this file and the prototype disagree, the prototype wins."
   - `States`: the `## States` table from `{NN}-PROTOTYPE.md` as is (state, how to reach it, shots, extends with file and export), plus the app rule id each state follows (`neonflower.ux_rules`; ids like P-01). A state with no id is a new pattern: it must be in `{NN}-UX.md` `## Proposals` and approved, else block.
   - `Behaviour the shots cannot show`, per screen and per width the prototype shows (per platform: web e.g. 375, 768, 1280; Flutter phone only), read from the prototype source (`{phase_dir}/prototype/`): what opens by itself; what shows, hides or collapses at each width; what is selected or focused after each action; which buttons are icon-only and which have a label; where text truncates (lines or width, and where the full text shows); keyboard order; animation. A value the prototype does not show: ask, never guess.
   - `Not in the prototype`: data rules, error causes and their copy, limits, empty and edge cases, accessibility from `{NN}-A11Y.md`, design tokens by name for anything new (`ds/*/tokens.css` or `tokens.json`).
   Copy, spacing, sizes and layout are read from the prototype and the shots, never retyped.
5. Ask the user only what the prototype and the upstream files leave open. Do not reopen decisions listed under `## Decisions from review`. Anything the prototype shows that the phase did not promise goes under deferred ideas, not into the contract.
