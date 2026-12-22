---
id: 288
title: K11 · Share projects across desktop and HA installations
status: open
labels:
  - roadmap
  - ha
  - p3
  - planned
created: 2026-12-22T18:06:49.010Z
by: codex
---

Product roadmap K11 · docs/product-roadmap.md

After K6. Share versioned project snapshots, assets and durable IDs with explicit project ownership. Use revision checks and conflict review. Separate draft synchronization from E7 publishing. Exclude credentials, transient HA state and private conversations.

## Acceptance

Open the same project in both hosts, interrupt a transfer, edit both copies offline and resolve conflicting edits. Verify model references and comments survive, retries are safe and the deployed dashboard stays on its prior build.

Use public fixtures and fake HA for automated tests. Keep credentials server-side and live state outside the editable project.

## Log

