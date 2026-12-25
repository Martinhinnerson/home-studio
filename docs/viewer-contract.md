# Home Studio viewer contract (HouseViewer v1)

Task #77, part of the [shared rendering plan](plan.md#shared-rendering-and-live-home-assistant-access). The types and the pair check are in `src/viewer/contract.ts`. Fakes for tests are in `src/viewer/fakes.ts`. Fixtures are in `test/fixtures/viewer/`, and `test/viewer-contract.test.ts` tests them. Nothing in ha-house3d was changed.

## 1. What the card depends on today

The card is `custom_components/house3d/frontend/house-3d-card.js` (since #204 `custom_components/home_studio/frontend/home-studio-card.js`; about 6,700 lines, one `HTMLElement` class). Line numbers are approximate.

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
| `hass.callWS` / `hass.connection.subscribeMessage` | info.js 133-159 | Register: `house3d/get`, `house3d/set`, `house3d/subscribe` (since #204 `home_studio/*` first; fallback `house_register/*`), or HTTP `config.api` |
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

### Sloping ground: `site.terrain` (#159)

A house with `site.terrain` adds `site.terrain` to twin.json. The key is additive, so VIEWER_API stays 1. A house without terrain writes no key, and its twin.json and GLB are byte for byte what they were (`test/viewer-terrain.test.ts`).

```json
"terrain": {"x0": -17, "y0": -15, "step": 1, "nx": 40, "ny": 32, "h": [-385, -381, ...],
            "slope": {"w": [...ny], "e": [...ny], "s": [...nx], "n": [...nx]}}
```

- `h` is the solved ground (`solveTerrain`) at a 1 m grid from the plot's south-west corner, row-major (`h[j*nx+i]` at `(x0+i, y0+j)`). Values are whole centimetres in the same datum as `grade`, not relative to it.
- `slope` is the ground's rise per metre going outward at each edge node: `w` and `e` per row, `s` and `n` per column, to 3 decimals.
- The GLB already carries the sloped ground mesh (`role: ground`). The viewer uses the grid only for its own effects: rain and snow, the snowman's spot, fireflies, birds and the sleigh, the grid cable, the lightning's foot, the basement soil cutaway, window light on the lawn and the land past the plot.
- The viewer reads the grid with `groundFn` in `src/viewer/terrain.ts`, which is bilinear on the grid. Past the plot the land continues the edge's slope and levels out: `h = h_edge + s·d·e^(−d/40 m)`, with `s` capped at ±30 % and `d` the distance past the edge. A corner gets both edges. Streets past the plot follow the land. On sloping ground, a street is found by lying thinly on the ground all along its length, not by being flat.

### Detached buildings: `floors[k].building` (#597)

A floor of a detached building (the house file's `building: <name>`, docs/format.md) has `building: "<name>"` in twin.json's `floors`, and its GLB floor node has `building_name` beside the existing `building: true`. Both are additive, so VIEWER_API stays 1. The name is the building's identity; it is text from the house file, so escape it before putting it in HTML.

The viewer compares heights only within one building (`src/viewer/floor-groups.ts`). A floor view frames its own building, draws only that building's lower floors under it, and keeps the house's base floor, which carries the ground. The other detached buildings still stand in the garden. The exploded `all` view and its rail stack one building at a time: the one last looked at, by default the house. `ready`'s `floors` still lists every floor. A twin.json without the key (older builds) is one group, as before.

### A building at an angle: `floors[k].frame` (#603)

A floor of a detached building with a place of its own (the house file's `buildings:`, docs/design/buildings.md) has `frame: {at: [x, y], rot}` in twin.json's `floors`: a point on the site is `at + R(rot)·own`, `rot` in degrees counter-clockwise. **Every position on such a floor stays in the building's own metres** (lamps, rooms, leaks, power points, electrical points, elements, walls); what is the site's stays the site's (`site`, camera states, heights). The GLB's floor node already carries the frame as its translation and rotation. The key is additive, so VIEWER_API stays 1, and a house without `buildings:` writes no key.

The viewer turns the points once, as it reads the twin (`siteTwin` in `src/viewer/frames.ts`): `core._twin` then has them on the site. Walls keep their own rectangles (test a point with `toOwn` first) and lose `src` and `line`, so a wall editor leaves them alone; an element's `box` and `rects` become the upright boxes on the site, the originals in `own_box` and `own_rects`. It moves the floor node's frame to a group inside it, so what is added under a floor node is in the site's metres. A host with an older viewer shows the model and the lamps right, but labels and markers on such a floor in the wrong place.

Left out on such a floor: wall edits (moved, added or painted walls are not drawn), the Advent stars and candles, and the window light on the ground.

### Floor build-up: `floors[k].buildup` (#37)

A floor with build-up layers (a floor's, a room's or a zone's `buildup`, docs/format.md) adds `buildup` to that floor in twin.json. The key is additive, so VIEWER_API stays 1. A house without a build-up writes no key, and its GLB and twin.json are byte for byte what they were (`test/buildup.test.ts`).

```json
"floors": {"upper": {"name": "Upper", "z": 2.8, "buildup": [
  {"id": "floor", "label": "Upper", "total": 0.3, "layers": [
    {"name": "Oak parquet", "thickness": 0.015, "material": "oak", "object": "Build-up Upper: Oak parquet", "top": 0, "bottom": -0.015}, ...]},
  {"id": "room:bath", "label": "Bathroom", "src": "upper.rooms[1].buildup", "total": 0.3, "layers": [...]},
  {"id": "zone:0", "label": "Renovated corner", "src": "upper.buildup_zones[0]", "total": 0.3, "layers": [...]}]}}
```

- Each layer is one GLB node (`object`; three's loader turns spaces in the name into `_`) under the floor's root, with extras `role: floor_layer`, `layer` (its index, 0 is the top), `layers` (how many), `buildup` (the id above), `layer_name` and `thickness`. `top` and `bottom` are metres relative to the floor's level.
- The viewer hides these nodes. `core._setBuildup(true)` shows the floor looked at with its layers lifted apart: each one floats 0.35 m above the one under it, the top layer highest, and the floor's own surfaces (`role: floor`, `base_slab`) are hidden meanwhile. A "Show build-up" button in the view's corner does the same while the floor has layers. Outside and the whole-house view show no layers. `_setBuildup` is in CORE_NAMES, so ha-house3d's info panel can offer it as an action.
- Studio's editor viewport also hides them; IFC gives each build-up's slab an IfcMaterialLayerSetUsage.

## 3. Versioning

- **Current version: 1.14.0** (API 1). `bun run release:viewer` fails when this line and `src/viewer/index.ts` disagree: bump both together.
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

## 6. The extraction (#78) and the card's extension point

**What moved.** `src/viewer/core.ts` is the card's renderer: every scene method of `house-3d-card.js` (model setup, lamps, doors, rooms, cutaway and see-through walls, floors and the exploded view, weather, rain and snow, sky and seasons, surroundings, power flow, temperatures, labels, picking, camera, keys, game mode, the frame loop, quality and AO), moved unchanged into a class `HouseCore` (since #579 with its self-contained parts in files beside it: [viewer-core.md](viewer-core.md)) (`// @ts-nocheck`: it stays the card's JavaScript so the look stays exactly the card's). `sky.ts` and `view.ts` are `house-3d-sky.js` and `house-3d-view.js`; `i18n.ts` is `i18n.js` without dictionaries (hosts add words with `ext.addWords`). `index.ts` is typed: `mount()` builds a `HouseCore` and answers the v1 interface. Changed in the moved code: states come from the StateSource (the core composes `this._hass` from `snapshot()` and `registry()`, and applies a burst once a frame as the card's `set hass` did); a lamp tap goes through `_perform` → `ActionAdapter.perform` (not allowed: `select` only); more-info and navigation are `request` events; the model comes from `MountOptions.model` and passes `checkPair` first; `dispose()`, `getCamera`/`setCamera` and the events are new.

**What stays in ha-house3d.** The custom element and its config, the top bar, floor buttons, ⚙ settings, layers, graphics panel, simulation panel, explode rail, toasts, people and weather chips, view-only and every panel module (dash, tabs, room sheet, alarm, keypad, energy, poster, kiosk, idle, info, edit mode, devices, attention, replay, strategy, editor).

**Decision: the panels talk to the viewer through one documented extension point, not the v1 contract.** The 27 panel modules read and write the card's scene fields (`card._floors`, `card._camera`, `card._focusTo`, `card._invalidate()` …, about 900 uses). Rewriting them against v1 would be a second project and would change behaviour. So:

- `mount(el, { …, host })`: `host` (not in v1's types; other hosts leave it out) is an object that owns the names in `HOST_NAMES` (`src/viewer/host-names.ts`: the card's DOM, panels, config and hooks such as `_hassBase`, `_floorButtons`, `_afterReady`, `_afterStates`, `_posterStart`). The core reads and writes those through to the host. Without `host`, a `BareHost` (`host.ts`) gives a wrapper element with the label layer, a config made from `MountOptions` and inert stand-ins.
- The card is its own host. In `_attachCore` it moves what it set before the core existed into the core and defines accessors for `CORE_NAMES`, so `card._floors` etc. read and write the core. The panels are unchanged.
- `viewer.core` (the `HouseCore`) and `ext` (`HOST_NAMES`, `CORE_NAMES`, `internals`: icons, floor labels, `siteFrom`, graphics prefs; `addWords`, `languageFromHass`) are the extension point. It is for ha-house3d only and is not versioned by `VIEWER_API`; Studio and tests use only v1. A panel that needs something new from the scene uses a core name; a new name in the ported code goes into one of the two lists (regenerate them with the split's `names.ts`, or edit by hand).

**The card's adapters.** States: `HassStates` over `hass.states` (an event per new `hass`, `changed` by object identity; `live`, `disconnected` on the connection's events, `simulated` when `hass.simulated` is set, as preview.html does). Actions: `light.toggle` and `switch.toggle` through the card's `_callService` (view-only → `denied`). Register: over the info panel's `house3d/*` register once it loads. Requests: `hass-more-info` and `location-changed`. `place` from `hass.config`; the composed hass also carries `callWS`, `user` and `config` from the real one (`_hassBase`), for the panels. The card never disposes its viewer (as before: a card taken off the page only stops drawing); it reloads it (1.14, below).

**Release.** `bun run release:viewer` builds the viewer and the editor into `out/release/` with `manifest.json` (viewerVersion, apiVersion, contract, editorCommit, sha256 per file). ha-house3d takes that folder with `card/vendor.py` (checks apiVersion, copies, keeps the previous release for `--rollback`). The older two-step below still works.

**Build and vendoring.** `bun run build:viewer` → `out/viewer/house-viewer.js` (one ES module, `three` and `three/*` external). `bun tools/viewer/vendor.ts <ha-house3d>/custom_components/home_studio/frontend/vendor` rewrites the imports to `./three.module.min.js` and `./GLTFLoader.js`-style add-ons, writes `house-viewer.js` and the README section (commit, version, apiVersion, sha256).

**Checks.** `bun test/browser/viewer.ts` mounts the built module on both fixtures with the fakes (events, camera, actions, requests, strict pair) and mounts and disposes 20 times (renderer.info geometries and textures back to 0, the context lost, subscriptions 1 → 0). Before/after screenshots of the card's preview (day, night, rain, lamps, doors, occupancy on both examples, fixed camera, seeded random and a frozen clock) matched; see docs/handoffs/extract.md.

**1.1 additions (#81's asks, minor: safe to ignore).** An `action` event (`{action, result}`: `pending` when sent, then `done`, `denied` or `timeout`; an action not allowed gives `denied` only). `MountOptions.statusBadge`: `false` hides the viewer's stale/disconnected pill (the host shows the status), `{top}` moves it below the host's bars. A refused tap selects once (the pointer's `select`; `_perform` no longer adds one). Without the card as host, a tap changes nothing the house shows by itself: doors swing only from their states (the card keeps its local door toggle).

**1.4 additions (#242, minor: safe to ignore).** Switchable twin layers, the same in both hosts: `v.setLayers(['lighting', 'temperature', 'availability'])` turns exactly those on (unknown ids ignored), `v.getLayers()` says which are, a `layers` event (`{layers}`) follows every change (also from the card's own menu), and `MountOptions.layers` picks the start (default `['lighting']`; the card also reads `layers` and `stale_after` from its config). Both methods are optional in the interface, so stand-ins and older viewers still fit. Temperature shows each room's own sensor (or its area's) with unit and age; a room without one shows nothing and nothing is interpolated. Availability marks bound devices that are unavailable, unknown or stale (a stale or disconnected source, or no news for `stale_after` minutes, default 360). Lighting off draws every lamp dark. The mapping is pure (`src/viewer/layers.ts`, tested in `test/viewer-layers.test.ts`).

**1.14 additions (#663, #664, minor: safe to ignore).** `v.reload(model?, {version?, beforeSwap?})` shows another model, or the same URLs again, without a new mount: a new version was published (the card hears `home_studio/house/subscribe`) or a failed load is tried again. It fetches and checks the new pair first; if that fails it rejects and emits `error`, and the house on show stays. Then it rebuilds the scene in the same element: the old core is disposed but its host kept (`_keepHost`: no `_detach()`; the core removes what it put in the host's DOM), a new `HouseCore` gets the same host, and the camera, the floor (when the new house has it), layers, style, simulated season, dry run, state source, actions and every `on()` listener carry over. `ready` (now a getter) is the newest load's, and `ready` fires again. `version` replaces both URLs' cache-buster `v=`. `beforeSwap()` runs once the new pair is loaded and right before the old scene goes: the card closes the panels that hold on to it there (info, devices, attention, live plan, replay, game) and its `_attachCore` carries the overlay switches over from the old core. `viewer.core` is the new core afterwards.

The viewer now fetches both files itself (`src/viewer/model-load.ts`), so a `ViewerError` with code `load` or `pair` carries `detail: {reason, status?, file?}`, also in the `error` event: `network` (no connection, or the download broke off), `http` (with the `status`), `file` (not JSON, not a glTF, or no floors or nodes: no house model) or `pair` (two builds: often a publish still switching them). The card says which in its message and offers Retry.

## 7. Parity of Studio Render and the card (#83), compatibility and rollback

**Check.** `bun test/browser/parity.ts` (suite `parity`) runs Chrome on both public houses (small-villa, bungalow) with one viewer build, a fixed camera and the fake HA. Studio's Render comes from the editor server; the sibling's real `house-3d-card.js` (`HOUSE3D_FRONTEND`, default `../ha-home-studio/custom_components/house3d/frontend`) is served from a loopback server that hands it the *same* freshly built viewer as `vendor/house-viewer.js`. Both servers are started and stopped by the test; only 127.0.0.1 requests are allowed. For each house: offline → live observing (a toggle makes no HA call, in either) → enabled control (Studio's toggle and the card's give one identical `light.toggle` call; card `callService` args equal the fake's call log) → connection lost and reconnected (state flows back to both) → back to editing (control off, YAML, dirty flag and undo stack identical to before Render, nothing published). The log of every page must not contain the token or a runtime-only friendly name.
It prints `Sibling viewer matches Studio: true/false`: whether the vendored `house-viewer.js` in ha-house3d equals the build (false means it is stale; re-vendor).

**Compatibility.** The card and Render both mount the same `HouseViewer` v1 (1.1); no Studio-only field enters the twin. The tolerance for images is not asserted pixel by pixel; the test compares states and actions (`_perform` and `callService`). Ambient occlusion (`src/viewer/ao.ts`) is shared: the card keeps its `ao` config; the editor's View toggle is editor-only and off in Plan.
**Rollback.** Revert the vendored `house-viewer.js` in ha-house3d (`git checkout` there) to restore the previous viewer; the card works with either since v1 is unchanged. In Studio, the Render button only reads; to remove live observation use Source → offline. Never deployed: nothing here touched a real HA.

**1.5 additions (#258, minor: safe to ignore).** Saved views: `v.getView()` returns the camera (`position`, `target`, house coordinates), floor, cutaway (`true` = walls near the camera cut away) and layers as a `SavedView`; `v.setView(view, {transition: ms})` restores them, easing the camera when `transition` > 0 and jumping when it is 0 or the user prefers reduced motion (`reducedMotion` overrides, for tests); `v.playPath([{at: seconds, view}])` flies through waypoints, `v.stopPath()` stops a move. A new move replaces a running one. All optional in the interface. `fov` and `ortho` are stored and interpolated but not applied yet. The house file's `views:`/`paths:` and `hs views` are in docs/agent-guide.md; the maths is `src/viewer/view-tween.ts`, device storage `src/viewer/view-store.ts`.

**1.6 additions (#259, minor: safe to ignore).** Styles: `v.setStyle(name, { reducedMotion? })` and `v.getStyle()`. Names: `material` (default, as built), `white` (every surface one matte white), `clay` (warm grey), `xray` (walls, ceilings and roofs see-through, furniture and floors as built) and `exploded` (floors lifted apart by 4 m a step, eased, a jump with reduced motion). Windows' glass and meshes that belong to a Home Assistant entity (lamps, blinds, screens) keep their own materials in every style, so live state still shows. The model's own materials are never edited: the viewer swaps shared override materials onto meshes and puts each mesh's own material object back on `material`; exploded offsets restore floors exactly. A style survives floor switches; unknown names are ignored. The pure style table (categories, overrides, offsets) is `src/viewer/styles.ts`. Not yet: line, blueprint, isometric cutaway, night dollhouse; façade cut planes are not mirrored onto override materials.

**1.7 additions (#407, minor: safe to ignore).** Dry run (rehearse) for live control. While on, every device command from the 3D view is blocked at the one choke point (`HouseCore._perform`): the `action` event reports `result: 'dry-run'` (new `ActionResult`), the adapter is never called, no state is faked (live readings keep updating), and a short note "Dry run: no command sent (light.turn_on light.x)" shows. A `more-info` request (a detail dialog that could expose controls such as locks) is refused the same way. Option `MountOptions.dryRun: true` (card config `dry_run: true`) or `?dry_run=1` in the page URL pins it on. Otherwise it is stored per browser (`localStorage['house3d-dry-run']`). `v.getDryRun()` → `{on, pinned}`, `v.setDryRun(on)` (ignored while pinned), event `dryrun` (`{on, pinned}`). Hosts show a switch from these and disable it when `pinned`. Pure helpers: `src/viewer/dry-run.ts`; test `test/viewer-dry-run.test.ts`.

**1.8 additions (#406, minor: safe to ignore).** The house on the map. twin.json `site.geo: {lat, lon, north, anchor}` (WGS84 degrees of the model point `anchor`; `north`: the compass bearing of the model's +y) and `site.context: [{p: [[x, y], ...], h}]` (neighbouring building outlines in model metres with their heights, from the house's `site.context` GeoJSON). With `site.geo` the sun's direction, the wind, the compass and its north-up tap follow true north. Two options:
- `features.decorations` (all off unless set): `advent_stars` and `advent_candles` hang in the twin's windows in the outside view after dusk, first Sunday of Advent to 13 January, in every host; in the card they wait for its information panel, which knows the windows (none with card config `info: false`).
- `MountOptions.map: {tiles, radius?, zoom?, opacity?, attribution?}` (card config `map:`, an object or just the URL template): raster tiles with `{z}`, `{x}`, `{y}` (and `{s}`) drawn on the ground round the plot, out to `radius` m (default 150), at the right scale and rotation, fading out at the edge; the model's own ground covers the plot. `opacity` defaults to 1, also for what is not a number; 0 hides the map (nothing is fetched or credited). At most 36 tiles (16 in low quality) at the sharpest zoom that fits. **Off by default: nothing is fetched unless a host passes it**, and only for a twin with `site.geo`. Privacy: the tile provider sees which area is shown (tile coordinates) and the viewer's IP address; hosts should say so where the switch is. The attribution shows in the bottom right corner (default "© OpenStreetMap contributors" for openstreetmap.org URLs). Tile images load with `crossOrigin: anonymous`, so the server must send CORS headers (OpenStreetMap's do).
- `features.neighbours: false` (card config `neighbours: false`) hides the grey neighbour blocks; they show whenever the twin has `site.context`. They cast and take shadows and cannot be tapped.
Both hang under the ground plate, so they hide with it. Pure helpers (tiles, model metres <-> lat/lon): `src/core/geo.ts`; test `test/geo.test.ts`.

**1.9 additions (#272, minor: safe to ignore).** Rendering profiles, one definition for every host (`src/viewer/profiles.ts`; budgets and measurements in [rendering-profiles.md](rendering-profiles.md)): `draft` (pixel ratio fixed at 1, no shadows, SSAO, environment light or antialiasing, at most 30 frames a second), `studio` (soft 2048 shadows, SSAO, room environment, up to 2x pixels within 4 MP: the old `quality: high`) and `presentation` (4096 shadows, anisotropy 16, up to 8 MP). `MountOptions.profile` (card config `profile:`) picks one and wins over `quality`, whose values stay as aliases: `low` → draft, `high` → studio, `auto` → studio or draft by device, still stepping down while it runs. A GPU without what the profile needs (shadow map larger than its max texture size, no float render targets for SSAO) gets the next profile down at start; with `auto` or `MountOptions.profileFallback: true`, so does one whose first frames (10, drawn back to back after 3 warm-up frames) average over 1.5x the profile's frame budget; without the watch no extra frames are drawn. Each step down logs `house viewer: rendering profile A -> B: why` (console info) and emits a `profile` event; `v.getProfile()` → `{profile, requested, reason, firstFrameMs, firstFramesMs}` (ms from mount until the first frame is drawn, and the first frames' average gap, null unless the watch ran). Shared camera semantics live in the same file: `CAMERA` (25° field of view on landscape, near 0.1, far 200, default 3/4 direction), `cameraFov(aspect)` (the viewer's narrow-screen widening) and `frameBox(min, max, aspect)`, which returns an orbit spec (`target`, `distance`, `azimuth`, `polar`; what `setCamera` takes) that just fits a box, so the same spec frames the same in every host. `ext.PROFILES` exposes the table to the card's Graphics menu.

**1.10 additions (#326, minor: safe to ignore).** Simulated seasons (`src/viewer/season.ts`, pure): `v.setSeason({season?: 'spring'|'summer'|'autumn'|'winter', date?, badge?})` or `MountOptions.season` shows the house at that date (a season alone: its default day this year at noon, 10 May, 15 Jul, 10 Oct, 15 Jan; six months later south of the equator) at the house's place (HA config, else `place`, else twin site): deciduous leaves (`Leaves*` materials) take autumn tints and thin out to bare in winter (conifers and hedges keep theirs), snow and frost lie on the ground, paving and roofs (the existing cover layer, by slope; never new objects), garden things with twin extras `planted` (and `mature`, years to full size) are scaled from their size now toward their species' mature size, exterior lamps (twin `lamps[].outdoor`, else every light outside the walls) are on while the sun is below the horizon, and the sun stands where it does then. While on, no observed state is shown (live, replayed or the weather entity's), the date's extras (snowman, sleigh, fireworks, birds, fireflies, aurora, meteors, rainbow) stay off, and a pill reads `Simulated: winter, 15 Jan 15:00 — not observed weather` (`badge: false` hides it for hosts that label the picture). `setSeason(null)` restores everything; the camera is never touched. `v.getSeason()` → `{simulated: true, season, date, label, place, autumn, winter, bare, snow, frost, temperature, sun, lightsOn, grown}` or null. Off by default. `ext.season` exposes the module.

**1.13 additions (#395, minor: safe to ignore).** A `problems` twin layer, off by default: `v.setLayers([..., 'problems'])`, `MountOptions.layers`, a saved view's `layers`, or the card's `layers:` config. Studio's Render has the button; the card's Layers menu (ha-home-studio) has none yet. A mark of constant size stands at each placed device with a problem, shaped by the worst of them (red triangle `!`: unavailable; amber circle `?`: nothing heard from it for `stale_after`; battery shape `!`: 10 % or less). A device is placed by its own thing in the house, else its Home Assistant area. The judgement is `src/core/troubleshoot-causes.ts`, the same as `hs troubleshoot`: devices with one shared cause (a hub or router down, an integration outage) carry one number, and a box says `4 devices lost since 14:20: Hallway hub`; it needs the source's `registry()` (`entities`, `devices`), without which every device stands alone. A tap (or Enter) on a mark emits `select` and shows the name, what is observed, since when and the likely causes with their confidence; it never toggles. That `select` carries `problem: true`, so a host does not open its own box as well (Studio's Live does not). A host without a free corner passes `MountOptions.problemsBox`, an element of its own for that box (Studio's Render: its panel, so it covers neither the floor buttons nor the marks). Marks follow state changes without a new scene, and everything is removed when the layer is off or nothing is wrong. Differences from the command: no history (`since` is `last_changed`, which a Home Assistant restart resets: when 5 or more other things of at least 3 kinds changed within 10 s of it, the text says `since at least`), a device is only called silent when everything it reports is that old (browser states carry no `last_reported`), and never while the source is stale or disconnected. Nothing is drawn during a replay or a simulated season, or without states (shared views), and the marks are HTML, not part of the canvas. The words come through `addWords` like the viewer's others (the English texts are in `src/viewer/problems.ts` and `problem-layer.ts`). Logic: `test/viewer-problems.test.ts`; browser: `test/browser/problems.ts`. A device counts as silent only when all it reports is older than `stale_after` and `last_reported` says so or one of its readings normally moves all day (temperature, humidity, pressure, CO₂, particles): an unchanged battery level or door contact is no problem.

**1.12 additions (#603, minor: safe to ignore).** `floors[k].frame`, above.

**1.11 additions (#479, minor: safe to ignore).** Window coverings. A covering is a node with extras `cover` (the type), `cover_h`, `cover_top`, `cover_n` (and `entity_id`, `kind: covering` when bound); its moving children carry `cover_part` (`panel`, `bar`, `slat`, `left`, `right`) and `cover_i`. The viewer poses them from the state (`src/geom/coverings.ts`, `posePart`; `coverDrawing` in `src/core/capabilities.ts`) and tap asks the ActionAdapter for `cover.open_cover`, `close_cover` or `stop_cover`; an adapter that does not allow it gets a `more-info` request instead. A garage door (`kind: lift`) bound to a `cover.*` entity follows its position. A host with an older viewer shows the resting pose.

**Double and sliding doors (#357, additive: safe to ignore).** A double door is two door nodes (`kind: door`, mirrored `swing`) with the same `entity_id` and `element`. A sliding door is an unbound group turned along its wall with its panels in it: the moving one is `kind: slide` with `slide` (metres along the group's x, as before) and `role: door`, the fixed panel and the track are `role: trim`. An older viewer follows the sensors the same way; this one also opens a sliding door on a tap and both leaves of a double door together.

