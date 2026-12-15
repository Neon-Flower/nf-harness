---
name: nf-redteam
disable-model-invocation: true
description: Critical PM review of a phase definition (full definition path) – one pass in a fresh session, what is solid plus at most 5 kill-assumptions as questions for the owner, never a rewrite. Writes NN-REDTEAM.md for the owner's ruling. Use for "/gsd-nf-redteam N", "red-team the spec", "critical review of phase N".
---

# Red-team of a phase definition (Neon Flower)

You review `{NN}-SPEC.md`, which the owner wrote with an AI in an interactive session. You did
not take part in that session: that is the point. The owner rules on what you find; you change nothing in SPEC.md.
Evidence behind the format (internal research): a second review round adds
almost nothing; AI critics over-flag (precision 0.13–0.50) unless they have project context; verdicts weaken human
judgment, questions keep it working.

## 1. Read (all of it, before you write)
- `{phase_dir}/{NN}-SPEC.md` (the definition), `{NN}-INTENT.md` (the owner's own lines, written first),
  `{NN}-DISCOVERY.md` (research, four risks, real samples).
- `.planning/PROJECT.md`, `.planning/REQUIREMENTS.md`, `docs/decisions.md` if present (settled one-way doors: do not reopen).
- The two latest `*-SPEC.md` or `*-CONTEXT.md` of other phases (what the product already promises).

## 2. Look for (in this order)
1. Contradictions: SPEC vs INTENT (above all INTENT's kill condition and never-do), SPEC vs earlier phases or decisions.
2. Kill-assumptions: things SPEC takes for granted that would make the phase worthless or harmful if false
   (users, data, legal and personal data, cost, the real samples in DISCOVERY).
3. Missing negative paths: a requirement whose only examples are happy paths.
4. Untestable lines: an Acceptance that a verifier cannot mark pass or fail.
Do not report style, wording or nice-to-haves. "Nothing material" is a valid result.

## 3. Write `{phase_dir}/{NN}-REDTEAM.md`
At most 5 items, ranked by impact. Each item cites a SPEC section. Ask; do not rewrite.
```markdown
# Phase <N>: red-team of the definition
Reviewed: <date>, model <model>, SPEC ambiguity <score>.

## What is solid
- <2–4 lines: what the definition gets right, so the owner knows what not to reopen>

### R-1: <the assumption or gap, one line>
- SPEC: <section / requirement>
- Fails if: <the observable condition that would prove it wrong>
- Cheapest test: <the cheapest way to find out before or during build>
- Question for the owner: <one question; no recommended answer>
- Ruling: (owner: accept | reject | defer – one line why)

### R-2: ...

Accepted risk: (owner, one sentence: the main risk you accept and why)
```
Leave every `Ruling:` and the `Accepted risk:` line exactly as above: the owner fills them in the definition session,
and the definition gate refuses "ready" until they are filled. Commit and push the file.

## 4. Chat output
Two lines: the file path, then `<n> items; top: <R-1 in a few words>`.
