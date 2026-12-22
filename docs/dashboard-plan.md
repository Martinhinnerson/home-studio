# HA Home Studio dashboard · evolving 3D-Hem

Design proposals for review. K1 and K2 remain the first implementation priorities. The first dashboard experiment can use synthetic states and a public house.

## What to keep

The existing card already combines live 3D floors, an exploded house, outside and room views, room sheets, overlays, an attention list, day replay, a saved start camera, configurable tabs, native HA cards and a kiosk screensaver. Preserve the familiar tap and hold actions, the compact card embedded in a larger dashboard and the full dashboard strategy. Existing installations should open their current layout after an upgrade.

The next step is letting people save **views built around a question**, independently of dashboard tabs. A Climate tab can offer both a whole-house temperature plan and an upstairs bedroom comparison. Switching views keeps the chosen room when possible. Back restores the previous camera, filters and scroll position.

## First experience · leaving home

At the entrance, a wall tablet shows a quiet 3D overview with three pinned actions. Tap **Leaving home**. The house flattens into a 2D plan with one row per floor. Only exceptions are labelled. The list alongside it might read “Kitchen window open · 18 min”, “Garage light on” and “Office contact unavailable”. Tap the window to zoom into the kitchen. Tap Back to return to the checklist.

When the contact closes, mark it resolved in place. Keep unknown sensors visible and show the last update. A missing contact or stale connection must never produce an all-clear. A view change only changes presentation. An explicit control can invoke an authorized HA action and show the confirmed result.

## View gallery

| Proposal | What changes on screen | First useful test |
| --- | --- | --- |
| L1 · Live floor plan | Orthographic, high-contrast room fills with large device targets, stacked floor thumbnails and one selected layer. Share selection with 3D. | Find an open door upstairs on a phone, then inspect it in 3D without navigating again. |
| L2 · Room remote | Pin a room to a small display. Show a cropped model, favourite scenes, dimmers, climate and media using the existing room sheet data. | Use a bedside display at night with large controls and low brightness. |
| L3 · Rounds | A configurable checklist for Leaving, Bedtime or Returning. Group findings by room, highlight exceptions and locate each item. | Complete the entrance walkthrough including a disconnected sensor. |
| L4 · What changed? | Extend replay with two time markers. Highlight only changes since a chosen moment and group related events into a timeline. | Compare bedtime with morning and distinguish gaps in history from unchanged states. |
| L5 · Comfort map | Pair temperature with humidity, CO₂ or open windows. Compare a room with its own recent baseline. | Trace a warm bedroom to recorded heating and window events. Label possible explanations as hypotheses. |
| L6 · Energy detective | Compare current consumption with a chosen baseline. Highlight measured contributors in the house and keep unallocated consumption visible. | Explain a power spike without adding a parent meter to its children. |
| L7 · Garden and weather | A saved exterior camera combines sun and shade, rain, soil moisture, watering zones and outdoor equipment. | Follow an active watering zone on Hillside House and distinguish modelled shade from reported readings. |
| L8 · Service view | Expand the attention list into a device relationship map. Follow a failed device to its integration, related devices and maintenance record. | Group several unavailable lamps under one shared dependency without claiming a confirmed cause. |

## Make it personal

**L9 · View designer.** Start from the current camera or a gallery template. Choose a 3D camera, 2D plan or list, then a scope, primary overlay, pinned devices, labels, native cards and quick actions. Offer dynamic filters such as “outdoor lights currently on”. Preview phone, portrait tablet, landscape tablet and desktop. Duplicate, reorder, rename, reset and export a view. Keep changes in a draft until Save.

**L10 · Profiles.** Define shared defaults, then personal favourites and a device-specific start view. Make the active profile and any overrides visible. A kitchen tablet could start with Today, a phone with Favourites and an entrance display with Rounds. Provide a guest presentation that omits private details. HA permissions govern access independently of hidden controls.

**L11 · Visual system.** Keep the house prominent. Use a short favourites strip, a single contextual panel and a bottom sheet on narrow screens. Pair colour with symbols and text. Offer daylight, night and high-contrast palettes, adjustable label density, reduced motion and a simplified plan fallback. Preserve manual camera changes until the user resets the view.

## Experiments worth prototyping

- **L12 · Show me why.** Tap a light and follow the most recent recorded automation trace from the initiating sensor through the house. Show the evidence available when a trace is missing.
- **L13 · Pass a view to another screen.** Open a room or incident on a phone from a wall display using an authenticated deep link. Send view and object references only. Recheck permissions on the receiving device.
- **L14 · Ambient house.** Extend the kiosk still with a low-refresh day-to-night illustration and a short summary of changes since the last interaction. Offer a temporary incident view with a return timer. Pause it while someone is operating controls.

## Delivery and responsibilities

1. **Prototype L1 + L3 + a small L9.** Save a single Leaving home preset with a layer and exception list. Compare it with the current 3D-Hem flow on the same fake states. Measure taps to locate a problem, time to first useful view and idle rendering cost. Include keyboard, touch, reconnect, empty states and a legacy dashboard configuration.
2. **Expand the designer.** Add L2, L10 and L11, then preview and share named presets. Use a versioned view definition with a stable ID, representation, scope, camera, filters, layer and presentation settings. Test missing targets, invalid filters and migration from the current per-device start camera. Keep the last working preset recoverable.
3. **Use the knowledge graph.** Add L4–L8 and L12 as data becomes available through K2, K3, K7, K10 and K12. Reuse E3–E6 for capabilities, overlays, historical state and automation evidence. Try L13 and L14 separately after the core views are usable.

Studio owns reusable view definitions, graph queries, the viewer and a simulated preview. The HA integration owns Lovelace configuration, native cards, authenticated actions and access to published assets. Keep personal preferences outside the house YAML. Runtime views must work with Studio closed. Package the viewer through R2 and check deployment compatibility through E7. Reuse one active scene, suspend hidden work and test two card instances with different presets on the same dashboard.
