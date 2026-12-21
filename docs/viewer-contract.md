# Home Studio viewer contract (HouseViewer v1)

Task #77, part of the [shared rendering plan](plan.md#shared-rendering-and-live-home-assistant-access). The types and the pair check are in `src/viewer/contract.ts`. Fakes for tests are in `src/viewer/fakes.ts`. Fixtures are in `test/fixtures/viewer/`, and `test/viewer-contract.test.ts` tests them. Nothing in ha-house3d was changed.

## 1. What the card depends on today

The card is `custom_components/house3d/frontend/house-3d-card.js` (about 6,700 lines, one `HTMLElement` class). Line numbers are approximate.

**What the host gives it**

| Input | Where | Used for |
|---|---|---|
| `setConfig(config)` | card 991 | `model`, `twin` URLs (default `window.HOUSE3D_HOUSE` + `/house.glb`, `/twin.json`), `version` cache-buster, about 40 options (weather, seasons, quality, decorations, view_only, layout …) |
| `set hass(hass)` | card 1062 | Each state change, at most once a frame |
| `hass.states` | 57 reads | Everything live: lamps, doors, motion, leaks, devices, power, car, `sun.sun`, weather, persons, batteries |
| `hass.config` | card 3630, 3850, 4546 | latitude and longitude for the sun and sky, currency |
| `hass.areas`, `hass.entities`, `hass.devices` | card 1961, 2315, 2479; room.js | A room's area temperature sensor, batteries by device, room sheet |
| `hass.user` | card 6520; info.js 137; edits.js | view-only, register writes (admin), edit author |
| `hass.language` / `hass.locale` | i18n.js `languageFromHass` | UI words through `tr()` |
| `hass.hassUrl` | card 3156 | Media cover pictures |
| `hass.callWS` / `hass.connection.subscribeMessage` | info.js 133-159 | Register: `house3d/get`, `house3d/set`, `house3d/subscribe` (fallback `house_register/*`), or HTTP `config.api` |
| `hass.callWS` (read) | replay.js, energy.js, dash.js, dash-tabs.js | `history/history_during_period`, `recorder/statistics_during_period`, `energy/get_prefs`, `todo/item/list` |
| `fetch(twin)`, `GLTFLoader(model)` | card 1520 | The model pair. No build check today |
| Globals | | `HOUSE3D_HOUSE`, `HOUSE3D_VERSION`, `HOUSE3D_DEVICE`, `HOUSE3D_REGISTER`; localStorage `house3d-quality`, `-graphics`, `-view:*`, `-smart` |

**What it gives back**

| Output | Where |
|---|---|
| `callService` through `_callService` (view-only gate) | card 6541: light/switch `toggle`. dash, room, dash-tabs, alarm: `lock`, `homeassistant.toggle`, `script`/`scene`, `light.turn_on` brightness, `media_player.*`, `todo.*`, `alarm_control_panel.*` |
| `hass-more-info` event | card 1436, 6567, 6666-6693 (hold, tags), attention, dash, devices, info, room |
| Navigation: `history.pushState` + `location-changed` | card 2510 (battery link), 6564 (`navigate` per entity), devices, idle |
| Register writes `house3d/set` | info.js 159 (admin only) |
| `config-changed` | editor.js 215 (Lovelace card editor) |

**Pure rendering (moves into the viewer)**: the scene parts of `house-3d-card.js` (renderer, lights, GTAO, model setup, lamps, doors, rooms glow, cutaway and see-through walls, weather, seasons, surroundings, power flow, temperature tint, labels, camera and orbit, picking); `house-3d-sky.js`; `house-3d-view.js` (start view, saved view, home); the 3D half of `house-3d-info.js` (proxies, register sizes, isolate). These modules read scene data and could move: `house-3d-grid.js`, `house-3d-plan.js` (pure `planData`, `dimGeom`), `house-3d-devices.js` and `house-3d-attention.js` (3D markers, but they need the registries).

