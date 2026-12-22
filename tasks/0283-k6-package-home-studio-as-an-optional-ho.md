---
id: 283
title: K6 · Package Home Studio as an optional Home Assistant App
status: open
labels:
  - roadmap
  - ha
  - p3
  - planned
created: 2026-12-22T18:06:48.714Z
by: codex
---

Product roadmap K6 · docs/product-roadmap.md

After standalone acceptance and K4 capability negotiation. Package the same Studio build with ingress, Supervisor authentication, persistent projects and backup/restore. Keep a single viewer and graph implementation. Document installation and resource requirements.

## Acceptance

Install on a disposable HA OS instance, open from the sidebar, reconnect after restart and restore a project. Check memory and CPU during a build. Verify the standalone build works without Supervisor.

Use public fixtures and fake HA for automated tests. Keep credentials server-side and live state outside the editable project.

## Log

