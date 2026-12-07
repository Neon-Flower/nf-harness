# nf-harness

One public source for the Claude Code plugin and the CI checks that product repos share, so local runs and GitHub Actions use the same code in any GitHub org.

| Part | Path |
|---|---|
| Plugin `neonflower-gsd` (GSD capability) | `plugins/neonflower-gsd/` – see its [README](plugins/neonflower-gsd/README.md) |
| Marketplace | `.claude-plugin/marketplace.json` (name `nf-harness`) |
| Reusable workflows | `.github/workflows/ux-gate.yml`, `pr-scan.yml`, `weekly-scan.yml` (all `workflow_call`) |
| Security templates | `templates/dependabot.yml`, `zizmor.yml`, `security.yml`, `security-checklist.md` |

## Install the plugin

```bash
claude plugin marketplace add Neon-Flower/nf-harness
claude plugin install neonflower-gsd@nf-harness
```

## Use the workflows

Pin to a tag, never to a branch:

```yaml
jobs:
  ux-gate:
    permissions: { contents: read, pull-requests: read }
    uses: Neon-Flower/nf-harness/.github/workflows/ux-gate.yml@v1
    with:
      ui_paths: '["src/ui/"]'
      ux_rules: design/PATTERNS.md
```

Security scans: copy `templates/security.yml` to `.github/workflows/security.yml`, and `templates/zizmor.yml` to `.github/zizmor.yml`.

## Versions

`v1` moves with compatible fixes. A breaking change to a workflow input or a config key gets `v2`.
