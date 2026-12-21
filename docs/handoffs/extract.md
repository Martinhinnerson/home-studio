# #78 extract the viewer (claude-extract) — complete, uncommitted
- Result: card's renderer → src/viewer/ (core.ts = card's scene methods moved verbatim, @ts-nocheck; host.ts forwarding +
  BareHost + dispose; host-names.ts; index.ts typed mount; i18n/sky/view ports). `bun run build:viewer`,
  `bun run test:viewer`, tools/viewer/vendor.ts. Contract 1.1 additions: `action` event, `statusBadge`; one select on a
  refused tap; door taps change nothing without the card as host (#81's asks). Version 1.1.0.
- Decision (viewer-contract.md section 6): panels keep `card._x`; the card is the viewer's `host` (extension point,
  not v1); Studio uses only v1.
- ha-house3d (uncommitted): frontend/house-3d-card.js (host: mount + HassStates/action/register adapters),
  frontend/vendor/house-viewer.js (new), frontend/vendor/README.md, preview/preview.html (hass.simulated).
- Verified: typecheck; bun test 1478 pass; test/browser/viewer.ts (both fixtures, events, actions, pair, 20 mounts:
  geometries/textures 0, context lost, subscriptions 1→0); ha-house3d unittest 72 OK; JS syntax of 47 modules (Bun
  parser; check-js.sh needs node). Before/after: 12/12 shots within 7/255 (scratchpad/extract/{before,after}).
- Races in both the old and the new code (not fixed): _windowSpill caches [] if it runs before the info panel has
  its elements; preview.html's cam= poll can lose to the start framing. The harness waits for the info panel.
- After the lead commits home-studio: re-run vendor.ts so ha-house3d's README names the commit (now "e567a7f + uncommitted").
