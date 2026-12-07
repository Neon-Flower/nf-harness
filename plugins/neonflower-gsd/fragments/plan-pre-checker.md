## Neon Flower proportionality check (neonflower capability)

Report as WARNING:
- a `gap_closure: true` plan whose tasks are not traceable to an entry in `{NN}-VERIFICATION.md` `gaps:` or to a blocker/major issue in `{NN}-UAT.md`;
- more than 3 gap-closure plans in one round;
- a gap plan that introduces new `must_haves`;
- a plan that goes beyond `{NN}-DISCOVERY.md` `simplest_version` when that file exists.
Do not fail a plan for being small.
