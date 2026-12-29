# Site tools: option bar, draw modes and freehand (#92)

The owner asked for freehand areas, a less hidden way to pick a feature's type than the small dropdown,
and the tool's options in a bar at the bottom of the viewer, perhaps for every editor. This note audits the
site tools as they were, sets out the interaction model, the narrow-screen rules, and the subtasks.

## Audit (before #192)

Screenshots: `audit-{paths,areas,fences,terrain}-{1280,375}.png` (before) and `after-*.png`,
`freehand-*.png` (after) in the session scratchpad's `sitetools/` folder; the fixture is
test/fixtures/site/garden.yaml.

How each tool worked:

- **Paths & roads, Areas, Fences & hedges** (src/app/tool-site.ts, one `SiteTool` per kind). The floating
  context bar (#142) shows the tool name, a `type` dropdown, and per type: width (lines), steps (deck,
  terrace), fence style, a `gate` checkbox. Click points; Enter or double-click ends; Esc drops the draft;
  Backspace removes the last point. Snaps to the grid, feature points, the plot's and the house's corners;
  Alt turns snapping off, Shift keeps lines straight (#849). A new feature is selected; its points show as handles: drag one, or click it
  and press Delete to remove it (#848; Alt-click too). The **+** in the middle of each edge (each segment of
  a line) adds a point there with a click and, dragged, pushes that edge out or in across itself, its neighbours keeping their directions: a deck or terrace
  grows on that side, a fence's run moves over (#747, feature.push). Every change is one command (feature.add,
  feature.set, feature.push, gate.add) and one undo step. Select (V) also drags points and edges (#173).
- **Terrain** (tool-terrain.ts) already used segment buttons: Point / Contour line / Pad, a height field and
  a ring checkbox.
- The Properties panel (panel-site.ts) edits a selected feature's type-specific fields; for a deck or terrace
  also its steps' width and offset (#747), and its railing (#847, deck-railing.ts): style, height, material and a row
  per side (None or Railing, which way it faces, its openings by place and width, open by itself at steps and stairs).

Friction:

1. The type is a small, unlabelled-looking dropdown; seven area types are hidden until it is opened, and
   the names are file names (`water` for a pond).
2. Only one way to draw: click every corner. An organic bed or pond needs 15-30 clicks.
3. No rectangle mode, though most paving, decks and pools are rectangles.
4. The hint line is the only explanation, and it is truncated to one line ("…Enter or double-click cl…").
5. The fence style and gate are a select and a checkbox among other fields; the gate is a hidden mode.
6. At 375 px the bar is cut at its right edge (behind the zoom buttons): Fences shows "type fen…" and its
   width, style and gate are out of view with no cue that the bar scrolls. The same clips the Walls tool's
   "outer" checkbox and thickness (lead's menu check).
7. Terrain uses segments but the other site tools do not: the editors are inconsistent.
8. Found on the way: at 375 px a house with unsaved changes widens the header to about 410 px and the
   page scrolls sideways (#200).

## Interaction model

### The option bar

Each drawing tool owns the floating context bar at the bottom of the viewer while it is active:

    [icon Tool name] [type chips …………………………] [draw-mode chips] [type's key options] 
    hint line (or the drawing guide with Finish / Cancel while a draft is open)

- **Type chips** replace the dropdown: Lawn, Paving, Deck, Bed, Pond, Terrace, Pool for Areas; Path,
  Road, Driveway, Kerb, Edging; Fence, Hedge, Garden wall, Rail. One is always pressed (aria-pressed); a
  click changes the type of the next feature. The native select stays in the DOM out of sight, so keyboard
  users, scripts and older tests still work.
- **Draw-mode chips** (Areas now; paths and fences next, #194): Points, Rectangle, Freehand. The mode is
  kept per tool while the page is open.
- **Key options** are the type's own, shown only when they apply: width (lines), steps (deck, terrace),
  fence style, gate. These become chips too (#193). Everything else stays in Properties.
- The hint line explains the current mode; the mode chips carry the same text as their tooltip.

### Draw modes

- **Points**: as before. Click corners, Enter or double-click closes, Backspace undoes a corner, Esc drops.
- **Rectangle**: press on one corner, drag to the opposite one, let go. The corners snap like points; a
  live `w × d m` label shows the size. A rectangle under 5 cm is refused with a note.
- **Freehand**: press and drag round the outline; let go anywhere (ending where you began is normal; the
  viewer no longer takes a drag that returns to its start as a cancel when the tool says it is sketching).
  The samples become a polygon:
  1. thin samples closer than tol/4;
  2. cut the stroke at the sample of its last quarter nearest the start (the hand overruns), then drop the
     tail within 2·tol of the start;
  3. split the ring at the sample farthest from the start and run Ramer–Douglas–Peucker on both halves;
  4. drop corners within tol/4 of the line between their neighbours, round to mm;
  5. refuse fewer than 3 corners, next to no area, or a self-crossing outline (a note says why).

  `tol` is 4 screen pixels in metres (`tool.tol(4)`, at least 2 cm): zoomed in a sketch keeps its detail,
  zoomed out it gets few corners. A wobbly hand-drawn circle comes out at roughly 12-20 corners. The code is
  src/geom/freehand.ts (pure, unit-tested in test/freehand.test.ts).
- **Snapping**: Points snaps to the grid, feature points and plot and house corners (Alt off). Rectangle
  corners also align to the house's and plot's edges and axis-aligned feature edges (so a rectangle can sit
  flush with a wall) and snap onto other edges (#195). Freehand snaps the simplified corners, including
  the ends, within 8 px to feature points, then edges, the plot and the house (the marker shows the end's
  snap while dragging; Alt: none). Pure code: src/geom/sketch-snap.ts, test/sketch-snap.test.ts.
- **Freehand lines** (#194): Paths & roads and Fences & hedges have Points | Freehand; the stroke is thinned and
  run through `simplifyLine` at 4 px of zoom (`freehandLine`). One feature, one undo step, with the chosen
  type, width and style. A corner radius is not fitted (optional in the task).

### After placement

The new feature is selected and stays editable with the same tool: drag a corner, click one and press
Delete to remove it, click a + to add one (Alt-click does both as before, and Select does the same, #173/#183). Next (#196): with a feature selected, the type
chips show its type and a chip retypes it; Redraw sketches a new outline in place (same id, name and
properties); Simplify removes corners at a larger tolerance. Every step is one command and one undo step.

### The same pattern in other editors

The bar is the place for "what will the next click make": Walls (type chips Inner, Outer, "Low / block" (a low wall or a solid block),
thickness presets or, for a block, its height, modes Chain / Rectangle), Rooms (Enclosure / Rectangle / Points), Openings (Door /
Window / Opening and size presets), Stairs (Straight / L / U), Terrain (already Point / Contour / Pad).
Settings of an existing item stay in Properties. A shared builder (#197) renders chips, modes and fields
the same way; #198 moves the floor editors onto it; #199 adds number keys for chips and letters for modes.

## The option-bar builder (#197)

`src/app/option-bar.ts` builds the controls of a tool's `options(el)`; the API is documented at the top of
the file. In short, `const bar = optionBar(el)` empties the bar, and then in order:

- `bar.chips({ id, label, options, value, onPick, native?, scroll? })`: single-select chips, `role=group`,
  `aria-pressed` and class `on`. `native: { id, label }` keeps a hidden `<select>` (keyboard, scripts, tests);
  picking either route calls `onPick(value)` once. Returns `{ el, native, value, set(v) }`; `set` only moves
  the pressed chip. Use it for types and for draw modes (give an option an `id` for a stable button id).
  `scroll: true` makes a long row scroll sideways at 375 px with a fading right edge.
- `bar.number`, `bar.select`, `bar.toggle`: a labelled field each; `.el` is the label (set `.hidden` to show
  or hide the field for the current type) and `.input` the control.
- `bar.hint(text)`: the line under the bar.

The tool's name is set by main.ts before `options()` runs. CSS: `.seg.chips` (wraps), `.seg.chips.scroll`
(narrow viewers), `.opt-native` (hidden select) in the option-bar block of style.css. Site tools use it; the
floor editors move over in #198 (segment-options.ts still wraps their selects until then).

## Layout at 375 px

- The bar sits at the bottom left, between the screen edge and the zoom buttons (about 225 px wide).
- It **wraps** onto more rows instead of hiding options past its right edge (this also fixes the Walls
  tool's clipped "outer" and thickness); it is capped at 45 % of the viewer height and scrolls vertically
  beyond that.
- A row of chips longer than the bar (the seven area types) **scrolls sideways**, and its right edge fades
  out as the cue that there is more. Chip labels never wrap.
- The floor switcher sits above the bar however tall it is (main.ts keeps `--ctx-h` on the viewport).
- The hint line is hidden at this width (as before); tooltips and the help carry the explanation.
- Touch: a freehand sketch is a one-finger drag; a second finger cancels it and pinches the camera.

## Subtasks

| # | Task | State |
|---|------|-------|
| #192 | Areas option bar: type chips and draw modes (points, rectangle, freehand) | done (this change) |
| #193 | Paths and Fences option bars: style, width and gate as chips | open |
| #194 | Freehand drawing for line features (paths, hedges, fences) | open |
| #195 | Snapping for freehand and rectangle drawing | open |
| #196 | Edit a placed area from the option bar: retype, redraw, simplify | open |
| #197 | Shared option-bar builder for tool chips, modes and fields | done (src/app/option-bar.ts; site tools use it) |
| #198 | Walls, Rooms, Openings and Stairs option bars in the same pattern | open (after #197) |
| #199 | Option bar keyboard: number keys pick a chip, letters switch the draw mode | open |
| #200 | Header overflows at 375 px when the house has unsaved changes | open (bug) |

Each task file carries its acceptance checks. #192 also gave the Paths and Fences tools their type chips,
since they share the code.

## Points, straight lines and turning (#848, #849, #850)

- **The chosen point** (`point-edit.ts`). A click on a point of the selected thing chooses it (bigger, white in the middle).
  Delete or Backspace then removes that point; the next is chosen, and at the fewest points a note says so, so Delete never
  takes the whole thing by surprise. Escape, a click on the area or another selection lets go. The thing's Properties
  have **Points**: how many, **Add point**, **Remove point**. The right-click menu (a long press on a phone) has **Add a
  point here** on an edge and **Remove this point** on a point. Alt-click does what it did, now for areas in Select too.
  It holds for every garden feature, ramps, contour lines and pads. A finger reaches 20 px from a handle.
- **Shift: straight lines** (`straight.ts`, one rule for all tools). The next point goes to the nearest of the axes, the 45°
  directions, and the previous edge's own direction and its square. Closing an area it also squares with the first corner when
  both can hold. Dragging a point makes the edges beside it straight: both when a corner near the pointer allows it, else the
  nearest one. A pink line shows what holds. Moving a whole thing with Shift keeps to an axis as before; so do rectangles,
  stairs and openings. In Select, Shift pressed on a point or a wall's end drags it straight; pressed
  elsewhere it is still the selection square, and a Shift-click still adds or removes.
- **Turning** (`feature.rotate`, `turn-outline.ts`). In Select the ring and its knob turn the thing about its middle, in steps of 15°
  (Alt: free), drawn live, one undo step. R and Shift+R, the right-click menu and **Turn by** in Properties do the same.
  Round something too big for the view only the knob turns it. What goes with it is in format.md, Commands.
- **Height in 3D** (`raisedTop` in site-features.ts). A deck's or terrace's handles, edges and ring are at its top, a railing's on
  a deck or a floor at the railing's top, and a drag goes in that plane, so the point stays under the pointer. What lies on the ground
  follows the ground, and so does anything new being drawn. A railing on a stair has its handles where they were.
