## Neon Flower UAT policy (neonflower capability)

Read `neonflower.autonomy_level` (default `doors`) and `neonflower.uat_tools` (default `auto`) from `.planning/config.json`.
With `ask-all`, skip this section and run UAT as the workflow describes. Otherwise:

1. **Run each test yourself first.** Before presenting a test to the user, try to observe it with a tool:
   - web app: the built-in browser pane (`preview_start` on the project's dev server), or Claude-in-Chrome for logged-in flows;
   - Flutter / iOS: the iOS Simulator tool (build, launch, screenshot, tap, type);
   - desktop app: computer-use.
   `neonflower.uat_tools` narrows the list; `auto` means pick by project type.
   Record every attempt in `{phase_dir}/{NN}-UAT-AUTO.md`: test name, tool, one-line observation, screenshot path when taken, result `pass | issue | needs-human`.
   A test is `needs-human` only when no tool can observe it: a physical device, an e-mail or SMS receipt, a third-party account, or a look-and-feel judgement.
2. **Never perform** a payment, deletion of real data, entry of personal data, anything that touches production or an external account, or any one-way-door change. Those tests are `needs-human`.
3. **Fix-now triage (quality first, minimal backlog).** Every defect goes to `## Gaps` with its severity: `blocker`, `major`, `minor` and `cosmetic` alike. A defect is behaviour or look that is wrong against what the phase promised, the UI-SPEC or the prototype. Never record a defect as a deferred follow-up.
   A request to change the design or to add behaviour that the phase did not promise is not a defect: it is a **scope proposal**. List it under `## Scope proposals` in the UAT file and raise it in the end-of-UAT decision card ("add to the roadmap now" or "drop"). Do not write it to `.planning/todos/deferred-followups.md`.
4. **Ask once, at the end, in one batch:** the `needs-human` tests and any one-way-door decision. With `autonomy_level: none`, defer `needs-human` tests to the backlog instead of asking. Use the decision-card format (`DECISION / WHY NOW / A) B) / UNDO COST / I RECOMMEND`) and AskUserQuestion when available.
5. **Final chat message = three lines**: `Done:`, `Decided for you:`, `Needs you:`, then the dashboard path `.claude/visuals/gsd-dashboard.html`.
