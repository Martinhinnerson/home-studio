---
id: 88
title: Import and maintain our house as the primary internal Home Studio test project
status: open
labels:
  - agent-ready
  - ha
  - testing
created: 2026-12-21T16:39:46.764Z
by: codex
---

Integrate the owner house already stored in the sibling home project into the local Home Studio workflow. Open it from an explicit local configuration with its model folder and optional library replacements from #86. Keep one canonical house document and provide a repeatable refresh for private internal testing across Home Studio and the House3D dashboard. Reconcile Home Assistant entities and areas through the existing connection. Report missing, renamed, unavailable and newly discovered entities. Review proposed binding changes before applying them and preserve geometry, comments, stable IDs and custom bindings. Use the real house as the primary local integration and regression case for editor, builder, preview and live dashboard workflows. Use public or synthetic fixtures in CI. Keep house files, entities, credentials, screenshots and generated artifacts out of tracked fixtures. Verify the local house opens with all models, builds a matching GLB and twin, and loads in the offline dashboard preview. Document refresh, local smoke tests and rollback. Publishing remains a separate operation.

## Log

