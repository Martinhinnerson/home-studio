# Finding things in the editor: review and plan

Review of 2026-12-26 (main at 598153b), made in the running editor with a made-up two-storey house with a shed, at 1440, 1280 and 390 px, in English and Swedish. It is a proposal: nothing in `src/` was changed. Older audit and the list of what each control does: [ui-menus.md](ui-menus.md).

**Update (#756):** studies have their home: the **Studies** button lists the ones the editor had, and heat loss, Wi-Fi, Zigbee and Thread reach, and cut and fill, which were on the command line only.

## The short answer

1. **What cannot be done in the editor?** Little that an owner needs, but some of it is basic: a floor cannot be deleted or moved, a balcony, porch roof, ramp or carport cannot be added, neighbours, the property line and ground heights cannot be fetched, and heat loss, radio reach, cut and fill, the shopping list and the room recipes (kitchen, bathroom, terrace, garage) exist only on the command line. The rest of the command line (Home Assistant upkeep, conversions, agents' tools) is rightly there.
2. **What is there but hard to find?** Most of what is asked about. The cause is not too few menus but four habits: **icons without words** (eight display buttons and the search), **things that come and go** with the view, level, tool or selection, **viewing choices kept inside tools and modes** (light levels in the Devices placing tool, the date in Realistic, the map in Live) and **several names and places for one thing**. A command palette exists (Ctrl/⌘+K) and nobody would know: it is a bare magnifier called "Find in the house", and opened empty it offers Walls, Rooms, Furniture, Plan and 3D, which are already on screen.
3. **How instead?** Each kind of thing gets one home with a word on it, the homes never move, and Search says where each thing lives: **draw** in the left rail, **show** behind one Show button, **studies** behind one Studies button, **about the house** in the House tab, **files** in File, **history** in one History button, **preferences** in Settings. Search becomes a visible field, "Search or run a command  ⌘K". Steps are in the last section; the first three are small.

## Findings

Each: where · how to see it · why it matters · proposal.

**1. The command palette is not recognisable.** Top bar, right: a magnifier with no word; tooltip "Find things and commands", label "Find in the house", placeholder "Lamps in the kitchen, or a command". The shortcut is shown nowhere but the `?` sheet. Opened empty it lists five tools already on the rail and one line of small text. Typing "command" or "palette" finds nothing. On a phone the rows show keyboard letters. · An owner who asks for a palette has one and cannot tell. · A field with words and the shortcut in the top bar (phone: the same field, shorter); empty, it shows the recent commands and then the editor's whole contents by home ("Show · whole walls, roof, map, sun… 19"); every row names its home on the right ("Studies ▸ Light levels"), so using Search teaches the places.

**2. Search does not know a third of what was asked.** 62 everyday words were typed. Nothing for: light levels, lux, coverage, map, neighbours, warnings, problems, check, add floor, delete floor, rename house, position, date, weather, cost, schedule, video, layers, settings, ceiling height (Swedish: ljusnivåer, karta, grannar, varningar, lägg till våning). Wrong first answers: "map" → Open house folder, "rain" → In the walls, "tour" → Contour lines, "settings" → Home Assistant…, "sol" (sun) → chairs. · The palette is the safety net for everything hidden; holes in it are the worst holes. · Give every button, tick box and House-tab action a row and other names; match from the start of a word.

**3. Search refuses where it could help.** "add building" → Building, greyed, "Go to the site first"; "whole walls" in Plan → "Not in this view"; a layer in 3D → "Plan view only". · The person has said what they want; the editor knows the way and does not take it. · The command switches level or view itself and says so in a message with Undo-like **Back**.

**4. Eight display buttons without words, a different set in each view.** Right edge, above zoom. 3D on a floor: Saved views, X-ray, Whole walls, Auto half walls, Surroundings, Realistic, Walk, Grid. Plan: Saved views, Drawing, Layers, Grid. 3D at Site: Saved views, X-ray, Realistic, Walk, Grid (Whole walls and Surroundings are gone). Camera back appears on top when there is somewhere to go, so the others move down. Same at 1440 px: the extra width is not used for words. · "Turn on whole walls" and "see the sun" start with guessing icons; a button learnt in one view is missing in the next. · One **Show** button with a word, opening one list that is the same in every view (finding 5).

**5. Display choices are in seven places.** The display stack; Layers (plan only); the Realistic card (date, time, weather, lamps); Live ▸ Surroundings (map, neighbours); Settings ("Ambient occlusion", "Show what is in the walls", which sits under the heading *Side panel*); the status bar (a second Grid tick box, Snap); and tools' option bars. · Nobody can say where "what I see" is decided. · All of them in the Show list, in five groups: The house · Around it · Light · On the plan · Help lines. Rows that do not apply are grey, say why and offer **Switch**.

**6. Studies have no home.** Sun hours by window: Live, and folded in the Realistic card. Light levels and sensor coverage: tick boxes in the option bar of the Devices *placing* tool (plan only) and in a lamp's Properties. Rain runoff: Layers, only at Site level in Plan. Sound: Layers ▸ Audio. Sections: a tool under More. Wall front view and "What is behind here?": a wall's Properties. Warnings: House tab ▸ Worth a look and "Check the layout". Heat loss, radio reach, cut and fill: nowhere (#732). · To see light levels one must choose a tool for placing lamps. · One **Studies** button with a word and one list; each study keeps today's result card and "what this assumes"; it switches to the view it needs. #732's three get their rows there.

**7. The whole house with its roof is called "Site".** Floor list, last row. Nothing says that it is where the roof and whole walls are seen; Whole walls on a floor still shows no roof. · The owner's own wish #744. · #744 makes whole walls and roof the opening view; in the list call the row **Whole plot** (Swedish *Hela tomten*), and give Show a **Roof** row.

**8. The tool rail changes with the level and does not say so.** On a floor: Walls … Roof. At Site: Building, Paths & roads, Areas, Fences & hedges, Planting, Property line, Terrain; the floor tools are gone. "Add a second house" therefore needs: know that it is called Building, know that it is at Site. · A first-time user looks at the rail on a floor and concludes that garden and buildings cannot be drawn. · A small heading over the group (**Floor** / **Plot**), and a last rail row on a floor, **Garden and buildings ›**, that goes to the plot. With #746/#748 the House tab's list of houses is the second way in.

**9. File holds things that are not files.** File ▸ Project: Alternatives, Measuring session, Wishes, Assets, Changes, Home Assistant, Dashboard designer. At 1280 × 800 that group is below the menu's fold. · Alternatives is one of the editor's best features and is the eleventh thing under a folder icon. · File keeps Open, Save, Export. Alternatives, Measuring session, Wishes and Assets go to the House tab (Alternatives is already there); Home Assistant to Settings.

**10. Three histories, three names, three places.** The small arrow between Undo and Redo ("Undo history"), File ▸ Changes…, File ▸ Earlier versions…. · "Go back to how it was yesterday" has no obvious start. · One **History** button beside Undo with the three as tabs or sections: This session · Since saving · Earlier versions.

**11. One name for two things, two names for one.** *Live* is a mode, *Realistic* a switch, *Drawing* switches "the drawn plan or the rendered one", *3D rendering* is a Settings heading. *Surroundings* is a 3D switch (garden and floors below) and a Live section (map, neighbours); #743 adds *Around*. *Find* / *Search* / *command*. *Measure*, *Dimension*, *Measuring session*, *Where the measurements come from*. *Alternatives* and *Designs*. In Swedish **Enheter** is both the Devices tool and Units, so "enheter" in Search gives both. The Devices tool, the Layers button and File ▸ Alternatives share one icon (the stack). · Words are the only signposts; these point two ways. · The name list below.

**12. A selection's actions are in four places.** The floating bar (Selection, ⋯, Arrange, Repeat in row), the right-click menu, the foot of Properties (Turn, Delete) and inside Properties (Replace with…). · Acceptable, since Properties is the obvious place and has most of it, but the bar's ⋯ and Selection menus overlap. · Keep Properties as the home; the bar keeps only what acts on the drawing (Arrange, Repeat, wall edits). No step of its own; do it when the bar is next touched.

**13. Phone (390 px).** Search is the bare magnifier; `?` is hidden (the shortcut list is in Settings); all display choices are behind one sliders icon; the floor is a chip. · The phone already has the one-button idea for display choices; it only lacks words. · The search field takes the free middle of the top bar; Show and Studies are two worded buttons; the lists are the same as on a desk.

**14. Things that cannot be done at all** (see the table in the next section).

## What the command line can do that the editor cannot

Compared: `home-studio help --all`, the edit operations in `src/app/commands.ts`, and the editor as it ran.

| Missing in the editor | For an owner? | Proposal |
|---|---|---|
| Delete a floor, move a floor up or down (`floor.delete`, `floor.move`) | Yes, basic | House tab ▸ This floor ▸ Settings for this floor, beside Add a floor above |
| Balcony, porch roof (canopy), ramp, carport (`balcony.add`, `canopy.add`, `ramp.add`, `car.set`) | Yes | With #747's building blocks: Areas tool at the plot, Doors & windows for a porch roof |
| Fetch neighbours, the property line and ground heights (`geo fetch-context`, `fetch-boundary`, `fetch-heights`) | Yes: "show neighbours" is empty until the command has been run | House settings ▸ Place on map (with #742's button): **Fetch what is around…**, asking first as the map does |
| A saved Zigbee radio map (`mesh`) | Yes (#968) | Row in Studies, layer in Live |
| Presence radars and Bluetooth room presence (`sensor.set` targets and zones, `people.set`) | Yes (#967) | The sensor's Properties ▸ People it sees; House settings ▸ Home Assistant ▸ Who is in which room; layer People in Live |
| Heat loss, Wi-Fi/Zigbee/Thread reach, cut and fill (`heatloss`, `coverage --tech`, `cutfill`) | Yes (#732) | Rows in Studies |
| Quantities and shopping list (`quantities --shopping`), schedules on their own (`schedule`) | Yes | Studies ▸ **Quantities**; before that only inside the handbook and the drawing set |
| Recipes: kitchen, bathroom, stairs, terrace, garage, room devices (`recipe`) | Probably | A room's Properties, beside Suggest layouts… |
| Trees from height data (`site trees`), seasons sheet (`seasons`) | Rarely | Stay on the command line |
| Remove old versions (`snapshot prune`) | Rarely | Stay |
| Home Assistant upkeep (`drift`, `commission`, `troubleshoot`, `ha sync`, `playback`, `investigate`, `entities`, `sensors`), `convert`, `migrate`, `pack`, `relink`, `mcp`, `propose`, `trial`, `marks`, `cost`, `tour` | No | Rightly for the command line and agents |

Already in the editor, though hard to find: confirm/guess a measurement (Properties ▸ Where the measurements come from), rules (`constraints`), collections, circuits, in the walls, sound, foundation, retaining walls, ground profile, terrain and parcel import, versions, alternatives, handbook, share, sheets, DXF/GLB/IFC, palettes.

## Inventory: every menu, panel and bar, and when it shows

| Place | Holds | Shows when |
|---|---|---|
| Top bar | File ▾, house name, Save, Undo, undo history, Redo, magnifier, `?`, gear | Always. Phone: no words, no `?`. Tasks and Chat only on the dev server |
| File menu | Open, Save, Export, Project (4 groups, about 30 rows) | On press. Scrolls at 800 px height. Save as project, Renovation, Wishes, Home Assistant only where they work |
| Settings menu | Ambient occlusion, Drag without selecting, Keyboard shortcuts…, Theme, Dark drawing area, Language, Units, Reset panel layout, Show what is in the walls | On press |
| `?` sheet | Shortcuts, changeable; practice lesson | On press or `?`; not on a phone |
| Search / palette | Commands, things, rooms, materials, entities | Ctrl/⌘+K or the magnifier |
| Tool rail | Select; 7 floor tools; More: Paint, Dimension, Underlay image, Guides, Section line, In the walls, Measure | Floor tools only on a floor; 7 site tools only at Site; More is a pop-up below about 760 px height and on a phone |
| Tool option bar (floating, bottom) | The tool's options; with Select: what is selected, Selection, ⋯, Arrange, Repeat, wall edits | Content depends on tool and selection. Holds Show coverage and Show light levels (Devices) |
| Floor list | Buildings, their floors, Roof, Site | Always; a chip on a phone |
| View switch | 3D, Plan, Side by side, Live | Always |
| Display stack | 4 to 9 icon buttons | Set depends on view and level (finding 4) |
| Layers pop-up | Layers with "click picks first", Labels, Other floors, Terrain | Plan only; Terrain only at Site with terrain |
| Under the floor list (#774) | Show the floor above, Show the floor below (the same switches as Other floors) | Plan, a building with more than one floor |
| Realistic card | Time, date, weather, lamps, sun by window | 3D with Realistic on |
| Saved views pop-up | Views, tour, turntable, record video | Camera icon |
| Camera back / forward | | Only when there is somewhere to go |
| Result cards (top right) | Coverage, light levels, runoff, sun | With their study on |
| Banners over the drawing | Draft offer, alternative or design shown, missing files, isolated room chip | When that state holds |
| Right panel tabs | Properties, Furniture, Materials, House, Contents (icon) | Always; a sheet on a phone |
| Properties | Geometry, Appearance, Relationships, Home Assistant, Advanced; actions at the foot | By selection; tool pickers (Paint) when nothing is selected |
| House tab (short since #868) | On a floor: name, Needs a look or Next steps, Rooms, This floor, Alternatives and designs, the work buttons. At Roof the roofs and the houses on the plot, at Site those houses and a line about the garden | At most six blocks at each level |
| House settings (#868) | A window with a search field: General, Usual sizes, Components and styles, Place on map, Plot and property line, Ground and foundation, Rules and limits, Home Assistant | **House settings…** in the House tab, the gear, or Search, which also finds each field |
| The building your home is in (#917) | A section of House settings ▸ Place on map, and its dialog in three steps | Next steps for a flat, a line after a new apartment, Search ("apartment building", "flerfamiljshus", "which floor", "trappor upp"); how it is seen: Show ▸ Around it ▸ Building round the home |
| Right-click menu | The selection's actions; on empty canvas paste, fit, show all, measure | Select tool; Menu key; ⋯ on touch |
| Live mode | Its own panel: Live, graphics, layers, Surroundings, season, sun and time, weather, doors | Live pressed; the editor's tools are gone |
| Status bar | Coordinates, Grid tick box, Snap, file | Not on a phone |
| Dialogs | New house, exports, handbook, share, versions, alternatives, measuring session, assets, changes, survey points, imports | From File, House tab or Search |

## The plan (recommended): one home for each kind of thing

Mock-ups (proposals, drawn with the editor's colours over real pictures of a made-up house) are in the review's scratch folder: main screen, Search empty and with a search, Show, Studies, and 390 px.

**Homes.** A thing is in one home, decided by what kind of thing it is, never by which tool or mode is on.

| Kind | Home | Always visible? |
|---|---|---|
| Draw and place | Left rail (as today; headings Floor / Plot) | Yes |
| Where I am | Floor list and 3D · Plan · Side by side · Live (as today) | Yes |
| What I see | **Show** button → one list | Button yes; list on press, stays open while working |
| What the house is like (nothing changes it) | **Studies** button → one list | Button yes |
| The selected thing | Properties tab; the floating bar only for actions on the drawing | When selected |
| The whole house, plot and project | House tab (houses on the plot from #746, alternatives, measurements, place on map with #742's button, wishes) | Yes |
| Files | File: Open, Save, Export | Yes |
| Going back | **History** beside Undo | Yes |
| Preferences | Settings: units, language, theme, editing, keys, Home Assistant | Yes |
| Everything | **Search or run a command  ⌘K**, a field in the top bar | Yes |

The display stack becomes four buttons with a word under each icon, like the rail: **Show**, **Studies**, **Views**, **Walk**. Four of 52 px are lower than today's eight of 32 px, and the set never changes. Zoom stays below. The floating tool bar is untouched and gets nothing new.

**Rules for hiding.**
1. A home never disappears and never moves. What cannot be used now is grey, says why, and offers the step that makes it usable.
2. Only three things may change what is on screen: the level changes the rail's group, a selection fills Properties, a tool fills the option bar. Nothing else comes and goes.
3. No button without a word in the main frame, except undo, redo, zoom and fit.
4. Viewing choices are never in a tool's options; studies are never in a tool. A lamp's Properties may keep "Show light levels" as a shortcut to the same switch.
5. A second way in is allowed only as a link to the home, and in Search.
6. Everything that has a button has a row in Search, and the row names its home.

**Names** (one each, English / Swedish): Search / Sök (the field's text carries "or run a command"). Show / Visa. Studies / Studier. Whole plot / Hela tomten (was Site). Garden and floors below (was the Surroundings switch); Around it / Runt omkring for map and neighbours (#743's Around). Sun, shadows and lamps (was Realistic). Drawn plan (was Drawing). Units / Måttenheter, so that Enheter means only devices. Live stays the name of the dashboard preview only.

**About #743's Around menu.** One more icon that shows in 3D and at the plan's Site level and not on floor plans is the same pattern as findings 4 and 5: right content, one more moving icon. Until Show is built it is acceptable if it has its word in Search. Its three choices belong in Show ▸ Around it; on a floor plan they are grey with "At the plot or in 3D · Switch".

**Why this plan.** It removes more than it adds (eight icons become four words; Layers, the Realistic card, two Settings rows and a status-bar tick box become one list; File loses a group), it reuses the pill, pop-up, tick-row and palette parts that exist, and it fits what is coming: #743 and #744 are rows in Show, #732 rows in Studies, #746/#748 and #742 live in the House tab. Whole walls costs a second press, but the list stays open and H still works.

**The one alternative: a menu bar.** File · Edit · View · Insert · Studies · Help across the top, with the display stack as it is. Everybody knows it and every row has words. Against it: every choice is two presses and closes again, a phone needs a second design, and it adds a row of menus instead of removing icons. Choose it only if the owner prefers the look of a desktop program.

## Steps

Each makes sense alone. The first three need no decision about the look except where said.

1. **Search knows everything** (finding 2): missing rows and names, word-start matching, no key letters on a phone.
2. **Search takes you there** (finding 3): commands change level or view themselves.
3. **Search is visible and explains itself** (finding 1): the field with words and ⌘K, the empty state as a map of the editor, homes on the rows.
4. **Small fixes**: "Show what is in the walls" under its own heading, an icon of its own for Devices, Måttenheter.
5. **Delete and move a floor** in the House tab.
6. **Show** (built, #755): the four worded buttons and the one list; Layers, the Realistic card, #743's Around and Grid move in.
7. **Studies**: the list with today's studies; then #732's three.
8. (Built, #757; see [ui-menus.md](ui-menus.md).) **File, History and House tab**: File only files; History button; Project rows to the House tab; Home Assistant to Settings.
9. **Names** and the rail's Floor / Plot headings with "Garden and buildings ›".
10. **Missing things**: fetch what is around, quantities, recipes, balcony and the rest, each when the owner wants it.
