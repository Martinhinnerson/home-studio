# Openings library: door and window styles (#357, #358)

Status: the first slice is built (the `style:` key, 4 door styles, 3 window styles, `opening.set style`). The second slice
adds house-local `opening_styles:` (like + overrides, validated with the problem's place), `opening.add style`, and
the styles `glass-strip`, `transom-door` and `transom` (one id per kind). Personal styles (~/.config) are designed, not built.
Double and sliding doors are built as `leaves: 2` and `slide:` (`double`, `sliding`, `pocket`, `patio`, `bypass`;
docs/format.md, `src/geom/door-forms.ts`), and the inspector has the pictures. Left: GLB models. The ops are built (#222): `opening_style.add/set/rename/delete`.

## How openings work today

- An opening lives in its wall: `{type: door|window|open, offset, width, sill, head, frame, shape, door: {...}}`
  (schema/house.schema.json, walls → openings). The normalizer (src/core/normalize.ts) turns it into an `Opening`
  `{a, b, kind, sill, head, frame, shape, outline}` on the wall's axis, and a door also into a `Door`
  (hinge, free end, opens, swing, material, an optional `glass` strip, HA `entity`).
- The floor builder (src/geom/floor.ts) cuts the hole and draws:
  - a window: `window()`, one 6 cm frame round one pane of `glass`, a sill board; shaped windows (round, hex, arch,
    polygon) get `shapedWindow()`, a frame and glass that follow the outline;
  - a door: `door()`, one rounded leaf box (4.4 cm) in its own part with its origin on the hinge, so the viewer can
    swing it from a contact sensor. `door.glass: [from, to]` adds an opaque `door_glass` strip over it. The leaf is
    built under the floor's cut and stretched to its full height in the outside view (`stretch`).
- Placement and checks are pure (src/geom/openings.ts): offsets along the host, clearances, settling against
  joining walls. The opening tool and edit ops use them; this is how openings snap, and it stays.
- Furniture is different: free-standing items with `type:` or `model: lib:<id>` (library/models/<id>/model.json +
  GLB), placed by `at` and `rot`, snapping to walls by their back. Roof windows (#123/#202) are hosted by a roof slope
  with their own frame and glass (src/geom/roofwin.ts).

So the owner's question, "should doors and windows be objects like furniture?": they should be *chosen* like
furniture (from a library, with a picture), but stay *hosted* by their wall. A door that floats free like a sofa
would lose the hole, the clearances and the HA swing.

## Proposal

### Opening types: a style on a hosted opening

An opening keeps its wall placement (offset, width, sill, head; a door's height from `door.height` / the floor) and
gains an optional `style:` naming a library entry. The style says how the leaf or window is built; the opening says
where and how big. Changing the size never changes the style, and changing the style never moves the opening.

```yaml
- {type: door, offset: 5.0, width: 0.9, style: half-glass, door: {name: Balcony door, hinge: end, opens: n}}
- {type: window, offset: 1.5, width: 1.6, style: two-pane}
```

A style is **parametric**: built procedurally from a few numbers, never from a GLB, so it fits any width and height.

- Door (`kind: door`): `stile`, `rail` and `bottom` rail widths; `bands` from bottom to top, each `glass` or `panel`
  with a `share` of the height and `cols`/`rows` (glazing split, or a panel grid); `handle`. Glass uses the house's
  `glass` material, so the viewer's glazing (sky reflection, seeing the rooms behind) applies as to windows. Panels
  are recessed with a raised field. The handle goes on the free edge, so the hinge side decides it.
- Window (`kind: window`): outer `frame` width and `depth`; `cols` × `rows` panes split by mullions/transoms
  `mullion` wide; `sash` profile width (0: glazing straight in the frame, a fixed window).
- Next parameters (not built yet): `threshold` (a sill strip in the frame part, not on the swinging leaf),
  `frame_depth` for doors, `muntins` (glazing bars inside one lite), `leaves: 2` (double doors), `slide` (a sliding
  patio door: one fixed and one sliding leaf; the viewer already knows `kind: slide`).

For truly custom doors (the owner's front door with a vertical glass strip and odd proportions) a style may instead
give `model: lib:<id>` or a house-relative GLB: scaled to fit the opening's width × height, origin on the hinge, swung
like any leaf. Glass in the GLB keeps working if its material is named glass. Most "custom" doors are still better as
a parametric entry (a `glass` band with `cols: 3`, an off-centre strip), so the GLB route is the escape hatch.

### Library

- Built in (src/geom/opening-styles.ts, `OPENING_STYLES`): doors `flush`, `half-glass`, `full-glass`, `panel`;
  windows `fixed`, `casement`, `two-pane`. Next: `sliding-patio`, `double` (French doors), `glass-strip` (the
  owner's front door type), `transom` (a window with a top light), `three-pane`.
- House-local entries, like palettes: `opening_styles:` at the top of the house file, same fields as the built-ins,
  optionally `like: half-glass` plus overrides. Lookup order: the house's own, then the personal library (the
  palette store), then the built-ins. An id the house defines wins, so a house file stays self-contained.
- An opening may also override one field inline later (`style: {like: half-glass, bands: ...}`) if the owner asks;
  not planned now, since a house-local entry does the same and is reusable.

### Snapping

Unchanged: a styled opening is an opening. It is placed, dragged and checked by src/geom/openings.ts against the
wall's ends, joining walls and neighbours, like today. The library only picks *what* is drawn in the hole.

### Compatibility

- Without `style:` nothing changes: the normalizer adds no key, and the builder takes the old path. Checked with a
  GLB + twin hash of all 35 fixture and example files before and after: identical.
- With `style:` on a door, the old `door.glass` strip is ignored (the style's own glazing replaces it).
- A wrong style is refused with its place: an unknown id, a door style on a window (or the other way), any style on
  an open passage or a shaped window.

### Edit ops

`opening.set {opening, style}` sets a style; `style: null` removes it. With `kind` in the same command the old style
comes off first and the new one goes on after, so `{kind: door, style: half-glass}` works in one step. Next:
`opening.add` takes `style` too, and `style.add/set/delete` for house-local entries.

### UI (for later; the second session owns the inspector)

- The opening inspector gets a **Style** picker: thumbnails of the styles that fit the opening's kind (house-local
  first, then personal, then built-in), "None" for the plain look. Picking runs `opening.set style`.
- The Doors & windows tool's presets can carry a style, so a new balcony door can be placed as half-glass directly.
- "Save as style" on a door that has been tuned saves a house-local entry.
- Thumbnails: rendered from the same boxes (a tiny elevation SVG is enough; no Chrome needed).

## The first slice (built)

| File | What |
|---|---|
| src/geom/opening-styles.ts | the library, `doorLeaf()` and `windowBoxes()` (plain boxes), `styleProblem()` |
| src/core/spec.ts, src/core/normalize.ts | `Opening.style` (windows), `Door.style` (doors), checked |
| src/geom/floor.ts | `styledLeaf()` and `styledWindow()`; only reached when `style` is set |
| src/core/ops/opening-style.ts, src/app/commands.ts | `opening.set style` (one marked block) |
| schema/house.schema.json | `style` on an opening |
| test/fixtures/doorlib/house.yaml | every style, and an upper-floor balcony door set to half-glass (#358) |
| test/opening-styles.test.ts | geometry, normalizing, build, byte-identity, the command |
