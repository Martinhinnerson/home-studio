# Menus and controls: audit and proposal

Tasks #20 (rework the menus), #19 (pictures in the furniture menu), #22 (view toggles apart from the view switcher), #23 (WASD and arrow keys move the camera), and #21 (where outdoor planning goes).
**Update (#215): Contents.** A fifth tab in the right panel (the tree icon; also *Open the Contents tab* in Ctrl/⌘+K) lists the house: roof, floors from the top, site › rooms › what is in them, then *In no room* and *Stairs*, with counts, from the search's index (`navigator-tree.ts`, `navigator.ts`). Pointing outlines; a click selects as on the canvas (Shift or Ctrl/⌘ adds or removes; another level is shown first) without panning; double-click, Enter or the frame button goes there. Selecting on the canvas opens the branch and marks the row without taking focus, and the tab stays open. Rows have eye and lock buttons (a room row's act on the room itself; level and group rows have none); hidden things, isolation and plan layers that are off are marked, branches say how many are hidden, and showing one leaves the rest hidden. Doors, windows and sockets hide with their wall, so they have no hide button. A filter narrows with the search's matching; a dot marks a Home Assistant link (the entity id in its title). Keys: arrows, Home/End, type a name, Space selects, Enter goes there, Tab reaches the row's buttons.
**Update (#331): one search.** The Ctrl/⌘+K box finds actions and things. **Actions** stay on top; below them the house by kind (Rooms, Things, Doors and windows, Roofs and stairs, Garden, Materials, Home Assistant), the kind with the best match first, five per kind and then *Show all n*. Every typed word must fit a name, what it is (English or Swedish), a room or a floor (`house-search.ts`); floors themselves are the existing *Floor: …* actions. When the words read as a phrase (#427, “lamps in the kitchen”) its matches fill those groups, with the count, Select all and Save as collection as before. Enter takes, in order: a command named by what was typed, what the phrase found, the first command, the first thing; that row is marked. Choosing a thing shows its level, selects and frames it without an edit; a hidden one says so, is shown again (only it) and its plan layer switched on. A material opens Materials ▸ where used; an entity goes to the thing bound to it, and entity ids appear only in that group. Identical names carry room and floor, then a number. Inventory records are not searched.
**Update (#349): keys of one's own.** In the `?` sheet (also Settings, **Keyboard shortcuts…**) a key in a box is a button: press it, then the new combination. Escape cancels; Tab and Shift+Tab are never recorded and go on to **Clear**, **Reset** and **Cancel**, where Enter presses. A combination another command has is moved there or left alone. Refused, with the reason: what the browser or system owns, editing keys (Ctrl/⌘ C V X Z Y A), the editor's file and search keys, Escape, Enter, Tab, Space, the arrows, Delete, the camera's WASD and Q E, and R. Keys that also mean something in one tool (X, Y, J, Z, digits, comma and point) are allowed: the tool's meaning wins there and the sheet says so under the row (X-ray cannot take them). Gestures and tool keys are fixed. Kept in this browser (`home-studio:keys`), never in the house file; **Reset all** asks first. Table: `shortcuts.ts`; rules: `keymap.ts`; recorder: `shortcut-editor.ts`.

**Update (#335): copy a value from one field to another.** In the inspector (Properties, House, roof) Ctrl/⌘+C in a field with no part of its text selected copies its value (an inherited one too), and Ctrl/⌘+V puts it in the focused field; a right click or long press on the field's label, or the Menu key / Shift+F10 in the field, gives **Copy value** and **Paste value** (a colour chip also **Copy colour** / **Paste colour**; the material dialog's base colour too). Lengths, angles, numbers of the same unit, materials and colours; a colour also goes into a material field. The system clipboard gets readable text in the units shown, and text from elsewhere is read ("90 cm", "3'-6 1/2\"", "rgb(…)", a material's name). What does not fit is said beside the field and nothing changes; a greyed Paste says why. Several selected: one undo step, as typing. Text selected in part, names and entity ids stay the browser's.

**Update (#339, #347): undo marks and camera back.** After undo, redo or a jump in Changes…, what came back or changed is outlined for 1.2 s (orange, fading; no fade with reduced motion) and what went away is a dashed ghost; a press or the next edit takes them away. The camera, floor and selection stay. Something on another level gives a toast ("Changed on Upper floor: Bed") with **Show**; over 40 things, only the count. **Camera back** / **forward** sit on top of the view buttons at the right (there only when there is somewhere to go), Shift+, and Shift+. (by the key's place). A viewpoint is noted 400 ms after the view rests, at most 30, per house and session; not in Render, a tour or an isolated room.

**Update (#348, #336, #334): the side panel and number fields.** A divider on the panel's left edge resizes it (drag; arrows, Shift for bigger steps, Home/End; double-click or Enter for the default 320 px). It keeps 260–640 px and leaves the canvas at least 360 px; the phone's sheet has no divider. The width and which collapsible sections are open (by a stable key, `collapsible()` in `panel-layout.ts`) are kept per browser; Settings ▸ Reset panel layout forgets both. In a focused number field of the inspector or the option bar, ↑/↓ and the wheel (pointer over the field) step it: 1 cm (10 mm, ½", 0.05 ft), 1° or 1; Shift ×10, Alt a tenth (`field-step.ts`). One held key or wheel burst is one undo step; Escape during it restores.
**Update (#342, #338): pins and the trail.** Each furniture card (built-in, house, library, own piece, recent) has a star (Tab reaches it; `aria-pressed`). **Pinned** is first on the Furniture tab while nothing is searched or filtered, in the order pinned, kept per browser; a pin whose model or piece is gone shows as **Missing** with **Remove** and is never dropped by itself. A starred material that no longer exists shows the same way under Favourites (material stars are kept in the house file). Under the inspector's title the floor line is now a trail (`trail.ts`): Floor or Site › Room › what it stands on › the thing, or Floor › Wall › Door. Each step selects (the floor clears the selection and opens House) and outlines on hover or focus; a hidden one, or one outside an isolated room, is greyed with the reason. Several selected: the part they share. It replaces the room's old “House › Rooms › name” line.
**Update (#217, #330): the command palette.** The Ctrl/⌘+K box (and the magnifier) also lists commands, before the things found in the house; `>` shows commands only, and with nothing typed: pinned (☆), the last 8 run, and suggestions for the selection. One list (`command-list.ts`) presses the controls and runs the actions that already exist; a command that cannot run is greyed, after the others, and says why. Keys: ↑/↓, Home/End on a row, → to its star, Enter, Escape. Names match in English and Swedish, with or without å ä ö. A new button or menu entry should get a line there (other names in `WORDS`; a shortcut comes from `shortcuts.ts`).

**Update (#332, #345): context menu and room isolation.** Right click without moving (the Select tool) selects what is under the pointer, unless it is already selected, and opens a menu there; a right drag still moves the view. On empty canvas: paste, fit, show all, show whole house, measure. Keyboard: the Menu key or Shift+F10 opens it at the selection (arrows, Home/End, type-ahead, Enter/Space, Escape). Touch: the **⋯** button in the tool bar, as a long press already drags. Entries are one list (`context-entries.ts`) that runs the existing actions; what a lock holds is greyed with the reason. **Isolate room** (menu, Properties, the search box: “isolate kitchen” or a room's name) shows one room with its walls and contents and frames it; **Show whole house** (chip, menu, Properties, or Escape with nothing selected) restores what was hidden before, the plan layers, the surroundings and the camera. Changing floor or going to the Site leaves it too. This session only.

**Update (#340): menu entries preview.** Resting the mouse on an entry (about 120 ms) or reaching it by keyboard draws what it would do: in the context menu Turn 90° (both ways), Duplicate, Delete, Hide, Flip hinge/swing, Split at joints and Paste; in **Selection** Hide and Split at joints; in **Arrange** align, space out and mirror. Leaving, another entry, Escape or closing takes it back; nothing is edited, saved or sent. An entry that asks, opens something or is locked shows nothing, and so does a touch.

**Update (#344): the selection's size.** A selected piece of furniture, device, lamp, stair, garden thing or block shows its width along its front, depth along its side and height (in the plan as a small line under the width; in 3D beside a vertical edge); several show the box round them, and a narrow window one label, “2.20 × 0.90 × 0.80 m”. “≈” and “Approximate” mark what is not in the file. It follows **Dimensions** in the plan's layers and the units, moves with a drag or turn, and gives way to the clearances.

**Update (#449): the Materials tab is a library.** Search (name, kind, paint code, a #rrggbb finds near colours), stars (☆, kept in the house file, listed first), 1 × 1 m swatches and a "Used in this house" chip. "Where used" lists the places by room and surface (choosing one selects it); "Replace…" previews what changes and what stays (whole house, a floor or a room), then does it as one undo step. A card still arms Paint.

**Update (tasks #170, #171, #172, #174, 2026-12-22): the view controls changed.** The sections below describe the audit as it was; the current controls are:

- **Top centre:** `3D · Plan` and Render. There is no Outside view. 3D shows its surroundings (the garden, site, terrain, and the floors below as context) by default; the **Surroundings** toggle (`#site`, C) turns them off to see the floor alone. The whole house with every floor (roofs, upper floors) is the **Site** level at the bottom of the floor switcher, or key **1**. An old `?view=outside` link opens the Site level.
- **Floor list, Roof** (#423): the top entry when the house has roofs or a roof level (PageUp from the top floor). The plan shows the roofs from above over the top floor, faint; 3D shows the house whole. Select picks a roof, dormer or roof window; the Roof tool (K) covers every roof and has **Rests on**; Select, Roof and Measure stay here, other tools go to the top floor. The top floor's plan has the roofs dashed.
- **Display options** (`#display-options`, the stack above the zoom buttons): Whole walls, Auto half walls, Surroundings, Drawing (plan), **Layers** (plan only: the layers table, labels, and the Terrain section at the Site level) and **Grid** (on or off; the title shows the spacing).
- **Section line** (#439): in More (floor levels; opens Plan). Two clicks and the side to look to (X flips). A selected line has a bar by it: name, Flip, Show section, Delete; its ends drag. Lines are a row in Display options > Layers (on when the house has any); walls and furniture win under the pointer. A selected wall has **Front view** in Properties (both faces, viewing only). Both drawings open over the viewport, follow edits and undo, and close with Escape.
- **Find in the house and collections** (#427): Ctrl/⌘+K or the magnifier in the top bar (the same box is the command palette, above). A phrase shows how it was read, asks when ambiguous, lists matches with room and floor; choosing one selects and frames it, **Select all** takes the shown floor's and counts the rest. **Save as collection** keeps the search live; **House ▸ Collections** (after the rooms) saves a selection as a fixed list, and has Select, Rename, Add/Remove selection and Delete, one undo step each; members that are gone are said. Rule-based (English and Swedish words), no AI.
- **A selected wall** (#433): **Offset**, **Extend** and **Trim** in the context bar and the inspector (no rail buttons; `tool-wall-edit.ts`). The bar then holds the choice of the three, and for Offset this wall or the joined walls, Copy or Move, and the distance; the preview is what a click (on touch: a second tap or Finish) does, one undo step, and Esc goes back to Select. On a phone the properties sheet steps aside meanwhile.
- **Settings** (`#settings-button`, a gear at the right end of the top bar): render settings. Today that is **Ambient occlusion** (3D only; disabled in the plan). There is no Show menu any more; nothing it held was dropped. **Dark drawing area** (#582, off by default, kept per browser) draws the plan (floor, Site, Roof), 3D, side by side and Compare on the plan dark while the dark theme is in use. Exports, printing and videos stay light. It also has **Theme** and **Language** (English or Svenska, #405: kept in this browser, reloads the page and asks first about unsaved edits; see [languages.md](languages.md)).
- **Render panel, Sun and time** (#265, #393; Simulated source): a date, a time-of-day slider (arrows 5 min, PageUp/PageDown, Home/End) with daylight and sunrise/sunset marked, and **Direct sun by window** for the floor shown (All floors lists each). Preview only: no undo step, nothing written to the file.
- **House tab** (#572): the house's name and **Next steps** (first room, doors and windows, furniture, map position; only what is missing), then folded groups remembered per browser: Language, Usual sizes, Rules, Plot and ground, Place on map, and further down the floor's own settings.
- **File menu** (#573): four groups, **Open** (new, open, recent, examples, drafts), **Save** (also earlier versions), **Export** and **Project** (renovation, assets, changes, Home Assistant; the note why there is no renovation view comes last). It never passes the window's bottom; a short window scrolls it.
- **Site level camera** (#569): the plot is fitted the first time each view mode is shown there, then left as chosen; the floors keep their own.
- **House ▸ Place on map** (#406, replacing the bare latitude and longitude fields): latitude and longitude (either field also takes a pasted pair), **Use Home Assistant's location** (only with a connection; shown first, written on **Use this position**), **From the survey** (only with `site.registration` in SWEREF 99 TM), **Remove position**, **North** with a compass picture, and the point on the house the coordinates belong to (x, y, **Pick on the plan** with Escape to cancel, **Reset to the origin**). Each change is one `site.set` `geo` and one undo step.
- **Render panel, Surroundings** (#406): **Map** (off until switched on; a note first says what the map service learns, once per service; disabled with a link to Place on map while the house has no position), **Neighbouring buildings** (only with `site.context`) and, under Advanced, the tile address ({z}, {x}, {y}; default OpenStreetMap). Kept in this browser, never in the house file. The map's credit shows bottom left.
- The Garden level (a floor below the entry) shows the outdoor context: the ground and the garden belong to the entry floor's model, so they stay visible when a floor above them is not looked at (#172).
- **Selection highlight** (#373): one blue line round a thing's outline on screen, fainter where something is in front of it, weaker on hover; no inner edges. A floor or ground surface gets a light fill and a line at its border. The plan uses the same colour.
- **Floors and ground** (#366): with Select, one click on a floor, lawn, paving or gravel is a click on empty space (no hover either). Double-click it, or click the room's name tag, to select it. The Rooms tool, the Site tools and the Site view select with one click, as does the plan when rooms are set to be picked first.
- **Add room by dimensions** (#402): **By size…** in the Rooms tool options, and **Add your first room** on a floor with neither rooms nor walls. A dialog asks name, width and depth (inside sizes, wall face to wall face; "35 cm" works), the floor's ceiling height only while the floor is empty (the format has none per room), and walls (on). With a room selected the new one goes Left, Above, Below or Right of it, flush, sharing one wall; else in free space near the middle of the view. One undo takes room and walls. Overlaps and walls in the way are refused.
- **Units** (#474): **Settings ▸ Units**: metres, centimetres, millimetres, feet and inches, or decimal feet, kept per browser. Labels, fields, snap steps, grid and scale bar follow; any field takes any unit (12'6", 150 cm). The house file stays in metres.
- **Floor openings** (#486): voids (double-height space, gallery) and loft hatches are drawn with the **Stairs** tool (U), whose first choice in the options is **Stair** or **Floor opening**. It is a mode, not another rail button: both cut the floor, and the rail has no room for one more. In that mode: **Void | Hatch**, **Rectangle | Points** and **Guard**; the digit keys pick the kind (as they pick the shape for a stair). Select picks an opening (its name tag still picks the room), drags it once selected, nudges it with the arrows, and Properties has kind, guard, name and size; Del removes it. The plan writes void or hatch in it, and room areas are net of openings, also in the room schedule and the house handbook (which says which rooms). A selected opening has handles (#494), with Select and in the Stairs tool's mode, plan and 3D: corners and sides of a rectangle; on an outline a side slides across itself and a corner takes both its sides, so every side stays along x or y. It moves live with its size shown, Shift keeps a corner to an axis, Alt turns snapping off, Escape puts it back, and one release is one undo step; too small or crossing itself is said and not written. A locked opening has none. In 3D a click into the hole selects the opening, also a hatch with no guard, unless something of the floor is in front.
- **Refusals** (#484): the editor says a refused change in plain words (`src/app/refusals.ts`); the CLI and agents keep the command's precise message.
- **Click, then drag** (#483): with Select a drag moves only what is already selected. A drag that starts on anything else moves the view and leaves the selection alone; the middle button and Space-drag always do. By touch, holding a thing for a moment takes it. **Settings ▸ Editing ▸ Drag without selecting first** brings the old way back.
- **Dragging is live** (#487): walls, doors and windows, roofs, dormers, chimneys, stairs, rooms and garden shapes move with the pointer in the plan and in 3D, with their measurements. Nothing is written until you let go; Escape puts it back.
- **Automatic dimensions** (#434): **Layers ▸ Labels ▸ Automatic dimensions** (plan, off until ticked, kept for this page like the other layers). The drawing's chains (#229): outside ones and room sizes; saved ones (#227) are shown whether this is ticked or not. With Select, where no object is under the pointer: click a dimension for **Hide** (or Delete), **Reset position** and **Show hidden dimensions** (also in Layers); drag it further out or in, or across its room (by touch once selected). Each change is one undo step. Figures with no room at the zoom are left out.
- **Dimensions that follow** (#440): the **Dimension** tool sticks to wall ends, corners and faces, opening edges and room sides, names the one under the pointer, and saves a linked dimension when the two can be measured (else the hand-drawn kind, and says it will not follow; Alt or Shift picks free points). Linked ones are always on the plan. With Select (or a drag in Dimension): drag the line in or out; the bar has **Text**, **Offset**, **Show measured value** and **Delete**, each one undo step; own text is italic and underlined. A broken one (red "?") says what is gone and offers **Link again** and **Delete**.
- **Arrange** (#422): with two or more things selected (Select tool), a button beside **Selection** (icon only on a phone) opens a small panel: align left, centre, right, top, middle, bottom; space out evenly each way (three or more); mirror left-right or top-bottom, with **Keep a copy** (the copies go to the right or below, and are selected). One press is one undo step. Doors and windows stay on their wall, walls and rooms stay, locked things stay, and a message says so; a confirmed place refuses the step. A drawn mirror line is not there yet.
- **Create with AI** (#418): in the Furniture tab when an AI is connected (`src/app/ai-furniture.ts`). Words, up to a few pictures, a link and known sizes in; a piece described as measured parts out, shown in 3D. Ask for changes, go back a version, name it, add it to "My furniture" (this computer, shared by your houses) and place it. Placing copies the description into the house file (`models:`), so the house never depends on the library. The house itself is never sent.
- **Place devices…** (#420; a button in the Devices tool's options, only with the development server): the panel lists Home Assistant's devices that are not on the plan, by room, with "N of M placed". Choose one, then click the plan or 3D (or pick its room or door and press **Place there**, which has the keyboard focus); the next follows. One device is one undo step. **Skip** and **Bring back** are kept per house (only until reload for a house not served by the dev server). A panel tab or **Close** gives the panel back. Each row shows how the device will look (#459): the button opens the fitting looks, **More…** (all, with search) and **Create with AI…** (when an AI is connected); **Use a drawn one…** links the device to an unbound lamp, TV or speaker instead. Properties of a placed lamp or device has **Look → Change look…**.
- **Rules** (#438): "Keep centred on its wall" in a door's or window's Properties, and the list of all rules (also gaps and terrace heights) in the House tab, where each can be removed. They hold for every edit, in the same undo step.
- **Practice lesson** (#402): from the start screen ("New here? Try the practice lesson") or the `?` sheet. Six steps that tick themselves from the practice house (add a room, a second beside it, a door between them, a window, furniture, look in 3D), each with **Show me**. A column beside the drawing; on a phone a strip above it with the current step. Closing keeps the progress and the practice house in the browser (never in YAML). Opening it asks about unsaved changes like any other house.
- **New house** (start screen, File menu; #425) opens a dialog (`src/app/new-house.ts`): a name, **Empty house** (chosen from the start, so Create or Enter gives the empty lot as before: no walls until the first room or wall) or a template (`src/core/templates.ts`) with its few questions, a plan per floor and of the plot that redraws as they are answered, and notes on what had to change to fit. Cancel keeps the open house; unsaved changes are asked about on Create.
- **Project folders** (#398): **Open house folder…** reads `project.yaml` (`format: home-studio-project`), opens its `house` file and names the house after the project. `private/` and `history/` are never read. A broken or newer manifest is reported and the open house stays. Other folders open as before.
- **Save as project…** (#398; File menu, Chrome and Edge, not in Home Assistant): asks a name (the house's), then a parent folder, and makes `Name.hstudio/` with copies of the house, its models and images; the originals are untouched and private files are not copied. Files that cannot be read are listed before anything is written. An existing folder is never written into. The editor then works in the new project, keeping undo.
- **Earlier versions…** (#424, on #306; File menu): the saved versions of this house with time, name and what has happened since, **Save a version** with a name, a look at one (plan per floor, differences to the open house in words) and **Restore as a copy**, which opens unsaved work named `Name (restored date)` after asking about unsaved changes; the house file and earlier versions are never written over. Saving also keeps the text it replaced, at most one per 10 minutes, and a failure never affects the save. The same `history/` (loose house: `<house>.history/`) as `home-studio snapshot`. Needs an opened house folder (Chrome, Edge) or an example house on the dev server; otherwise the dialog says why. Removing versions is CLI only (`snapshot prune`). **Show on the plan** (#585) marks what was added, removed, moved and changed between any two versions, or a version and the draft, on the plan with a list linked both ways, F8 and Shift+F8 for next and previous; view only. `version-marks.ts`, `version-plan.ts`.
- **Export drawing set…** (#426; File menu): a small dialog (paper A3/A4, scale, default A3 1:50; electrical plans, site plan and schedules, each offered only when the house has something for it) saves `<house>-drawings.pdf` of the current draft, unsaved edits included. A page that had to use another scale is named and the dialog stays open; a failure is said in the dialog. Built in the page, so it works in the static demo.
- **Export project archive** (#398, #411): a project keeps its layout and `project.yaml`, is named `Name-date.hstudio`, and never carries private files, history, built or hidden files. When the house says where it is (map position, neighbours), these are left out unless **Include the position** is ticked.
- **Open house folder…** in Safari and Firefox reads the folder without writing to it (private files unread); Save downloads.
- **Open recent** (#398; Chrome and Edge only, where files have handles): a File menu item that unfolds in place (click, Enter, or → and ←); the start screen shows the same entries as cards (below). At most 10 besides the pinned, newest first, with name, folder and time, and **Clear list**. Reopening asks the browser's permission if needed; a file that is gone or refused is reported, with **Remove from list**. Nothing is shown while the list is empty. Examples, archives and the practice house are never listed.
- **Start screen** (#305), in order and each only when there is something: **Unsaved drafts** (name, time, what differs from the file it started from; **Look** shows its plan and differences and opens nothing, **Restore** writes back to that file when a recent project still holds exactly it, **Discard** asks, naming it), **Your projects** (cards with a plan drawn in the browser on open and save, folder or file, when opened; pin, at most 10; remove with **Undo**, never a file; **Clear list** keeps pinned; **Earlier versions…** on folders without opening them; a moved folder says so and offers **Choose the folder again…**, keeping pin and picture), New house / Open file / Open folder, then the examples (a picture once opened in this browser: nothing is fetched for one). No Home Assistant or publishing status: none is kept in the browser. A house that names files it cannot read gets a bar above the drawing: the files, **Choose the house’s folder…** and **Show without the missing models** (the file is not changed). `home-logic.ts`, `recent-ui.ts`, `recovery-ui.ts`.
- **Draft offer** (#398): opening a house with a draft that started from exactly that file shows a banner above the drawing with the draft's time, **Restore** and **Ignore** (Esc). Nothing is restored or deleted on its own. Restore keeps the opened file, so Save writes to it. Drafts of another version of the file stay under **Unsaved drafts** only.

Status of the rest of this document: proposal only. Nothing in src/ has changed. Written 2026-12-21 from the editor as it ran on that date, including the uncommitted work in index.html and style.css at the time.

Mockups: [docs/ui-mockups/editor.html](ui-mockups/editor.html). It is one static page that uses the app's real `style.css` variables, and you pick a state with `?s=wall|item|library|show|plan-walls|file|help|empty`. Screenshots:

| | |
|---|---|
| ![](ui-mockups/mock-1-select-wall.png) Select tool, wall inspector, 3D | ![](ui-mockups/mock-3-furniture-library.png) Furniture library with pictures and hover preview, plan |
| ![](ui-mockups/mock-4-plan-show-menu.png) The "Show" menu: layers, labels, grid | ![](ui-mockups/mock-5-walls-tool.png) Walls tool: options in the context bar |
| ![](ui-mockups/mock-2-item-inspector.png) Item inspector | ![](ui-mockups/mock-6-file-menu.png) File menu |
| ![](ui-mockups/mock-7-shortcuts.png) `?` shortcut sheet | ![](ui-mockups/mock-8-start.png) Start screen |
| ![](ui-mockups/mock-9-narrow.png) Phone, 390 px | |

## 1. Inventory (today)

**Top toolbar (`#toolbar`), left to right**
| Control | id / selector | Does |
|---|---|---|
| "home-studio" | `.brand` | Shows the name. Does nothing. |
| Open | `#open` | Opens a house file (Ctrl+O). |
| Folder | `#open-folder` | Opens the house's folder: the file and its models. |
| Examples… | `#examples` (select) | Opens an example house. |
| Save | `#save` | Saves (Ctrl+S). It is always green, even when there is nothing to save. |
| Save as | `#save-as` | Save as, or download (Ctrl+Shift+S). Saved to another folder, a house with an underlay image offers to copy the image there (choose that folder); if it is not copied, or the file is downloaded, a dialog says which file is missing (#377). |
| Tasks | `#tasks-button` (dev only) | Opens the tasks drawer. |
| ↶ ↷ | `#undo` `#redo` | Undo and redo (Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y). |
| Select · Move · Walls · Openings · Rooms · Paint · Measure | `#tools [data-tool]` | The tools: V M W O G P T. |
| Delete | `#delete` | Deletes the selection (Del or Backspace). |
| (tool options) | `#tool-options` | Walls: "outer" checkbox and thickness. Openings: kind and width. Rooms: rectangle or outline, and floor material. Place: item name, Rotate, Base, Repeat, Cancel. Underlay: Add or Replace image, Set scale, Make horizontal or vertical, Move, Trace walls (finds the walls in the picture, to keep or leave out, #590), Fade, Lock, Hide, Remove. On a phone these sit in four columns across the whole width, the properties panel is hidden while the tool is on, zoom and Fit move above the bar, and while points are picked only that mode's button shows (#377). |
| Snap | `#grid-step` | The snap grid: off, 1, 5, 10, 25 or 50 cm. |

**Viewport floats (`#viewport .float`)**
| Control | Where | Does |
|---|---|---|
| 3D · Plan | `#views [data-view]`, top centre | Switches view (3, 2). Outside was removed (#171); 1 is the Site level. |
| Context | `#site`, same pill | Shows the site and the floors below. Only in 3D. |
| Whole walls | `#whole`, same pill | Shows full-height walls (H). Only in 3D. |
| Realistic | `#realistic`, same pill (`#display-options`) | The editor's own 3D view with Render's light (#415): sun and sky for a date and time (`#realistic-bar`, top right), soft shadows in corners, lamps after dark. Every tool works as usual; marks are drawn on top, untouched. Kept in this browser; nothing is written to the file. Only in 3D. Small screens and weak graphics keep the plain view and say so. While something moves the corner shadows wait. |
| ⤢ | `#frame`, same pill | Fits the house (F); in the plan, also the underlay image while it is shown (#377). Shift+F fits the selection, but that is shown nowhere. |
| Views | `#views-button`, top of `#display-options` | Saved views (#387): a list with Save current view; press a name to show it; ⋯ has Rename, Update to current, up, down, Delete. 3D and Plan. Each change is one undo step; showing one is not an edit. Esc closes; a press on the view does not, so the camera can be set with the list open. |
| Film | `.film` in the Views panel | Tour (#404): Play tour (two views or more), Turntable (one orbit of the whole house, 24 s), then Pause/Resume and Stop. Stop, Esc, another button or the end puts the view back; a press or wheel on the view or a camera key keeps the camera where you take it. "Fly here" and "Pause" seconds are under a view's ⋯. Record video (720p or 1080p, MP4 else WebM, up to 2:00) shows the length first, then a box with progress and Cancel; no tools, labels, grid or selection in the picture. Plan views are filmed from above. |
| Floor buttons | `#floors`, bottom left | Changes floor (PageUp, PageDown). |
| Drawing | `#drawing`, bottom right, plan only | Switches between the drawn and the rendered plan. |
| Walls and rooms | Drag in the plan | Dragging a wall takes the rooms on it along (Alt at the press: the wall alone). In the Rooms tool, dragging an edge (or a corner of a one-rectangle room) takes its walls and the rooms on them along |
| Furniture | `#plan-items` | Shows or hides furniture. The same as the Furniture layer checkbox. |
| Layers | `#plan-layers` (details), `.layer-menu` | For each layer: shown, and "pick first". |
| Show coverage | Devices tool options; "Show coverage on the plan" in a sensor's Coverage section (`[data-coverage-toggle]`) | Plan only, off by default, kept in this browser. With the Devices tool or a motion sensor or camera selected: seen floor tinted, unseen hatched, each sensor's reach outlined (the selected one solid), and a card (`.coverage-card`, top right) with percent per room and the assumptions. Not in drawing exports. The Coverage section also sets type, field of view, range and direction. |
| Show light levels | Devices tool options; "Show light levels on the plan" in a lamp's Light section (`[data-light-toggle]`) | Plan only, off by default, kept in this browser; switching it on switches coverage off and the other way round. With the Devices tool or a lamp selected: lux 0.8 m above the floor in six bands with contour lines and numbers, and a card (`.light-card`, top right) with each room's average and lowest lux, its target and the assumptions. Not in drawing exports. The Light section also sets output, colour temperature, beam angle or profile (a strip: output per metre and direction). |
| Speakers and listening places (#325) | Devices tool (Device, kind speaker or Listening place); Properties → Sound (`.audio-fields`) | Direction, sound height, and for a speaker "Stereo pair with" (one undo step for both) and Side. The estimates below them (distance, angle, blocked path with a button that selects what is in the way, pair evenness) are from the plan only; Home Assistant's player states are not shown. In Plan, while one is selected: lines from the listening place to its speakers, dashed when blocked, with the angle. Layers → Audio draws the same on the plan all the time (and in drawing exports). View only. |
| Rain runoff | Site plan, view layers menu, Terrain section (`#terrain-runoff`) | Only with terrain, off by default, kept in this browser. Downhill arrows, lines where much water runs, hatched basins (B1..), triangles at doors at risk (D1..) and a card (`.runoff-card`, top right) listing them with the assumptions. Not in drawing exports. |
| Room labels | `#room-labels` | Shows or hides room name and area tags. |
| Grid · 50 cm / Grid off | `#grid-visible` (a button in `#display-options`) | Shows or hides the grid. It is visible in every view, even on the empty start screen. |
| Unsaved drafts bar | `#restore`, top centre | Restore, Restore with folder, or Discard a draft. |
| Start card | `#empty` → `#new-house` | New house. Opening a file or an example is not offered here. |
| Scale bar | `.scale-bar`, plan | In plan view it sits under the floor switcher. |

**Right panel (`#panel`)**
- Nothing selected: the house name, the floor name, the room list (`.room-list`), "Place furniture" (a search box and a two-column list of names and sizes, 184 px high), the floor's raw keys (id, name, z, height, facade, each with an ×), and "Add a floor above" (an empty one, the same outer walls, or a copy).
- Wall: the title "Wall ground.walls[0]", the path "floors › 1 › walls › 0", the length, openings as buttons ("window @ 1.2"), raw keys `from`, `to` and `outer`, Delete, and "add a key".
- Opening: "Window in ground.walls[0]", the keys type, offset and width, "Select wall", Delete, and "add a key".
- Room: "← All rooms", the area card with the HA area, the keys key, name, "HA area ID", temperature and points (as number pairs), the floor material, Delete, and "add a key".
- Item: an "Above floor (m)" box (Base, Height, Top, world top), then type, at, rot, size, material, name, then Turn 90°, Turn −90°, Delete, and "add a key".
- Paint tool: `#paint-options` above all of this, with six palettes, a material or hex field, and a colour well.

**Status bar (`#status`)**: the tool hint (long, cut off on narrow screens), the pointer x and y, the build timing ("build · 109 ms · 2/2 floors · 8 ms"), and the file label with "•" when there are unsaved changes.

**Tasks drawer** (`#tasks-drawer`, dev only): a 340 px drawer that covers the panel. It has title, details, label chips, "attach screenshot", "attach context", Add task, a filter, the list, and the detail view.

**Keys and gestures that appear nowhere in the interface:** Space-drag pans, middle-drag pans, right-drag pans; R and Shift+R turn an item; Shift+F fits the selection; Shift-click in Paint picks up a material and Alt-click paints a whole wall line (a plain click paints the section bounded by wall junctions and floor-to-ceiling openings); Shift turns snapping off; Alt keeps an item off the walls; Enter, Backspace and Escape while drawing; Ctrl+Y; PageUp and PageDown. Choosing a furniture card starts a hidden "place" tool, and while it runs no tool button is lit.

## 2. Problems

**Unrelated things side by side (the owner's #20 and #22)**
1. The top bar mixes file actions, the tasks drawer, history, tools, an action (Delete), tool options and the snap setting in one row that wraps.
2. The view pill mixes three different kinds of control: modes (3D, Plan, Outside), toggles (Context, Whole walls) and an action (⤢). Toggles appear and disappear between views, so the mode buttons move under the pointer.
3. View settings are spread over three places: the top pill, the bottom-right pill (Drawing, Furniture, Layers, Room labels, Grid) and the toolbar (Snap). Grid visibility and snap step are related but sit at opposite corners.

**Layout jumps**
4. Choosing Walls, Openings, Rooms or a furniture card adds tool options to the toolbar. The row then wraps (Snap drops to a second row), the toolbar grows from 48 to 86 px, and the canvas resizes.
5. Paint puts its palettes above the inspector, which pushes the house overview down.

**Duplicates**
6. Delete appears in the toolbar, in the panel and on the keyboard. The toolbar one belongs with the selection, not the tools.
7. "Furniture" in the plan pill and the Furniture layer checkbox do the same thing.
8. Grid has a visibility toggle (`#grid-visible`) and a separate step (`#grid-step`).

**Unclear labels**
9. "Folder" (open the house's folder?), "Context" (it means the site and the floors below), "⤢", "Drawing", "Pick first", "Openings" (people say doors and windows), and "outer".
10. Inspector titles and paths read like the file, not like the house: "Wall ground.walls[0]", "floors › 1 › walls › 0" (the 1 is an array index, shown on the ground floor), and raw keys such as `from`, `to`, `rot`, `at` and `points`. Numbers have no units. Every row has an × that removes the key from the file. It is easy to hit and its meaning is unclear.
11. Save is highlighted even when the house is clean. Whether there are unsaved changes shows only as a "•" in the status bar.

**Missing affordances**
12. The furniture catalogue shows only when nothing is selected. To place something you must first deselect. It has no pictures (#19) and no categories, and its height shows only 6 rows.
13. There is no help and no list of shortcuts. Several gestures (section 1) cannot be found.
14. No zoom buttons. No way to fit the selection with the mouse.
15. The start card offers only "New house". Examples and Open are in the toolbar.
16. The tools are active while no house is loaded. The Grid button shows on the start screen.
17. Keyboard camera movement is missing (#23).

**Narrow windows** (≤ 820 px, see 17-narrow-390)
18. The toolbar wraps to four rows, about 230 px. The view pill wraps with ⤢ on its own line. The 3D view gets about 250 px and the hint is cut off.

## 3. Proposed structure

The layout follows the usual pattern of modelling and floor-plan apps (SketchUp, Sweet Home 3D, Figma, Blender): **a thin top bar for the document, a tool rail on the left, a context bar with the active tool's options, view controls floating on the viewport, and the inspector on the right.**

```
┌ hs  File▾  Bungalow ● [Save]  ↶ ↷ ─────────────────────── Tasks⁹  ? ┐  top bar: document, history, help
├────┬─ ▸ Walls  [Inner|Outer]  Thickness [0.12 m] ── hint ───┬─────────┤  context bar: the active tool
│ V  │ Floor          [3D|Plan|Outside]    [Whole walls][Surr.][Show▾] │ Properties│Furniture│House │
│ M  │ ▣ Ground                                                 │         │
│ ── │ ▢ Basement                                               │ inspector│
│ L  │                      viewport                            │   or    │
│ O  │                                                          │ library │
│ G  │                                                          │         │
│ I  │ 1 m ├──┤                                      [− + ⤢]    │         │
│ P T│                                                          │         │
├────┴─ x 7.12 y 5.36 m ────────────── ☑ Grid 50 cm · Snap 5 cm▾ · file ─┤  status bar
```

### 3.1 File and house: top bar, left
- **File ▾** is one menu: New house, Open file… (Ctrl+O), Open house folder…, Examples ▸, Save (Ctrl+S), Save as / download… (Ctrl+Shift+S), and Unsaved drafts (which replaces the floating restore bar once a house is open).
- Next to it, **the house name** with an orange dot when there are unsaved changes, and "example · unsaved" or the file name in grey.
- **Save** is filled only when there are unsaved changes. Otherwise it is plain or hidden.
- The **start screen** (no house) is a card with New house, Open file and Open folder, the examples as buttons, and the unsaved drafts with Restore and Discard. The tool rail is disabled and the view controls are hidden.

### 3.2 History: top bar, after File
↶ and ↷ as icon buttons, with tooltips that give the shortcut.

### 3.3 The view: floating on the viewport (#22)
- **Top centre: the view switcher only.** 3D · Plan (Outside was removed in #171), with an icon and a label. It is a segmented control, has nothing else in it, and never changes width.
- **Top right: what to show.** Toggles that apply to the current view, followed, in the first proposal, by **Show ▾** (replaced in #174 by Layers and Grid in the display options, and Settings in the top bar):
  - 3D: **Whole walls** (H) and **Surroundings** (C; the new name for "Context": the site and the floors below).
  - Plan: **Drawing** (the drawn or the rendered plan).
  - Show ▾ (a popover): the plan layers table (Shown, and "Click picks first", which is today's "Pick first"), Labels (room names and areas, the dimensions of the selection), and Grid visible. Today's `#plan-items` "Furniture" button is the Furniture row here.
- **Top left: the floor switcher.** A vertical list labelled "Floor", highest floor on top, like a lift panel. It sits close to the view switcher, and it frees the bottom-left corner for the scale bar.
- **Bottom right: navigation.** Zoom − and +, and Fit (F; Shift+F fits the selection).
- **Bottom left:** the scale bar, plan only.

### 3.4 Tools: one palette, the left rail
Icon above a short label, shortcut letter in the corner, grouped:

| Group | Tool | Key | Notes |
|---|---|---|---|
| Pick | Select | V | |
| | Move | M | Moves and turns items. |
| Build | Walls | **L** (was W) | W is now used for the camera (#23). |
| | Doors & windows | O | Today "Openings". |
| | Rooms | G | |
| | Furniture | **I** (new) | Opens the Furniture tab and focuses its search. The hidden "place" tool belongs to this button, so something is always lit. |
| Finish | Paint | P | |
| | Measure | T | |

- **The context bar** (38 px, always there, never wraps) shows the active tool's name, its options, and on the right a short hint that ends where the space ends. The long hint moves out of the status bar.
  - Walls: Inner | Outer, Thickness [m].
  - Doors & windows: Window | Door | Opening, Width [m].
  - Rooms: Rectangle | Outline, Floor [material].
  - Furniture: Place: *name*, Turn (R), Above floor [m], Keep placing (today "Repeat"), Esc cancels.
  - Paint: the current swatch, the material field, "Whole wall line" and "Shift-click picks". **The palettes go in the Properties tab** as the tool's picker. That is the one exception, because the palettes need room.
  - Select or Move with a selection: what is selected ("Wall · Living room south").
- **Delete leaves the tool palette.** It stays in the inspector footer ("Delete wall  Del") and on the Del key.

### 3.5 The panel on the right: Properties · Furniture · House
Three tabs. The panel never covers the canvas.
- **Properties** shows the inspector for the selection. With nothing selected it shows the active tool's picker (Paint) or a short "Select something…" with a link to House.
  - Header: icon, friendly name, and where it is ("Outer wall · Ground floor · south side"; "Sofa · Living room"). The file path appears only under *Advanced*.
  - Five sections for every kind of selection, in this order, empty ones not shown, folding remembered (#216, `panel-sections.ts`): **Geometry** (size, position, kind), **Appearance** (finish, look, covering, light), **Relationships** (doors & windows, related things, notes and links, circuits, inventory), **Home Assistant** (area, entity, installation history), **Advanced** (collapsed: the raw keys, the "add a key" row, and the per-key × that removes a key). Several selected things (`panel-multi.ts`) show only the fields they all have: "Mixed" when they differ, one undo step, "Some set here" and reset.
  - Footer: the actions for this kind (Turn, Select wall, Duplicate later) and **Delete** in red.
  - Room: today's area card stays at the top. "← All rooms" becomes a breadcrumb (House › Rooms › Living room).
- **Furniture** is the catalogue (section 4). It is always reachable, with or without a selection.
- **House** is today's "nothing selected" view: the house and floor names, the room list, the floor settings with units, and "Add a floor above".

### 3.6 Status bar
Pointer x and y · spacer · **☑ Grid 50 cm · Snap 5 cm ▾** (visibility and step together; Snap leaves the toolbar) · the file label · the build time (grey; dev only, or on hover).

### 3.7 Task list and help: top bar, right
- **Tasks** (dev server only), with a badge counting the open tasks. The drawer opens over the panel as it does today. Keep `#tasks-button` and `#tasks-drawer`.
- **?** opens the shortcut sheet (section 5). Later it can also link to docs/format.md.

### 3.8 Narrow windows (≤ 820 px)
The top bar keeps the logo, File, the house name with its dot, undo, redo, Tasks and ?. The tool rail turns into a **bottom tab bar** of icons with small labels (on the smallest phones, Paint and Measure go under "More"). The panel becomes a sheet of about 34vh under the viewport. The view and Show pills keep their icons and drop their labels. The status bar is hidden.

### 3.9 Outdoors and site planning (#21): where it fits
Not designed in detail here. The site is a **floor-like level called "Site"** in the floor switcher, at the bottom of the list below the basement. Choosing it:
- makes **Plan** show the plot from above (boundary, ground, paths, terrace, planting) with the house footprint greyed out. That is the 2D outdoor plan the owner asks for. 3D and Outside work as usual.
- swaps the Build group of the tool rail for **site tools**: Paths and roads (a polyline with a width and a surface), Areas (lawn, gravel, terrace, water), and Plants and objects (the Furniture tab, filtered to outdoor items). Select, Move, Paint and Measure stay as they are.
- leaves the context bar and the Properties inspector the same (path width and surface, area material). Nothing new is needed in the top bar.

This keeps a single model: **floor = where you work; tool = what you do**.

## 4. Furniture library (#19)
The Furniture tab: see mock-3-furniture-library.png.
- **Search** at the top: "Search furniture, e.g. sofa, 2 m, kitchen". It matches the name, the category and the size, as `searchCatalogue` does today. Enter places the first match.
- **Category chips:** All, Living, Dining, Bedroom, Kitchen, Bathroom, Office, Basics (from `catalogue.ts` `groups`), and later Outdoor.
- **Recently placed** (#341): the last six things really placed, newest first, without duplicates, shown when nothing is searched: a catalogue type, a kit, Library or house model at the size it was placed, or one of your own pieces, each with its picture and name. A click places the same again. A cancelled placement is not remembered; an entry whose model or piece is gone (or belongs to another house) is left out. Kept in this browser.
- **Grid of cards, three columns:** a square picture (transparent WebP about 256 px, on `#f3f4ef`), the name (one line), and W × D in metres. When nothing is searched, the cards are grouped under category headings with a count ("Living · 9").
- **Hover preview** (after about 300 ms, or on keyboard focus): a 250 px popover next to the panel with a large picture, W × D × H, the category, "Kit (simple shape)" or "Built-in model", and "Click, then click in the view, or drag onto the plan".
- **To place:** click a card to start Furniture placement, or drag a card onto the viewport to place it where it is dropped. The arrow keys move through the grid and Enter places.
- **No picture:** the card shows the item's plan symbol (from `plan-items.ts`) or "no picture", so items without a thumbnail never break the grid.
- **Data:** `src/app/thumbs.ts` `thumbUrl(type)` (from the thumbnails worker; it returns `library/thumbs/<id>.webp`, or null when there is no picture) gives each card its picture. Nothing needs to be added to `CATALOGUE`. The mockup uses `library/kenney/thumbs/*.webp` as stand-ins.
- Keep `[data-place="<type>"]` on every card. The tests use it.

## 5. Keyboard shortcuts (#23) and the `?` sheet
The rule: **letters are tools, digits are views, the camera uses WASD, Q, E and the arrows, Ctrl is for the file and history.** The new or changed keys are in bold.

**Update (#575): one spelling.** `shortcuts.ts` writes keys once ("Mod+Shift+S") and `keymap.ts` spells them for the computer: ⇧⌘S on a Mac, Ctrl+Shift+S elsewhere, in the sheet, the File menu, tooltips, menus and the command box. The letters on the tool rail come from the same table. Every letter is taken, so Dimension, Underlay image, Guides and Section line have none; the `?` sheet lets one be given.

| Area | Keys |
|---|---|
| Tools | V Select, which also moves and turns things (#360; M is its old key) · **L Walls** · O Doors & windows · G Rooms · **I Furniture** · P Paint · T Measure |
| Views | **1 Site level** (was Outside, E) · 2 Plan · 3 3D · PageUp and PageDown change floor · H Whole walls · **C Surroundings** · F Fit · Shift+F Fit selection |
| Camera (#23) | **W A S D or the arrow keys pan** (screen-relative: in plan, up, left, down, right; in 3D, along the ground in the camera's direction) · **Shift: faster** · **Q and E orbit left and right** (3D) · **+ and − zoom** · Space-drag, right-drag and middle-drag pan with the mouse. Hold a key to keep moving, at about 40 % of the visible width per second, with a short ease-in. |
| Selection | Del delete · R and Shift+R turn · **arrows nudge what is selected by one snap step** (Shift: ten, Alt: 1 cm; with nothing or a room selected they pan) · **Ctrl/⌘+C, V, D copy, paste at the pointer, duplicate** · Enter types a distance to a wall · Esc cancels a draft, then deselects · Shift+H hides: hidden or isolated things are not drawn, picked, grabbed or snapped to until Show all (saving and exports keep them) |
| Drawing | Enter or double-click finishes · Backspace removes the last point · Esc cancels · the same while drawing and dragging (#360): hold Shift: along an axis · hold Alt: no snapping · hold Ctrl/⌘: copy furniture. Alt already held at the press keeps its own meaning: a wall leaves its neighbours, a room edge gets a corner |
| File | Ctrl+O · Ctrl+S · Ctrl+Shift+S · Ctrl+Z · Ctrl+Shift+Z or Ctrl+Y |
| Help | **? shortcut sheet** · **N add a task** (dev; opens the drawer with the title focused) |

Notes:
- **Walls moves from W to L** (L is SketchUp's line key) because the owner asked for WASD. **Outside moves from E to 1**, because Q and E orbit in 3D. Both moves are breaking, and the `?` sheet and the letters on the tool rail make them easy to find.
- No key does anything while the focus is in an input, a select or a textarea. `main.ts` already checks `typing`, and the camera keys must check it too.
- Camera keys run in a `requestAnimationFrame` loop while a key is held (keydown adds the key to a set, keyup and window blur remove it). They call the controls' pan and rotate, so damping and limits still apply.
- **The `?` sheet** (mock-7-shortcuts.png) is a modal with three columns that closes with ? or Esc. Render it from one `SHORTCUTS` table in a new `src/app/shortcuts.ts`. The keydown handler uses the same table, so the sheet and the keys never drift apart. Tooltips (`title`) take their key text from it too.

## 6. Implementation plan
Each step is small and can be tested on its own. **Files** lists what the step touches. Start a step only when no one else owns those files (another worker holds main.ts, panel.ts, viewport.ts, tools.ts and plan*.ts as of 2026-12-21). After every step run `bun run typecheck`, `bun test` and `bun run test:browser`, and take a screenshot.

**Ids the browser tests use. Keep them all** (from `test/browser/*.ts`): `#undo #redo #save #save-as #file #delete #drawing #plan-items #plan-layers summary [data-layer=…] [data-active=…] [name=active-layer] #tasks-button #tasks-drawer #task-title #task-body #task-shot #task-ctx #toast #plan-paper .plan-walls [data-tool=select] [data-place=…] .room-list button .room-details .room-tag .label #elevation-top #elevation-base #room-mode canvas`. The tests also press `v m o p t f 2 3 w PageUp PageDown Shift+F Escape Enter`.

1. **Shortcut table and `?` sheet.** Add `src/app/shortcuts.ts` (the table, the sheet as a DOM builder) and `src/app/help.css`. Change `index.html` (a `#help-button`) and `main.ts` (handle `?`; take tooltips from the table). The tests do not change.
2. **The top bar becomes File ▾ and history.** Change `index.html`, `style.css` and `main.ts` (the File menu builder; the house name with the dirty dot; Save filled only when dirty). **Keep `#open`, `#open-folder`, `#examples`, `#save` and `#save-as` as the menu entries** (Save stays a visible button as well), so the tests still find them. `#file` stays in the status bar. Tests: none, as long as `#save` and `#save-as` can be clicked. If they move into the closed menu, the tests open the menu first.
3. **Left tool rail and context bar.** Change `index.html` (`<nav id="tools">` holds the same `[data-tool]` buttons with icons, `#tool-options` moves into a new `#context-bar` above the viewport), `style.css` (`main` gets three columns), `main.ts` (setTool lights a Furniture button for `place`; the hint moves to the context bar) and `tools.ts` (options markup: segmented controls with units; **keep `#room-mode`**). `#delete` moves out of `#tools` into the status bar or is removed from view; **keep the element** (hidden is fine), because a test clicks it. If it must go, change that test to press Del.
4. **View pills apart (#22).** Change `index.html` (`#views` keeps only `[data-view]`; a new `#show` pill holds `#whole`, `#site`, `#drawing` and the Show popover; `#frame` moves to a new `#nav` pill with zoom in and zoom out), `style.css` and `main.ts` (the visibility rules in `showRooms` and `setView`). `#plan-layers`, `.layer-menu` and the `[data-layer]` and `[data-active]` inputs move inside the Show popover **with the same ids**. `#plan-items` stays as a hidden alias or becomes the Furniture row; the test clicks it, so keep it as a visible toggle inside the popover. `#room-labels` and `#grid-visible` go into the popover as well. Test change: `#plan-layers summary` may need to open the Show popover first.
5. **Floors at the top left, scale bar free.** Change `style.css` (`#floors` position, a "Floor" label, highest floor first) and `main.ts` (`renderFloors` order). The tests do not change; they use PageUp and PageDown.
6. **Status bar: grid and snap together.** Change `index.html` (`#grid-step` moves to the status bar; a grid checkbox goes next to it), `style.css`, and `main.ts` (`vp.onGrid` writes the label). The tests do not change.
7. **Camera keys (#23) and the new letters.** Change `main.ts` (the held-key loop; L for walls, I for furniture, C for surroundings, 1 for outside, Q and E orbit, + and − zoom, arrows nudge in Move), maybe `viewport.ts` (a `panBy(dx, dy)` and `orbitBy(deg)` helper on the controls), and `shortcuts.ts`. **Test changes:** `test/browser/editor.ts` lines 257, 563 and 653 press `'w'` for Walls, so change them to `'l'`. Add a test: hold `d` for 300 ms in plan and check that the camera target moved and the file did not change. Check that typing "wasd" in `#task-title` does not move the camera.
8. **Panel tabs: Properties, Furniture and House.** Change `panel.ts` (split `render` into `renderInspector`, `renderLibrary` and `renderHouse`; tabs), `style.css`, and `main.ts` (I and the Furniture button switch the tab). Keep `.room-list button`, `.room-details` and `[data-place]`. Test change: anything that expects the catalogue with nothing selected must click the Furniture tab or press I first.
9. **Friendly inspector.** Change `panel.ts` (a table from kind to sections; labels and units; Advanced collapsed holding the raw keys, "add a key" and the ×), and `elevation.ts` (it becomes Position › Above floor; **keep `#elevation-top` and `#elevation-base`**). Use `type="text" inputmode="decimal"` for numbers so they show "2.50", not "2,5" in a comma locale, while parsing both. The tests do not change.
10. **Furniture library with pictures (#19).** Change `panel.ts` (with pictures from `thumbs.ts` `thumbUrl`) or a new `src/app/library.ts` (the grid, chips, recent row, hover preview, drag to the viewport); `style.css`; and `main.ts` (a drop on the canvas calls `place.choose` and then places at the drop point). This step needs the thumbnails from the other worker. Keep `[data-place]`.
11. **Start screen.** Change `index.html` (`#empty`: Open, Open folder, examples), `main.ts` (`showDrafts` writes into the card instead of the `#restore` bar while no house is open; the tool rail is disabled while `!ed.doc`), and `style.css`. **Keep `#new-house`.**
12. **Narrow layout.** Only `style.css`: the bottom tab bar from the same `#tools` nav, the sheet panel, the pill labels hidden. Check at 390 × 844 and 800 × 900.

Steps 1, 5 and 6 are independent and small. Steps 3, 4 and 8 need main.ts and index.html. Step 7 depends on step 1 for the sheet but can ship without it.
- **Electrical points** (#435): **Devices** (B), Place **Electrical point**, a kind and a height above the floor (empty: the kind's usual one). A click puts it on the wall face under the pointer; drag it along or to another wall; Delete, Ctrl/⌘ C, V, D work. The **Electrical** row of **Layers** shows the points on the plan (off unless the tool is placing them; off: not drawn, not clickable). A selected point's Properties hold its fields, circuit and (switch) lamps; **Circuits** (also in the House tab) lists each circuit with its points and warnings, and adds, renames, fills (**Add selected**, Shift-click selects several) and deletes them. Planning help, not an approval of an installation.
- **Inherited and set-here values** (#346): a Properties or House field that may be left out shows what it falls back to as muted placeholder text, with the source on hover and for screen readers ("From the floor: 0.20 m"). Set on the object (also when equal): a dot and a **Reset** button, one undo step. Not set, from the floor or house: a button that goes to that field (House tab: **Sizes on this floor**, or **Usual sizes**). Several of one kind selected: "Mixed" and "Some set here"; Reset and typing apply to all. Emptying a set field also resets it. The rules are `src/core/inherit.ts`, shared with the model builder; certainty marks (confirmed/guessed) are a different thing and still guard a reset.

**Own models (#343).** A `.glb` file dropped on the drawing (plan or 3D), or picked with *Model file (.glb)…* in the Furniture tab, is shown under the pointer like any furniture. *File is in* says what one unit of the file is (metres, centimetres, millimetres or inches; the likely one is chosen). The file is copied to `models/` beside the house at the first placement, never over another file; Esc leaves nothing behind. Where nothing can be written, the editor says where to copy it. Pictures (textures) are not drawn, only colours. Compressed files (Draco, Meshopt) are refused.
- **X-ray** (#337, 3D only): hold the key left of 1 (§ or `) or press the **X-ray** button by the view controls: walls, doors, windows, roofs, ceilings, the slabs above and big furniture turn see-through and clicks go through them; what is selected stays solid. Release, lost focus, Escape, a view or floor change and Render let go. Enter on the button and the command box toggle it. Nothing is saved. X stays the door flip.