**Dashboard UI (stays in ha-house3d)**: `house-3d-dash.js`, `house-3d-dash-tabs.js`, `house-3d-room.js` (room sheet), `house-3d-alarm.js` + `house-3d-keypad.js`, `house-3d-kiosk.js`, `house-3d-idle.js`, `house-3d-poster.js` (uses the viewer), `house-3d-replay.js` and `house-3d-energy.js` (they become state sources and figures), `house-3d-strategy.js`, `house-3d-loader.js`, `house-3d-editor.js` (Lovelace editor), the edit mode (`house-3d-edit.js`, `-edits.js`, `-gizmo.js`, `-walls.js`, `-catalog.js`, `-sketch.js`, `-export.js`: Studio replaces it, see [house3d-reuse.md](house3d-reuse.md)), the panel half of `house-3d-info.js`, the top bar, toasts, settings, view-only.

**`preview/preview.html`** builds a fake `hass` (states for every twin binding by `kind`, persons, weather, `sun.sun`, alarm, media, energy, todo) from URL parameters. It fakes `callService` by changing `states` and setting `card.hass` again. It fakes `callWS` and `connection.subscribeMessage` for the register (`window.HOUSE3D_REGISTER`), history and statistics. It also reaches into `card._ready`, `card._floors` and `card._editStore`. In v1 this is a `simulated` state source, a fake action adapter and a fake register adapter. Its tests must not use private fields. `preview/index.html` + `ha-connect.js` is a token-based live `hass`: a `live` state source in the stand-alone page.

## 2. The interface (v1)

```ts
import { mount } from 'house-viewer.js';          // ViewerModule: { apiVersion: 1, version: '1.0.0', mount }
const v = mount(el, {
  model: { glbUrl, twinUrl /* or twin */, buildId? },
  states?: StateSource,       // absent → 'offline'
  actions?: ActionAdapter,    // absent → no actions
  register?: RegisterAdapter, // absent → only the model's own data
  camera?, features?, quality?, place?: {latitude, longitude, timeZone}, language?, now?, strict?,
});
await v.ready;                // rejects ViewerError('load' | 'pair' | 'webgl')
v.on('select' | 'ready' | 'error' | 'camera' | 'request', cb) → unsub
v.getCamera(); v.setCamera({...}, {animate}); v.setFloor(key);
v.setStates(src | null); v.setActions(a | null); v.invalidate(); v.dispose();
```

- **StateSource**: `{status, snapshot(), subscribe(cb) → unsub, registry?()}`. States use HA's state object shape (`entity_id, state, attributes, last_changed`). Events are `{changed, removed, status}`. Status values: `offline`, `simulated`, `live`, `stale`, `disconnected`. A source never moves from `live` to `simulated` on its own. The viewer shows `stale` and `disconnected`, and keeps the last states visible marked as such.
- **ActionAdapter**: `{allowed: ActionSpec[], perform(action) → 'done' | 'denied' | 'timeout'}`. The viewer offers only listed actions; a tap on a lamp toggles it only if `light.toggle` is allowed for it, otherwise it selects. Nothing is retried. The card maps its view-only gate to `denied`. Studio returns `denied` until controls are enabled for the session.
- **Host requests** (`request` event): `more-info`, `navigate`, `element`. The card turns them into `hass-more-info` and `location-changed`. Studio opens its own panels.
- **Camera**: house metres (x east, y north, z up), `floor`, `target`, `distance`, `azimuth` (from north), `polar`, `mode`.
- **dispose()** releases geometries, materials, textures, render targets, the renderer and its context, observers, timers, listeners and the state, register and action subscriptions. It removes the canvas and can be called twice. Using the viewer after `dispose()` throws `disposed`.
- **Outside the viewer**: `customElements.define`, `window.customCards`, `getConfigElement`/`getStubConfig`, the strategy, the loader, the dashboard and every DOM panel. The card stays a thin custom element: config + `hass` → adapters → `mount`.

### Matching pair

