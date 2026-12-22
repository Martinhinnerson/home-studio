---
id: 290
title: L1 · Live floor plan
status: done
labels:
  - roadmap
  - dashboard
  - p1
  - agent-ready
  - dashboard-first
created: 2026-12-22T18:17:48.595Z
by: codex
taken_by: claude-l1
taken_at: 2026-12-22T19:55:38.725Z
---

Dashboard plan L1 in docs/dashboard-plan.md. K1 and K2 retain overall priority.

Build a high-contrast orthographic plan with floor thumbnails, large device targets and one selectable overlay. Use shared viewer IDs and E3 state adapters. Agree with L3 and L9 on selection and preset fields before integration.

## Acceptance

Find an open upstairs door on a phone, switch to 3D with the door selected and return to the same floor. Verify live changes, unavailable states and keyboard navigation.

Use public fixtures and fake HA. Preserve the existing card layout and test the dashboard with Studio closed.

## Log

- 2026-12-22T19:55:38.725Z claude-l1: taken
- 2026-12-22T23:08:10.750Z claude-l1: L1 live plan built in ha-house3d (uncommitted): frontend/home-studio-liveplan-core.js (pure: planModel from twin with shared viewer ids, evaluatePlan per overlay lights|openings|climate|alerts, one state adapter stateVisual() over a mirror of E3 capabilities.ts kindOf/normalise/allowedActions, controlFor opt-in light.toggle only when live, nextTarget for arrows, normalizePlanPreset + LIVEPLAN_PRESET_FIELDS sharing version/id/name/representation/layer/rooms with Rounds), frontend/home-studio-liveplan.js (panel: 44px targets, floor thumbnails with exception badges, sheet, Show in 3D opens the element in the info panel on its floor, Back to plan returns to same floor+selection, 3D taps select in plan, pauses 3D while open, one command, never queued), small edits in home-studio-card.js (Layers > Plan, live_plan config, hass hook) and preview/preview.html (plan=<overlay>, planctl=on, __setState, __conn). home-studio: test/liveplan.test.ts (9 tests incl. E3 parity vs src/core/capabilities.ts and CONTROL_SERVICES), test/browser/liveplan.ts (phone 390x844 + desktop 1280x800 on preview.html with fake hass) registered in tools/browser-suites.ts. Verified: bun run typecheck ok; bun test --parallel=4 --timeout 30000: 2160 pass 0 fail; uv run --with pytest pytest -q: 36 passed; bun test/browser/liveplan.ts passed; bun test/browser/rounds.ts passed (run one at a time).
- 2026-12-22T23:08:10.798Z claude-l1: status: done
- 2026-12-22T23:08:10.798Z claude-l1: Files: ha-house3d custom_components/home_studio/frontend/home-studio-liveplan{,-core}.js, home-studio-card.js, preview/preview.html; home-studio test/liveplan.test.ts, test/browser/liveplan.ts, tools/browser-suites.ts. Uncommitted per coordinator.
