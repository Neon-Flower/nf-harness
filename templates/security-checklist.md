# Security checklist – repo rules

Copy to `<repo>/.planning/security-checklist.md`. The `nf-review` security reviewer checks every rule
here in addition to the generic rules in `plugins/neonflower-gsd/skills/nf-review/security-checklist.md`.
Write rules for this repo only: its stack, tenant model and data classes. Keep each rule one line and checkable.
Never describe an open weakness here if the repo is public.

## Tenant and user isolation
- Every storage, search, cache and queue key takes the tenant from the verified session. A foreign ID answers like a missing ID.

## Data classes
- <which personal or special-category data the app holds, and where it may and may not go>

## Platform rules
- <database row rules, storage rules, IAM: deny by default, no public access, region>

## Integrations
- <webhooks, third-party scripts, AI providers: what they may receive>