`twin.json` has `build: {id, at}`. Here `id` is 12 hex digits, a SHA-1 of the normalized house (`buildId` in `src/export/twin.ts`). Since #77, `house.glb` repeats it in `asset.extras.build` (`writeHouseGlb` in `src/build.ts`, used by `home-studio build`; three's `gltf.asset.extras` keeps it). The viewer calls `checkPair(gltf.parser.json, twin, {expect: model.buildId, strict})` before it shows anything:

| Case | Result |
|---|---|
| Both have ids and they agree | ok, `match` (different `at`: a warning only) |
| The ids differ, or only the GLB has one | refused: "come from different builds; publish them together" |
| `expect` given and different | refused as stale |
| GLB without an id (Blender builds, the bundled example) | `legacy`: ok with a warning; refused when `strict` (Studio) |
| Floor roots ≠ twin floors, or GLB elements missing from the twin | refused, also for legacy pairs |

The build id hashes only the house. Register sizes and builder changes do not change it, and `at` tells those builds apart.

## 3. Versioning

- `VIEWER_API` (now 1) is the contract's major version. Removing or renaming a member, changing what it means or changing the shape of an event bumps it. A host checks `mod.apiVersion === 1` and shows a clear error otherwise.
- Additions such as a new optional option, feature, event or status are minor. They must be safe to ignore: unknown options are ignored, and hosts ignore unknown events.
- `version` is the module's semver: minor for additions, patch for fixes. `twin.json` keys may only grow. A removed key bumps the API.

## 4. Where the viewer lives (decision for #78)

- **Source**: home-studio `src/viewer/`, TypeScript next to this contract. `src/viewer/index.ts` exports `apiVersion`, `version` and `mount`. Port the scene code module by module from the card: plain JS → TS, no `shadowRoot`, no `card._x`, no `tr()` (labels take words from the host or `language`). It imports bare `three` 0.170.0 and `three/examples/jsm/*`, the same version pin as both repositories today.
- **Build**: `bun build src/viewer/index.ts --format esm --target browser --external three --outfile out/viewer/house-viewer.js` gives one ES module. `three` stays external so the card and the viewer share one copy, and Studio's bundler resolves it from `node_modules`. #78 adds this as `bun run build:viewer`.
- **ha-house3d vendors it** as it vendors three: copy to `frontend/vendor/house-viewer.js`, rewrite bare `three` imports to `./three.module.min.js` and the add-ons, and record in `vendor/README.md` the home-studio commit, the `version`, `apiVersion` and sha256. Updates are deliberate copies, never fetched at run time. The card checks `apiVersion` on import.
- **Studio** imports `src/viewer/index.ts` directly. It supplies a draft model (blob URLs from its build worker, with the twin object and the expected `buildId`, `strict: true`), a simulated or live StateSource (#79/#80; the dev server keeps the token), an ActionAdapter that is empty until controls are enabled (#82), no register (it bakes the register into the build), `place` from the house's site and request handling in its own panels.
- **The card** supplies the URLs from config (lenient), a StateSource over `hass` (`live`; `disconnected` when `hass.connection` drops; replay and simulation become sources of their own), an ActionAdapter from `hass.callService` behind view-only, a RegisterAdapter over `house3d/*`, `place` from `hass.config`, `language` from hass, and request handling as HA events. It keeps registration and all dashboard UI.

## 5. Fixtures

`test/fixtures/viewer/{bungalow,small-villa}/house.yaml` are copies of ha-house3d's public examples (17 kB and 25 kB). The built `house.glb` files are about 1.9 MB and 2.5 MB (twin.json about 32 kB and 29 kB), too large to commit. `viewerFixture(name)` in `test/fixtures/viewer/build.ts` builds them in memory at a fixed time. `bun test/fixtures/viewer/build.ts [dir]` writes them to `out/viewer-fixtures/` for browser tests. The fakes `FakeStateSource`, `FakeActionAdapter` and `entityState()` are in `src/viewer/fakes.ts`.
