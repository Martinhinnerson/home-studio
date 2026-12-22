---
id: 278
title: K1 · Full Home Assistant access in standalone Studio
status: open
labels:
  - roadmap
  - ha
  - p0
  - agent-ready
  - ha-first
created: 2026-12-22T18:06:48.459Z
by: codex
---

Product roadmap K1 · docs/product-roadmap.md

Start now in src/ha. Extend the existing HA client and server-side credentials with a typed snapshot and capability report. Cover states, floors, areas, labels, devices, entities, services, history, statistics, automation metadata and camera availability as supported. Keep device writes on the existing opt-in path and share action definitions with E3.

## Acceptance

Connect to stock fake HA without an App or custom integration. Verify initial snapshot, live change, reduced permissions, expired credentials and reconnect. Missing capabilities explain why. Offline editing still works and observations issue no service calls.

Use public fixtures and fake HA for automated tests. Keep credentials server-side and live state outside the editable project.

## Log

