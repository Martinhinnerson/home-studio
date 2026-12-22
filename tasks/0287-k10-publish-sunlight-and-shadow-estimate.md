---
id: 287
title: K10 · Publish sunlight and shadow estimates to HA
status: open
labels:
  - roadmap
  - ha
  - p2
  - planned
created: 2026-12-22T18:06:48.906Z
by: codex
---

Product roadmap K10 · docs/product-roadmap.md

After H6 and K8. Derive window and terrace exposure from the project location, orientation, time and modelled obstructions. Export selected estimates with calculation timestamp and validity. Define how values refresh while Studio is closed.

## Acceptance

Test shaded and exposed windows, night, seasonal changes, missing location and stale geometry. Cross-check results against H6. Mark unavailable estimates explicitly and keep location out of public artifacts.

Use public fixtures and fake HA for automated tests. Keep credentials server-side and live state outside the editable project.

## Log

