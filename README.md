# SiteLap

Version-controlled baseline of **SiteLap Blue**, APEX Manufactured Solutions' Dataverse-based operations app (purchasing, receiving, quality, billing, document control, transmittals).

SiteLap's source of truth is **Dataverse** (solution `SiteLapCloud`), as `crf9c_/` web resources. This repo is a mirror, so changes can be reviewed, diffed and tracked. It does not deploy anything by itself.

| Path | What |
|---|---|
| `src/` | Web resources exactly as stored in Production (`crf9c_/` prefix removed) |
| `manifest.json` | Resource name -> Dataverse id, type, last modified, size, as of the baseline |
| `docs/` | Audit notes and handovers |
| `tools/` | Helper scripts |
| `CLAUDE.md` | Working rules for Claude Code |

Baseline: Production (`org809cdebc`), pulled 16 Dec 2026.
