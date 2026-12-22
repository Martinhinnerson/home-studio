---
id: 241
title: Shared device capability catalogue
status: done
labels:
  - roadmap
  - twin
  - planned
  - p3
created: 2026-12-22T17:54:46.168Z
by: codex
taken_by: claude-e3
taken_at: 2026-12-22T19:55:38.764Z
---

Product roadmap E3 in docs/product-roadmap.md. Inventory viewer support and define state, action and fallback contracts. Verify light, contact, cover and climate parity first. Expand to locks, appliances, garage doors, vacuum routes, charging, solar, irrigation, leaks and presence.

Use the shared acceptance checks for this track. Deliver the first independently testable slice and track remaining scope before closing.

## Log

- 2026-12-22T19:55:38.764Z claude-e3: taken
- 2026-12-22T19:57:29.156Z claude-e3: First slice done: src/core/capabilities.ts (light, contact, cover, climate) + test/capabilities.test.ts. Remaining kinds: lock, garage door (cover/garage_door class), appliances (running/screen/speaker/heatpump), vacuum routes, charger, solar, irrigation, leak, presence, weather. Parity gaps: viewer has no cover support; no climate current_temperature (temps via sensors); unavailable contact draws closed; stale is only a connection badge. Registered CONTROL_SERVICES = light only; cover/climate actions wanted but unregistered.
- 2026-12-22T19:57:29.193Z claude-e3: status: done
- 2026-12-22T19:57:29.193Z claude-e3: First slice: src/core/capabilities.ts + test/capabilities.test.ts (light, contact, cover, climate; parity table; remaining kinds in task log)
