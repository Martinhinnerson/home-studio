# Home Studio

One measured model of your home, for you, your AI agent and Home Assistant.

Draw the house in your browser, keep it in one readable YAML file, let an agent make checked changes, and show the same model live on a Home Assistant dashboard.

**[Open the editor](https://martinhinnerson.github.io/home-studio/)** (nothing to install, no account) · **[Project page](https://martinhinnerson.github.io/home-studio/about/)** · [Quick start](#run-it-on-your-computer) · [Docs](#more-documentation)

Try a sample house: [Small villa](https://martinhinnerson.github.io/home-studio/?example=small-villa) · [Bungalow](https://martinhinnerson.github.io/home-studio/?example=bungalow) · [Hillside house](https://martinhinnerson.github.io/home-studio/?example=hillside-house) · [City apartment](https://martinhinnerson.github.io/home-studio/?example=city-apartment)

```sh
git clone https://github.com/Martinhinnerson/home-studio.git
cd home-studio && bun install && bun run dev    # needs Bun 1.5 or later
```

![The small villa, a fictional example house, in the 3D editor](docs/images/editor-3d.jpg)

## What you can do

- **Draw** straight and curved walls, low walls (any inner wall can have its own height, set by dragging its top in 3D), rooms, doors (also sliding, folding or with side lights), windows (one to three panes, glazing bars, round or arched), clear, frosted or coloured glass in doors and straight windows, stairs and roofs (gable, hip, half-hipped, shed, gambrel and flat, the flat one with an overhang or a parapet; a gable's ridge may be off centre, with a pitch per side; the wing of an L- or T-shaped house runs into the main roof, chosen in Properties, also with a hip), in plan, in 3D or side by side (the camera keys move the view you used last), in metres or feet and inches. Stairs are straight, turn on a landing or on wedge steps, or wind round a pole as a spiral, with the steps open, closed or solid underneath; the opening above follows. Add a floor above, move a floor up or down, or delete one after seeing what goes with it. Outer walls follow the ceiling height you set, and the floors above can move to fit. Line up a wall or a whole floor with the floor above or below. A panelled house can have corner boards, in the colour and width you choose, for one floor or the whole house. Select several things at once by dragging a square round them. Room areas are the floor inside the walls, on screen and in exports. **Quantities** in Studies lists areas and materials per room and a shopping list, with cost when the house has prices. **Areas** adds up living area, secondary area, footprint and gross area for each building, estimated after the Swedish standard SS 21054. The editor is in English and Swedish, and starts in the browser's language.
- **Start a new house** from a template: a villa, a two-storey house, a Swedish 1½-storey house with knee walls, dormers and roof windows, a house on a slope, an apartment, a cottage or a house with a garage.
- **Start from what you have**: a picture of the plan that the editor suggests walls, doors and windows from, with the outer walls marked where it can tell, a RoomPlan scan, or a Live Home 3D project (`.lhzd`); a kitchen drawn in an online kitchen planner comes in cabinet by cabinet: open its project file over the house and it is shown where it fits before you put it in (the planner has no export of its own: it saves only a PDF and a share link, so the file has to be taken from the browser's developer tools, as the agent guide says). Place it on the map by clicking your building there (the house fits itself by position and direction, or drag and turn it), line the plot up with the map's road right in the drawing, and the plot's street map or aerial photo can lie under the plan already scaled and turned to north, to trace the house and plot over.
- **See your apartment in the building it is in**: click the apartment house on the map, or draw it as a rectangle, say which floor you live on and slide your home into place. The rest of the building is a plain white model round it, with its floors, windows and roof, shown whole, see-through, cut above your home or not at all. Your own drawing is never moved. The [City apartment](https://martinhinnerson.github.io/home-studio/?example=city-apartment) example shows one, with streets and higher houses round it.
- **Find anything from one field**: *Search or run a command* in the top bar (Ctrl/⌘+K) finds things in the house and everything the editor can do, by everyday words in English or Swedish, says where it is, and takes you there.
- **Furnish** from a library of everyday pieces in real sizes, from sofas, beds and storage to lamps, plants and garden furniture, or with your own 3D models: drop a GLB, 3MF or STL file, such as one made with Claude 3D Builds, on the drawing. Replace a piece with another in the same place. Paint walls, floors, ceilings, furniture, doors, stairs and roofs, part by part: this one, the whole room or all like it, and back to the original. Build a **kitchen** cabinet by cabinet: those placed side by side make a run with one worktop and plinth, and a parts list says what it consists of.
- **Shape the plot** with paths, fences, lawns, decks, ponds, sloping terrain and more buildings. A basement window under the ground gets its window well with one switch. Click a + on an edge to add a corner, click a corner and press Delete to remove it, turn a lawn or a deck with its ring, and hold Shift for straight lines. A deck can stand on posts, open beneath, as a jetty out over a lake. A deck's steps can become a stair of their own, and its railing is chosen side by side, with openings where you want them and always one at the steps. A balcony, a porch roof or a carport is a click on a wall or the plot, then sized in Properties. Railings on decks, balconies and stairs are drawn and edited like walls, and ramps, contour lines and flat pads are shaped by hand. Trees can be round, birches, spruces or Scots pines: select one or many and pick the kind in Properties. Draw the property line or bring it in from a file, also one in survey coordinates such as SWEREF 99 (for a list of points it says which column it took as north and east, and can swap them), and see what stands too close to it. Bring in the ground's real heights from a survey or a map agency's height file. Files in another coordinate system than the house's survey points, such as SWEREF 99 TM against a local zone, are converted. Placed on the map, the neighbouring houses can be fetched from OpenStreetMap in the editor and stand round the plot as simple shapes that fade out with distance (you choose how far round the house the buildings, the ground and open water are shown, up to 500 m), switched on and off in the 3D view and the site plan while you edit, in Live and in the Home Assistant card.
- **Place the house's energy things**: a home battery with a bar that shows its charge, a solar inverter, the electricity meter and a car charger that says its kilowatts and the car's charge. **Place devices** finds them among Home Assistant's devices, and Live and the Home Assistant card show their state. The sample bungalow has panels, a battery and a robot vacuum: open it, press **Live** and then **Energy**.
- **And the home lab**: a 3D printer whose bed glows while it says how far it has come, a server rack, a NAS, a network switch with their temperature or load over them, a UPS that shows its charge and when it runs on battery, and the cover of what is playing on the TV. Select one of these things to choose its entities and up to three readings; the simulated Live view shows a print getting on.
- **Lay solar panels on a roof**: choose rows, columns and which way they lie, and drag them along the slope. They keep clear of the edges, roof windows, dormers and chimneys, the count and area are shown, and they can follow the production sensor in Home Assistant.
- **Put a kitchen together** from separate cabinets, as when you buy one: base, wall, corner and tall cabinets, for the sink, hob, oven, dishwasher and fridge, in the usual widths, that line up side by side, with flat or framed fronts. A corner cabinet takes the kitchen round the corner, to an L or a U, under one worktop with holes for the sink and hob, and a list says what it consists of.
- **Place a wood stove, fireplace, tiled stove or sauna** with its flue or chimney breast up to the ceiling, and the appliances of a kitchen and laundry, from the Furniture tab.
- **Edit a piece of furniture** in a window of its own: change, add, colour and remove its parts in 3D, for one thing or for all that are alike.
- **Suggest layouts** for a room with the furniture it already has: up to three ways that keep doors, windows and chairs free. It goes by the measurements, not by load-bearing walls or building rules.
- **Try an extension as a part of the house**: select its walls, rooms and furniture and make them a part, then show or hide it with one click in Contents, where every floor, room and group has an eye too (a room's takes its furniture with it). Mark the part *planned* and Home Assistant, publish, exports and pictures leave it out until it is built. What you hide is remembered in the browser, never in the house file.
- **Today's house and the planned one in one file**: let a planned part replace a window, a wall or a shed, and show the house as it is or as it will be, never both at once; drawings can be made of either.
- **Try a home style**: twelve ready-made looks, each with a picture and its colours, in the House tab under Alternatives and designs or by searching for "style". One puts walls, floors, ceilings, the kitchen, textiles and window coverings on the whole house or the rooms you choose. Preview it, apply it as one step of undo, or keep it as an alternative beside the house. What you marked confirmed, what is linked to Home Assistant and outdoor shades stay as they are. **Furnish a room…** shows several layouts for one room with the style's furniture, lamps and textiles, fitted to its doors, windows and walkways. The same from the command line (see [Home styles](docs/home-styles.md)).
- **Keep other designs** of the house as alternatives, such as style versions with other colours, materials, furniture or kitchen: make your own, edit, duplicate and rename them, show, compare and choose one, and undo it if you change your mind. On a plot with several buildings, each can have designs of its own, shown together in any combination. Write your limits, such as size, height and distance, and see which combinations keep to them. Try a small house on a spot of the plot before you decide: switch between several, compare them as pictures, keep favourites in My houses, and turn an old shed into a house you can go into.
- **Plant knowledge for the garden** (the first part of a garden manager): about two hundred plants for Swedish gardens, vegetables, herbs and berries among them, with size, growing zone, sun and soil, when they flower and look good, how and when to prune and what care they need, each with its sources and marks for what is a guess. In the editor, Studies ▸ Garden year draws what your named plants offer through the year and where nothing flowers (see [The plant library](docs/garden-plants.md) and the [garden plan](docs/garden-plan.md)). Their flowering times can be held against when the species has been reported in flower in Sweden, from open records, with `home-studio garden check-plants` (see [When plants are seen in flower](docs/garden-observed.md)).
- **Open a house by dropping it on the page**: a house file, a project archive (`.hstudio`) or a house's folder. In Chrome and Edge, Save then writes to the file or folder you dropped; an archive is never changed.
- **Go back**: History, beside Undo, has every step since you opened the house, what is not saved yet, and the earlier versions kept in the house's folder. Everything you save yourself is kept there, so it can be brought back also after another program has written the file.
- **Save automatically**, if you want it: switch it on in Settings, and the house is saved a few seconds after each change, to the place it already has. It is off at first, never replaces a file that something else has changed, and in Home Assistant it saves the draft and never publishes.
- **Note what is in the walls**: wires, pipes and studs, and what is behind a spot before you drill.
- **Keep the household's wishes**: what someone wants for a room or a thing, listed in the editor for a house folder you open (or one its own server serves), shown on the plan, answered and ticked off. With the editor run on your computer, wishes in a Home Assistant to-do list are listed with them, read only.
- **Choose what you see**: whole or half walls, with those in front of the camera lowered, the roof, the garden and the layers of the plan, all in one list behind **Show**. **Show ▸ Lens** makes the camera see wider or closer, in 3D, in Live and when you walk through the rooms.
- **See it at any hour**: turn on **Show ▸ Sun, shadows and lamps** in the 3D view for sun, rain, snow, the seasons and lit lamps, and the hours of direct sun at each window, while you edit, or open Live to simulate doors and sensors too. A street map, an aerial photo or, in Sweden, Lantmäteriet's orthophoto can lie under the plot in the 3D view, on the site plan and in Live (off until you switch it on; see [map sources](docs/map-sources.md)). `home-studio geo <house> fetch-heights` brings the ground's real heights in from Lantmäteriet's 1 m model (or Copernicus as a coarse fallback), `geo <house> fetch-photo` puts Lantmäteriet's aerial photo of the plot under the plan, and `geo account` says what your account there can give. `home-studio site trees` puts the garden's trees where they really stand, with their heights and crowns, from a canopy height raster (in Sweden Skogsstyrelsen's tree heights) or OpenStreetMap.
- **Export** drawings as PDF, SVG, PNG or DXF (floor plans, the site plan, sections and the four facades with roof, heights and ground line, as for a building permit), in English or Swedish, each sheet saying to check the measurements on site, and the model as GLB or IFC for other 3D and BIM tools, without your Home Assistant names unless you ask for them. All of them can be made in the editor's File menu, also online, and from the command line.
- **Compare with a photo**: give a saved view a photo taken from there, and wipe between the photo and the model with a slider (**Views ▸ ⋯ ▸ Compare with photo**). The photo stays with the house on your computer and is left out of everything you share or publish.
- **Say what grows in the garden**: which plant each tree, bush, hedge and bed is, its variety and when it was planted, and get it as a list, bed by bed, with `home-studio garden list`.
- **Know what to do in the garden**: `home-studio garden tasks` says what to prune, feed, divide and water in the coming weeks or over the whole year, with how much to cut, when not to, and what is only a guess. Note what is done and what you saw in a journal that stays on your computer. From the command line so far; times are for Swedish growing zone 3.
- **See whether each plant fits its place**: `home-studio garden fit` holds the growing zone, the sun where it stands, the soil and the room it needs when grown against the plant library, bed by bed.
- **Plan the kitchen garden**: `home-studio garden kitchen` says for each vegetable bed when to sow, plant out and harvest, and warns when a crop comes back to the same bed too soon; `home-studio garden sow` lists what can be sown now. Dates are for Swedish growing zone 3, and those that are guesses say so.
- **See the garden's year**: **Studies ▸ Garden year** shows when each plant flowers, has leaf or autumn colour, berries or winter interest, bed by bed in thirds of a month, and marks the weeks when a bed or the whole garden has nothing in bloom, and says when nearly everything in a bed flowers at once. `home-studio garden calendar` and `garden gaps` give the same as text or JSON. The dates are the plant library's, for Swedish growing zone 3; they are not yet moved to your own zone, and the chart says so.
- **Render a picture** of the house in its garden, with sunlight, water, grass that stands up and real-looking trees: press Render in the editor to get the view you are looking at, cut walls and all, or the whole house where it shows best, with a rough first look within seconds, or use the command line. Inside a room the lamps are lit, and the houses around stand outside the windows. It is made on your own Mac with Apple silicon, after an optional download (see [Realistic photos](docs/photos.md)).
- **Make a film of a walk through it**: along a saved walkthrough or the tour of your views, in realistic pictures or as a quick look, with the doors on the way open, a title and the rooms' names, from the command line (see [Films](docs/film.md)).
- **Take the whole project with you, or give it away**: File ▸ Export project archive makes one `.hstudio` file, *For myself* (everything but passwords and tokens) or *For someone else* (without the place on the map, the neighbours, private files or comments), and lists what is left out. Opened again, it asks where the house will live: a project folder or this browser.
- **Share a view** as one file that opens in a web browser: a read-only 3D view for a partner, a carpenter or an estate agent, without private details. To send a link instead, put the file on a web host that lets other sites read it (CORS); the link is then `https://martinhinnerson.github.io/home-studio/view.html#view=https://example.com/house-view.html`.
- **Follow the robot mower and vacuum**: a mower that tells its place by GPS, a robot with two position sensors, or a Dreame, Xiaomi, Roborock, Ecovacs, Roomba or Valetudo vacuum that Home Assistant knows the place of, is shown where it is in Live, with the line it has driven, and grey with its age when nothing has been heard. A vacuum carried upstairs is drawn upstairs, once its map of that floor is lined up, and when it has mapped the home again Studio says so and helps you line the new map up, instead of drawing it through walls. In the simulation made-up robots mow the lawn and clean the rooms, and **Show ▸ Robots** draws them on the plan ([how](docs/format.md)). You can also send them from the house, to clean the room you tap or to mow, once you have switched robots on, and you are asked each time before a machine starts ([how](docs/ha-connection.md#robots-958)).
- **See how the house is doing**: in Live, colour the rooms by their own air sensors (CO₂, fine dust, VOC, humidity), see which doors and windows are open and whether they are locked, the alarm as a line round the house, leaks, taps and valves, and the rooms where a sensor sees somebody now. These only show; nothing is locked, armed or turned from there.
- **See where people are**: a presence radar's targets as dots on the floor in Live, its zones, and who is in which room by Bluetooth. It is shown only while it happens and never saved, guests do not see it, and a shared house has none of it.
- **Connect Home Assistant** (optional) to link lamps and sensors to the house and see their live state, walk round with a phone and link each thing by switching it on or opening it, find faulty devices by place, ask why something changed, repair links to renamed or removed entities, and draft automations that you try in the simulated house first. In Live a click on a lamp, TV, blind or door switches it, in a simulation or, once you turn control on, at home. **Energy** in Live shows where the electricity goes: from the solar panels, in and out of the battery, to and from the street and to what uses it, with the price of electricity now and the cheapest hours ahead. Coloured lamps light their rooms in their colour, warm or cold whites too, an LED strip in segments shows each part in its own, and effects such as a colour loop or a candle move; in the simulation you choose colour and effect yourself. At home, with control on, the box of a lamp has its colour, warm to cold and effects, and the box of a room its Home Assistant scenes. In Home Assistant's sidebar, Home Studio edits the house Home Assistant keeps, and Live there shows it with Home Assistant's states. Working on your own computer, a mark by the house's name says whether Home Assistant is in step, older or newer, and its dialog sends the house, fetches it, combines both or publishes, each with a readable list first, and the pictures and models that the house uses go along. If you want it, each Save also sends the house to Home Assistant's draft, never over a change made there and never published ([how](docs/ha-connection.md#keep-a-house-in-step)). On the command line, `home-studio ha status <project>` says in one answer whether this computer, Home Assistant's draft or the published house is newest. `home-studio ha draft <project> push|pull|merge` sends, fetches or combines the two houses thing by thing; what both changed is asked, never guessed, and nothing is published.
- **Let agents edit** through checked commands, dry runs and proposals, over the CLI, the optional [MCP server](docs/mcp.md) or the [chat in the editor](docs/agent-chat.md) (Claude Code, Codex or an Anthropic API key, with a choice of model and a limit on what one answer may cost). Measurements marked confirmed are protected from changes. Preview pictures can number every object, make the walls see-through and mark what collides, so an agent can check its own work. The MCP server can keep the names in your Home Assistant snapshots from the agent (`--hide-ha`).
- **Settings of the house in one window** with a search field: usual sizes, components and styles, place on the map, plot, ground and foundation, rules. Search finds each field by name, in English and Swedish.
- **Check the house** against its design rules when you ask for it: blocked doors, too little room to walk, things in walls or in each other, stairs that miss their floor or are awkward to turn on, the distance to the property line. The results are listed and marked on the plan, and you set how serious each rule is and the number it goes by.
- **Edit freely**: moving a wall past a neighbour or off a window, or breaking a rule that holds something in place, is allowed; a short note says what it broke and Check the house lists it. A setting in the editor's settings (the gear) refuses such edits instead (`edit --strict` on the command line).
- **Study the house** with the **Studies** button in the editor, also online: hours of sun per window (and per garden bed with `home-studio sun --beds`), what shades the solar panels and what a clear sky would give them, light levels, what sensors cover, sound, rain runoff, sections, heat loss per room, Wi-Fi, Zigbee and Thread reach, and cut and fill. They are estimates; each says what it assumes, and none of them changes the house. The command line gives the same figures. A radio map saved from Zigbee2MQTT or ZHA shows the real Zigbee links instead: which router each device talks through, and which only have a weak way in.

| Plan | Live |
|---|---|
| ![Floor plan of the bungalow](docs/images/editor-plan.jpg) | ![The small villa in Live, with sun and weather controls](docs/images/render.jpg) |

![A realistic photo of the small villa, made from the same file](docs/images/photo-small-villa.jpg)

## The house is a file

Everything is stored in a `house.yaml` that you can read, edit by hand and keep in Git:

```yaml
house: Cabin
floors:
  - id: ground
    name: Ground floor
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true, openings: [{type: door, offset: 1}]}
      - {from: [6, 0], to: [6, 4], outer: true, openings: [{type: window, offset: 1.4}]}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: main, name: Main room, rects: [[0, 0, 6, 4]]}
```

Saving from the editor changes only the lines you edited and keeps your comments. The [format guide](docs/format.md) describes every field.

## Run it on your computer

You need [Bun](https://bun.sh) 1.5 or later.

```sh
git clone https://github.com/Martinhinnerson/home-studio.git
cd home-studio
bun install
bun run dev
```

Open the address it prints. To work on your own house, name its folder: `bun run dev ~/houses/cabin`. It is listed next to the samples, and Save writes straight into that folder, in every browser and also after a reload, with earlier versions in History. Only the folders you name are written, and only from this computer ([how it is protected](docs/saving-and-sync.md#what-the-local-server-may-write)). Reload the page to see code changes; `bun run dev:live` reloads it for you, but can break the open editor when git replaces files under it.

### Online or local?

The online version is the same editor. Your house stays on your device: nothing is uploaded. In Chrome and Edge, Save writes to the file or folder you opened, and a line beside the house's name says where the house is and whether it is saved. Loading the page again keeps the house open. Where a browser cannot write files (phones, Safari, Firefox), Save keeps the house in the browser under its name, and **Download a copy** takes it out, with its pictures and models. Clearing the browser's data removes houses kept there, so download what you want to keep. After one visit it also opens without a network, and the browser can install it as an app ([how](docs/offline-site.md)). Running it locally with your house's folder lets every browser save to your disk, and adds the Home Assistant connection, importing paint colours, and the command line.

## Command line

The same model builds without a browser, which suits scripts and AI agents:

```sh
bun src/cli/main.ts check   examples/small-villa/house.yaml                   # find mistakes
bun src/cli/main.ts build   examples/small-villa/house.yaml --out out/villa --ifc
bun src/cli/main.ts preview examples/small-villa/house.yaml --view plan --out villa.png
bun src/cli/main.ts preview my-house/house.yaml --compare south --out compare.png   # a saved view's own photo beside the model
bun src/cli/main.ts preview examples/small-villa/house.yaml --floor ground --collisions --out hits.png   # what stands in the way
bun src/cli/main.ts preview examples/small-villa/house.yaml --states evening.yaml --shot floor:ground --shot room:kitchen --out shots   # the dashboard card on made-up states, without Home Assistant
bun src/cli/main.ts photo   examples/small-villa/house.yaml --out photo.png    # a realistic picture (Apple silicon; once first: photo setup)
bun src/cli/main.ts film    house.yaml --path walk --dry-run                   # a saved walkthrough as a film: how long it takes to make
bun src/cli/main.ts share   examples/small-villa/house.yaml --out out/view --single-file   # a read-only 3D view to send
bun src/cli/main.ts query   examples/small-villa/house.yaml contents living   # what is in the living room?
```

`edit` applies a batch of changes, as a dry run unless you add `--write`. See the [agent guide](docs/agent-guide.md). Agents that speak MCP can use the optional [MCP server](docs/mcp.md).

## More documentation

- [Project page](site/index.html) (`site/`, published as `about/` with the online editor)
- [House file format](docs/format.md)
- [MCP server for agents](docs/mcp.md)
- [Home Assistant connection](docs/ha-connection.md) and [automations](docs/automations.md)
- [Plot and terrain tools](docs/site-tools.md) and [the map under the house, neighbouring buildings, the property line and ground heights from OpenStreetMap, Lantmäteriet or Copernicus](docs/map-sources.md)
- [Realistic photos](docs/photos.md)
- [Films](docs/film.md)
- [IFC export](docs/ifc.md)
- [Paint palettes](docs/paint-palettes.md)
- [Roadmap](docs/product-roadmap.md)

## Development

```sh
bun run typecheck
bun test
bun run test:browser   # needs Chrome
bun run build:site     # the online version, written to out/site
bun run site:shots     # new pictures for this page and the project page; needs Chrome
```

Geometry is computed by the project's own TypeScript kernel in `src/geom`, and three.js draws it. [docs/testing.md](docs/testing.md) covers the test suites. `AGENTS.md` and `tasks/` hold the working notes for the coding agents that help build this.

## Licence

The code is [MIT](LICENSE). The model library is CC0: [Home Studio's own models](library/models/LICENSE) and [Kenney's Furniture Kit](library/kenney/License.txt). The table of when plants are seen in flower in Sweden (`library/plants-observed`) is made from Artportalen and Dyntaxa (SLU Artdatabanken, CC0) through GBIF, with names matched in the GBIF Backbone Taxonomy (CC BY 4.0): [sources and citations](docs/garden-observed.md#sources-and-credits).
