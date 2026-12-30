# Connecting the editor to Home Assistant

This page describes the current connection. See the [runtime plan](plan.md#shared-rendering-and-live-home-assistant-access) for proposed live subscriptions and device controls.

The development editor (`bun run dev`) can read a Home Assistant instance, so that the house's entity fields
(a lamp's light, a door's contact, a room's area and sensors, a device's entity) are chosen from a list of the
real entities with fuzzy search, instead of typed by hand. **It only reads, until you switch controls on for a session (see
[Controlling bound lights and window coverings](#controlling-bound-lights-and-window-coverings)): it never calls a service otherwise, except the read `todo.get_items` for the to-do list you pick for the house's wishes, and the [services that only answer](#services-that-only-answer) for a robot or a price sensor the house names. The house itself is sent or published only by the buttons of [Keep a house in step](#keep-a-house-in-step).** Without a connection every field stays a plain text field that checks the
entity id's format.

## Setup

1. In Home Assistant, open your profile, *Security*, and create a **long-lived access token**.
2. Either
   - start the dev server with `HA_URL=http://homeassistant.local:8123 HA_TOKEN=<token> bun run dev`, or
   - open the editor's Home Assistant settings, enter the URL and the token, press *Test connection*, then *Save*.
3. Select a lamp (or any thing with an entity) and click its entity field: the list opens.

The environment wins over saved settings. `/dev/ha?example=<house>` on the dev server is a test page with every
Home Assistant field of a house and the picker on each; nothing on it is saved.

## Keep a house in step

For a house in a folder on your computer that also lives in Home Assistant (#812). There are three copies: **this computer**
(the house file), **the draft in Home Assistant** (what the editor inside Home Assistant opens) and **what is published** (what the
household sees on the dashboards).

1. Start the editor with the house's folder: `bun run dev ~/houses/cabin`, and set up the connection as above, once.
2. Open the house. Beside its name stands **Home Assistant: in step**, **older**, **newer**, **both changed**, **not sent yet**,
   **not published yet**, **another version published** or **not reachable**. It says how Home Assistant stands to the house
   on this computer. A house that the local server does not write, or without a connection, has no mark.
3. Click the mark (or **File ▸ House in Home Assistant…**, or search for "publish" or "sync"). The dialog shows the three copies with
   their times, and the button that makes sense now in green:
   - **Send to the draft…** when this computer is newer. It changes the draft only; the household sees nothing of it.
   - **Fetch from Home Assistant…** when the house was edited there. The house here is kept in History first, and Undo takes it back.
   - **Combine both…** when both changed. What differs in different things is combined. What was changed in both places is asked,
     one thing at a time. The result is in the house here; look at it, then send it.
   - **Publish…** changes what the household sees. It is a step of its own, after Send, and never the green button. It shows what
     changes for the household, entities Home Assistant does not have, and which older version is removed for good.
   - **What differs…** only lists.
4. Every button first shows its list: changed, added and removed, with the room and in your units. Nothing happens before the
   second button. If anything changed meanwhile, here or there, nothing is done and you are asked to look again.

**Send to the draft after each Save** (#816) is a tick box in the same dialog, for each house and off at first, remembered in this browser. When it is
on, the house and its files go to the draft in Home Assistant about half a minute after the last Save, by hand or automatic. It never
publishes. Nothing asks and no message is shown; the mark says how things stand. It sends only what needs no question:

| When | What the mark says | What goes on |
|---|---|---|
| The house was never sent from here, also when it was only fetched | **not sent yet**, **needs a look** | after you have sent it once yourself |
| The draft was changed in Home Assistant, or is gone | **newer**, **both changed**, **needs a look** | after you have fetched, combined or sent in the dialog |
| Another Home Assistant answers, or it cannot be told | **another than before**, **new address** | after you have said that it is the one you mean |
| A confirmed measurement (✓) would change there, or a file there that was not sent from here would be replaced | **needs a look**, **newer**, **both changed** | after you have looked at the list and sent it yourself |
| Home Assistant does not answer | **not reachable** | one new try after the next Save, never by itself |

It waits while the dialog is open. Saving and editing never wait for it, also while a large model goes. If you close the page before it is
sent, the house is saved in its file, the mark says **older** the next time, and it goes after the next Save. It is not there in the panel
inside Home Assistant, whose Save already is the draft, in the online editor, or without a connection.

Worth knowing:

- Save first. With unsaved changes the dialog offers **Save first** and the other buttons wait.
- A confirmed measurement (✓) is changed by Fetch or Combine only when you tick it.
- When both changed and you send or fetch anyway, the other side's changes are replaced. The dialog lists them and keeps that text in
  History on this computer first.
- The pictures, models and heights file that the house names go along with the draft and are kept with what is published, and so does
  the neighbouring buildings' file. Every list names them with their size first. Designs, history and private records stay on this computer.
  - A file that is missing here is added by Fetch. One that is different here stays, unless you tick it; the old one is then in History.
    No file is deleted on this computer. In Combine, a file that one side changed follows that side, and one that both changed is asked.
  - At most 60 MB a file, and 300 MB and 300 files in all. A file that is too large, missing, private or a link out of the folder is
    named and stays where it is; the rest goes.
  - Only administrators of Home Assistant can read them there. It needs a Home Studio integration that keeps files. With an older one the house goes alone,
    as before, and the dialog says so.
- The house remembers **which Home Assistant** it was last in step with. The same one under another address is recognised. When the
  settings name another one, or when it cannot be told, Send, Fetch and Publish first ask **Is this the one you mean?** and name
  both. See [Which Home Assistant](#which-home-assistant).
- The row **Published** says which Home Studio built it, and which one runs inside Home Assistant, when Home Assistant knows.
- The list for Publish needs the text of the house that was published. It is known when it was published from this computer;
  otherwise the dialog says that it cannot be listed.
- The mark asks Home Assistant when the house is opened, after Save, and when you come back to the window, at most once a
  minute. When Home Assistant is off, it says "not reachable" and nothing else.
- The online editor cannot reach Home Assistant. Inside Home Assistant, the panel has its own Save and Publish.

How it is kept safe: the routes are `POST /api/house-ha/*` (`src/app/house-ha-api.ts`), only for houses in folders the server was
started with, with the same checks and the token per start as saving (docs/saving-and-sync.md). The page never gets the Home Assistant token or a
file path, and a request that names an address is refused. A preview answers with a fingerprint of everything it was made from; the write takes
that fingerprint, makes the preview again and refuses if it differs. Publish also needs the hash of the plan that was shown.
Sending after a Save is `POST /api/house-ha/after-save {house, place, base}`. The server decides (`waits` in `house-ha-api.ts`): it compares the text, the
files, the revision and the Home Assistant with the last send, as Send does, and no field of the request can say yes to anything. Files are sent
first, then everything is read again, and the draft is saved only over the revision that was read. Two tabs take turns, and the second
finds nothing to send. `src/app/after-save.ts` decides when.
Tests: `test/house-ha-api.test.ts`, `test/after-save.test.ts`, `test/ha-part-words.test.ts`, `bun run test:ha-part`, `bun run test:ha-after-save`.

## Where the token is kept

- Saved settings go to `~/.config/home-studio/ha.json` (`{url, token}`), written with mode `0600` in a folder
  made `0700`. `HOME_STUDIO_CONFIG` names another folder.
- The token stays in the dev server. The browser never receives it: the settings dialog's token field is
  write-only (once saved it shows *saved*; leave it empty to keep the saved token). It is not logged, and error
  messages never contain it. It is never written into the repository, the house file or the task list.

## What is read

The dev server connects to `<url>/api/websocket`, authenticates, and sends only these messages
(`src/ha/client.ts` refuses any other):

| Message | For |
|---|---|
| `auth` | the token |
| `get_states` | entity ids, friendly names, device classes, units and states |
| `config/area_registry/list` | area ids and names |
| `config/device_registry/list` | device names and their areas |
| `config/entity_registry/list` | an entity's area and device; hidden and disabled entities are left out |
| `subscribe_events` (`state_changed` only) | keeps the states current while the editor runs |

The full snapshot (`GET /api/ha/snapshot`, task #278) also reads, with stock commands only (no App, no custom integration):
`get_config`, `get_services`, `config/floor_registry/list`, `config/label_registry/list`, a one-minute
`history/history_during_period` probe, `recorder/list_statistic_ids`, `energy/get_prefs` (which sensors the Energy dashboard is made of, below), and subscribes to `state_changed` plus
the `area`, `device`, `entity`, `floor` and `label` `_registry_updated` events. History and statistics are read on
demand (`history/history_during_period`, `recorder/statistics_during_period`). Each part that HA refuses or does
not offer is reported in the snapshot's capability report with the reason (`denied`: the token's user may not
read it; `unsupported`: this HA does not offer it; `unavailable`: it failed this time).

### The home's energy

`energy/get_prefs` says what the owner chose in Home Assistant's Energy settings (#959). The snapshot carries it as `energy`:
`{grid, solar, battery, consumers}`, each a list of sources with the sensors their power is read from. The capability `energy` is
`not-read` with the reason when nobody has set the dashboard up. `src/core/energy-model.ts` (pure, also for the card) does the rest:

- `energySources(prefs, raw)`: which entities are what. The house file's [`energy`](format.md) goes first; the settings fill what it
  leaves out. It reads the newest answer (`sources`, `devices`), the older (`energy_sources`, `device_consumption`) and the oldest
  (a grid with `flow_from` and `flow_to`).
- `energyNow(sources, states)`: watts now. **The grid is plus in and minus out, panels plus, a battery plus while charging** (Home
  Assistant's own battery sign is the other way round), `home` what the home uses, and `unaccounted` what the consumers do not explain.
  A consumer inside another (`included_in_stat`) counts once.
- **A missing value is `null`, unknown, never 0**, and so is every sum it is part of. A home with only kWh meters has no power now.
  With a consumer unknown, `unaccounted.atMost` is what is left to share and `missing` names it. Each value has a `freshness`: `ok`,
  `stale` (the connection is down, or a sensor that does not say 0 has been silent for 15 minutes) or `unknown`.

**In Live** (#960) the Energy button under the view shows it in the house: from the panels, which glow with what they make, to the
inverter and the fuse box, into and out of the battery, in from and out to the street, and to the consumers (`power:` on the
floors). Arrows and words say the direction. A value that is not known is a `?` without a line; an old one stands still with
a `◷`. The list has what is made, stored, bought or sold and used, and what no consumer explains. The button is there in Live
and for a house with `grid:` or `energy:`; without `energy:` and without Energy settings it is the plain flow of `grid:` and
`power:`. The settings are read once when the layer is switched on, and sensors the house does not bind come on a stream of the
layer's own (`src/app/render-energy.ts`), so the house's stream and any control are not touched. Inside Home Assistant's
panel it is the same for an administrator (#988); anyone else, and an older integration, gets what the house file names. Simulated has a made-up day that follows the simulated sun (`sim-energy.ts`).

**The price** (#963) stands under the list: now, with "cheap now" or "dear now", and the coming 24 hours as bars, the cheapest three
hours in a row marked; the line from the street is green or red-orange with it. The bands are the quarters of today's prices.
The hours ahead come from Nord Pool or Tibber (below), one day at a time and tomorrow's from 13:15 the market's time, and **only
for a sensor the house file names** as `energy.grid.price`: with the price only in the Energy settings there is the price now
and no hours ahead. Inside Home Assistant (the card, and Studio's panel for an administrator) the settings' own sensor is asked for too. The currency and unit are the sensor's. A fixed price has nothing to choose by and is not shown.
`src/core/price-strip.ts` is pure, also for the card.

### Services that only answer

Some things are no entity's state: a mower's map and planned route, where a vacuum is, the prices of a day (#951). Home
Assistant gives them as the answer of a service (`call_service` with `return_response: true`). Home Studio may ask these and
no others. The list is `RESPONSE_SERVICES` in `src/core/response-services.ts`, apart from the list of what may be read and
the list of what may be controlled:

| Service | Sent with | Gives | At most | What it costs |
|---|---|---|---|---|
| `mammotion.get_geojson` | `entity_id` | areas, obstacles, dock, base station | every 4.5 min; docked: once when a page opens, then not for 12 hours | a mower that is online reports its place for the next 5 minutes: battery and cloud traffic |
| `mammotion.get_mow_path_geojson` | `entity_id` | the planned route | every 5 min | nothing: the integration holds it already |
| `mammotion.get_mow_progress_geojson` | `entity_id` | what is left of the route (some models: the way driven) | every minute | asks the mower for newer numbers |
| `roborock.get_maps` | `entity_id` | names of maps and rooms | every 30 min | nothing: held already |
| `roborock.get_vacuum_current_position` | `entity_id` | `{x, y}` | every 30 s | fetches the map anew |
| `ecovacs.raw_get_positions` | `entity_id` | the robot's own raw answer | every 30 s | a question to the robot |
| `nordpool.get_prices_for_date` | `config_entry`, `date` | the prices of one day | once an hour | a request to Nord Pool for a day not yet read |
| `tibber.get_prices` | `start`, `end` (one day) | the prices of one day | once an hour | sometimes a request to Tibber |

None of them starts, moves, plans or changes anything, and nothing that does may be added (`plan_route`, `fetch_mow_path`,
`start_*`, `set_*`). What is checked, on the server, before each call:

- The service is on the list, and it is sent with exactly the fields above. An entity is one id of the right kind: not a list,
  `all`, a template, a device or an area. The message is built anew from the checked text, so nothing else of a request reaches
  Home Assistant.
- **The open house names it.** A robot by a device's `track: {source, entity?}`, where `source` is the same integration
  (`mammotion`, `roborock`, `ecovacs`); a price by `energy.grid.price`. A price sensor must belong to the integration by Home
  Assistant's registry, which is also where `config_entry` comes from. A house without these asks nothing.
- **It can be shown.** Live asks only a robot whose place in the house is known: a mower in a house placed on the map, a vacuum
  whose map is lined up. **Line up the robot's map** asks the one that is being lined up.
- **Someone looks.** A page asks with `reads=` on its live stream, and only while it shows the thing; when it closes, the asking
  stops. The connection is up, and a robot is `mowing`, `cleaning` or `returning`. Docked, paused or unknown: nothing is asked,
  with one exception: a docked mower's map (`dockedMs`) is asked once when a page that shows it opens, and not again within 12
  hours of the last time it was asked, whatever page or reload asks and also when that failed. The server remembers this in
  memory, so a restart of Home Studio forgets it.
- One call at a time, at most as often as in the table however many pages are open. A page opened again gets the last answer,
  kept in memory only, with `at` saying how old it is. After an error: 60 s, then 5 minutes between tries.

A refusal sends nothing. In code: `robotReads(raw)` lists what a house may ask, `createHaLive().setScope(house, entities, reads)`
asks and `onData` hears. The card builds the same message with `responseMessage` and sends it with `hass.callWS`; a user who is
not an administrator needs the right to the entity. The editor inside Home
Assistant's panel asks through the panel (`reads`, [below](#live-inside-home-assistants-panel-658)), which checks against the published house.

## The dev server's API

Development only (a production server answers 404), to same-origin requests from localhost only, like the
task list's API.

| Route | |
|---|---|
| `GET /api/ha/status` | `{configured, source: env\|file, url, tokenSaved, connected, fetchedAt, count, haVersion, error}` |
| `GET /api/ha/instance` | `{url, name, timeZone}`: the instance's own name (`get_config`), shown by Live's status |
| `GET /api/ha/location` | `{latitude, longitude}` from Home Assistant's own configuration (`get_config`), read only when **Use Home Assistant's location** is pressed (#406); 404 when none is set |
| `GET /api/ha/entities` | `{entities: [{entity_id, name, domain, device_class, area_id, area, device, state, unit}], areas: [{area_id, name}], fetchedAt}`; `?refresh=1` re-reads |
| `POST /api/ha/refresh` | re-reads, answers as `/entities` |
| `POST /api/ha/test` `{url, token}` | tries the connection without saving; no token: the saved one |
| `POST /api/ha/settings` `{url, token}` | saves; no token keeps the saved one |

| `GET /api/ha/live?house=<id>&entities=a.b,c.d,weather.*` | a Server-Sent Events stream of live states, see below |
| `...&reads=<service>@<entity>,...` on the same stream | also asks [services that only answer](#services-that-only-answer): event `data` with `{key, at, response}` or `{key, at, error}` |
| `GET /api/ha/wishes?house=` | the to-do lists (from `get_states`) and the open items of the one chosen for this house (`todo.get_items` over REST for that entity; no other service), for the editor's Wishes list (#396). Always 200 with `{problem: "not-configured"\|"auth"\|"unreachable"}` when Home Assistant cannot be read |
| `POST /api/ha/wishes {house, list}` | remembers which list holds the house's wishes (`""`: none) in `<config>/wish-lists/`, never in the house |
| `GET /api/ha/snapshot[?refresh=1]` | the versioned snapshot `HaSnapshotV1` (src/ha/snapshot.ts): instance, revision, connection, capabilities, floors, areas, labels, devices, entities, states, services, automations, cameras and the registered actions. Kept current by state and registry events; when the link drops the last data is served with `stale: true` and the server reconnects. `refresh=1` re-reads everything and retries a refused token. A `media_player`'s title, artist, app and picture are left out |
| `GET /api/place-guide/state?house=<name>`, `POST /api/place-guide/skip?house=<name> {ids, skip}` | the devices skipped in the editor's **Place devices** (#420), with the chat's access checks (loopback, same origin); not under `/api/ha/` and never reaches Home Assistant |
| `GET /api/ha/capabilities` | `{instance, revision, connection, stale, capabilities}` |
| `GET /api/ha/history?entities=a.b,c.d&start=&end=` | `{start, end, history: {entity_id: [{state, at}]}}`; at most 24 entities and 7 days. `&places=1` adds `attributes` with a device tracker's `latitude`, `longitude` and `gps_accuracy` (where a robot has driven, #950) |
| `GET /api/ha/statistics?ids=sensor.a&start=&end=&period=hour` | `{start, end, period, statistics: {id: [{start, mean, min, max, sum, state}]}}`; at most 31 days |

| `GET /api/ha/camera?house=<id>&entity=camera.a` | one still of a camera that the open house binds, never kept ([Camera pictures](#camera-pictures)) |
| `GET /api/ha/why?house=<id>&entity=a.b&at=<ISO>` | why an entity's last five changes up to a moment came about (#284, below) |

Errors are `{error, code}`: `not-configured` (503), `auth` (401, the token was refused), `connect` or `timeout`
(502), `invalid` (400), `busy` (429, more than 8 open streams).

## What each field lists

| Field | Lists first | Then |
|---|---|---|
| a lamp's `entity` | `light.*` | `switch.*` |
| a door's or window's `entity`, a gate | `binary_sensor` door, window, opening, garage_door | other binary sensors |
| a room's `temperature`, `humidity` | `sensor` of that device class | other sensors |
| a room's `area` | Home Assistant areas | |
| `motion`, `leaks`, `power`, `grid.sensor` | motion/occupancy, moisture, power sensors | |
| a device's `entity` | by its `kind`: `media_player` for screen, speaker and turntable; `climate` for heat … | |

A selected room also names its area under its size ("Home Assistant area · Hall" or "Unassigned"), but only when
there is a Home Assistant to speak of: a connection is set up, the editor runs inside Home Assistant, or the house
already binds a room to an area or a thing to an entity. The `area` field itself is always among the room's keys.

Entities in the area of the thing's room come first. An entity the house already uses elsewhere is marked
with where (`ground.lamps[0].entity`).

## Publishing from the computer

`home-studio publish <house.yaml> plan|apply|rollback|status --target ha` (#378) uses the same saved URL and token to
publish through the Home Studio integration (ha-home-studio) the way its sidebar panel does: `POST /api/home_studio/publish`
with the token as a Bearer header, and the websocket commands `home_studio/studio/versions`, `home_studio/studio/activate`
and `home_studio/studio/draft` (with `home_studio/studio/save` for `ha draft push` below: `STUDIO_COMMANDS` in `src/ha/client.ts`, sent only by `studioRequest`; the read-only
allow-list above is unchanged). The plan also reads `get_states` to list bound entities Home Assistant lacks or reports
`unavailable`. The plan names the older versions Home Assistant will remove (#809). Nothing is written without `apply --approve <plan hash>`. See docs/agent-guide.md (Publish).

## Which house is newest

`home-studio ha status <project|house.yaml> [--json]` (#810) gives one answer for the three copies of a house: the file on
this computer, the draft in Home Assistant (what the sidebar panel opens) and what is published (what the dashboards
show). It only reads. The texts are compared, never their times: a file that was only touched is not newer.

```
This computer is newer.
  this computer  2026-12-27 14:32  changed since the last sync
  draft          2026-12-26 09:10  revision 6, as at the last sync
  published      2026-12-26 09:12  version 20261226T0912-aa, the same as the draft
  last sync      2026-12-26 09:10  revision 6
  Home Assistant http://homeassistant.local:8123
Next, send it: home-studio ha draft "house.yaml" push
```

`state` in the JSON is one of `in-step`, `draft-newer`, `published-differs`, `computer-newer`, `ha-newer`, `both-changed`,
`never-sent`, `other-instance`, `not-reachable`; the names are stable. With `other-instance`, `other` is `{match: other|unknown, url, name?}`. `next` is `push`, `pull`, `merge`, `publish` or null
when a person has to choose. `unreachable.why` is `not-set-up`, `connect`, `timeout`, `token-refused`, `no-integration` or
`error`. Exit 0 answered, 1 not reachable or cannot read, 2 bad input. The rules are in `src/core/ha-status.ts` (pure: facts
in, answer out; the files of the house count too, in `files`), and the editor's dialog gives the same answer. Tests: `test/ha-status.test.ts`.

## Keeping a desktop project and Home Assistant's draft in step

`home-studio ha draft <project|house.yaml> status|pull|push|merge|changes [--force] [--this-instance] [--dry-run] [--json]` (#288) uses the same saved
connection and the integration's `home_studio/studio/draft` and `home_studio/studio/save`: the house the sidebar panel
edits. `status` says in sync, local changed, HA changed, both changed (a conflict, exit 2) or never synced, and whether HA
holds a saved draft, only the published house, or nothing. `pull` writes HA's draft into the project (a `before-ha-pull`
snapshot first, then the same locked write as every other command) and lists what it changes; it is refused when the
local house changed since the last sync. `push` is refused when the text of HA's draft is not the one last synced, and saves
over the revision it just compared, so a draft saved in between is refused too (Home Assistant answers `stale`). `--force` takes or sends one side anyway; `--dry-run`
changes nothing. **Push never publishes**: the dashboard keeps its build until `publish --target ha`. The last sync is
kept in `private/ha-draft.json` (a loose house: `<house>.ha-draft.json`): `{url, instance?, name?, revision, hash, at, sent?, files?}`, the sha256 of the
text at that moment and never the token. `sent` says that a house was sent from here, not only fetched (#816). The text itself is kept beside it (`private/ha-draft.base.txt`, or
`<house>.ha-draft.base.txt`, #811) so both sides can be combined later. Neither file is published, exported or packed, not
even with `pack --private`. Tests: `test/ha-draft.test.ts`.

### Which Home Assistant

An address does not tell which Home Assistant it is (#817): one has several, and another may get the same one. The Home Studio
integration therefore makes a random id, once, and gives it with Home Assistant's name to administrators, as `instance: {id, name}` in the
answer of `home_studio/studio/draft`. It is not Home Assistant's own uuid. The sync file keeps it. The page of the editor
never gets the id, only names and hosts.

| The last sync and this Home Assistant | Taken as |
|---|---|
| the same id, any address | the same one: the last sync counts, and the next one keeps the new address |
| other ids, also at the same address (set up anew) | another one |
| an id missing on either side, the same address | the same one. A sync without an id gets it at the next contact, `status` included |
| an id missing on either side, another address | not known: asked, and not said to be another |

With another one, or when it is not known, `push`, `pull` and `merge` stop (exit 2) with `--force` too, and so do `publish apply` and
`publish rollback` with `--target ha` (exit 3); `publish plan` says it. **`--this-instance`** says that this one is meant. The house then counts
as never synced with it, so a draft of its own there still needs `--force`. The same house in another Home Assistant is not "in step". A house without a last
sync has nothing to compare with: publishing alone leaves none.

- **A name that stops resolving**, such as a `.local` name, and the IP address in its place (in the settings or as `HA_URL`): the same one when
  the integration gives an id and the last sync has it. With an older integration it is asked about.
- **A backup restored on another machine** brings the id along (`.storage/home_studio.studio_instance`). For a move that is right: it is
  the same Home Assistant. A copy that runs beside the first cannot be told from it, and `status` and the dialog only say that the address is
  another. The draft is still compared by its text, so changes made in the copy are not overwritten. To
  tell them apart, stop the copy, remove that file there and start it: it gets an id of its own.
- The id stays through restarts and updates, and when the integration is removed and added. When it cannot be stored, none is given.
- Code: `src/core/ha-instance.ts`. Tests: `test/ha-instance.test.ts`.

**The files of the house** (#813). The pictures, models and heights file that the house names (`dependencyPaths`, inside its folder also
after following links) travel with it. `status` counts and names them: the same, missing there, missing here, different and who
changed it, missing in both, too large, or that Home Assistant needs a newer Home Studio integration. A house with the same text
and other files is not in sync. `push` sends what Home Assistant lacks and then saves the draft with the list of them; a run
that was cut off goes on where it stopped. `pull` adds those that are missing here and only names those that are different:
`pull --replace-files` takes Home Assistant's, with yours in History first. In `merge` a file is `file:<path>` for `--mine` and `--theirs`.
A fetched file is held against its size and SHA-256 before it is moved into place, all of them before the first, and only
inside the house's folder: never through a link, over the house, or as a private, hidden or credential file. The sync file remembers the
list (`files`), which tells who changed a file; one from before that is read too, and then a different file is asked about.
Limits: 60 MB a file, 300 MB and 300 files in all. Home Assistant keeps the files by their SHA-256, for administrators only
(`PUT` and `GET /api/home_studio/files/<sha256>`, `home_studio/studio/info` and `files/have`), and `publish --target ha` keeps the list
with the version, with who built it (`built_by`: version, commit and `cli` or `desktop`; no user or computer name, #814).
Code: `src/core/ha-files.ts`, `src/cli/ha-files.ts`. Tests: `test/ha-files.test.ts`.

**Both changed: `merge`** (#811). `home-studio ha draft <house> merge [--take mine|theirs] [--mine <thing>] [--theirs <thing>]
[--unlock <id>:<quantity>] [--write] [--json]` starts from the text of the last sync, finds what each side changed (a wall, a
room, a piece of furniture, compared whole) and puts Home Assistant's changes into the house here. Without `--write` it only
lists, in words, what would come in and what is left to send. With it, a version is kept first (no version, no write), and
**sending stays a separate `push`**.

```
merge: nothing written: both changed the same thing; choose for each
  ground/furniture/sofa
    mine    Moved Sofa: 0.40 m · Living room, Ground floor
    theirs  Renamed Red sofa: Name Sofa → Red sofa · Lounge, Ground floor
Choose with --mine or --theirs for each, for example --mine ground/furniture/sofa, or for all with --take mine or --take theirs.
```

- What both changed is never guessed: it is listed and the exit code is 2. A thing changed here and removed there is asked too.
- The result is the text here with Home Assistant's changes in it: comments, order and ids here stay. A comment written only
  in Home Assistant's text does not come along.
- A confirmed measurement changes only with `--unlock` (docs/agent-guide.md, Certainty), also when it follows from
  something else, such as the height of a floor. What was measured anew in Home Assistant stays confirmed.
- Without the text of the last sync (it was made before this program kept it, or the file is damaged) `merge` says so and does
  nothing. A version in History with exactly that text is used when there is one.
- Only one side changed: it says which, and to push or pull.

For programs: `draftMerge` in `src/cli/ha-merge.ts`, `combineInto` in `src/core/combine.ts`, the list in words in
`src/app/change-list.ts`. `draftPull`, `draftPush` and `draftMerge` take `expect: {localHash, haRevision}` from a status that
was shown, and refuse when either has changed since. Tests: `test/ha-merge.test.ts`.

**What changed there, as an edit batch: `changes`** (#815). `home-studio ha draft <house> changes [--out batch.json|batch.yaml]
[--partial] [--json]` is for a house that is made by replaying edit batches: an edit made in the panel would be lost at the next
replay. It writes what changed in Home Assistant's draft since the last sync as operations that `home-studio edit` takes. It
reads only: the house here, the draft and the record of the last sync stay as they are.

- **Checked before it is given.** The batch is replayed on the text of the last sync and the result is held against Home
  Assistant's house as data, lists in their order. Comments and formatting are not part of that comparison and do not come along.
- **Never whole when it is not.** What has no operation, or comes out otherwise, is named and the exit code is 5. No file is
  written then, unless `--partial`: the file says `partial: true` with `not_covered`, and `edit` refuses it without its own `--partial`.
- No operation exists for: the order of things in a list (floors have `floor.move`), heating (`heat`), `timeline`, `paths`,
  `collections`, `prices`, `ha_sensors`, `ha_entities`, `card`, `radio`, `plan_dimensions`, a wall's `layers` and `u`,
  and the `parts` of an outdoor thing.
- Confirmed measurements that change are listed with the `--unlock` that the replay needs. The batch never holds an unlock.
- More operations than one `edit` takes (100, or 64 KiB) come as `batch-1.json`, `batch-2.json` ..., to be used in turn. A file that is
  there already is not written over.
- Pictures, models and other files that the changes name are listed, not fetched.
- With another Home Assistant, without a last sync, or when its text is not kept, it stops (exit 2) and says what to do.

```
home-studio ha draft house.yaml changes --out panel.json
home-studio inspect house.yaml                                              # the revision
home-studio edit house.yaml --expect REV --preview after.png < panel.json
home-studio edit house.yaml --write --expect REV < panel.json
```

Code: `src/core/house-batch.ts` (pure), `src/cli/ha-changes.ts`, `id.set` in `src/core/ops/id.ts` (an id is made from the text of the
file, so a batch has to say it). Tests: `test/house-batch.test.ts`, `test/ha-changes.test.ts`.

**The neighbours' file** (#761). When the house's `site.context` names a GeoJSON beside it, it travels with the draft
over `home_studio/studio/context` and `home_studio/studio/context/save` (also in `STUDIO_COMMANDS`). The integration
keeps it under its own fixed name (`context.geojson`, admins only, beside the draft and in each published version), checks
that it is GeoJSON under 2 MB, and never serves it to the dashboards: it shows where the house is. `push` sends it when
HA lacks it or has another (also when the house text is already in sync); `pull` writes HA's beside the house when it is
missing here, and replaces a different one only when the house itself is pulled or with `--force`; `status` (and
`--json`'s `context`: `{path, local: present|missing|unsafe, ha: same|differs|missing|unsupported}`) says which, and
says so when HA lacks it (the panel and the dashboards then show no neighbours). A `site.context` path outside the
house's folder is never sent; an integration older than the file is reported, and the house still syncs. In the panel,
the editor reads `site.context` from Home Assistant (`src/ha/panel-page.ts`), so the neighbours show while editing and
Publish builds them into `twin.json` for the card. Share and pack leave the file out, as before.

## Live states

`GET /api/ha/live` streams the states of the entities a house binds (`houseEntities(raw)` in `src/app/ha-live.ts`,
from `usedEntities`) plus `sun.sun` and `weather.*` (the card's sun and weather) to the browser.
**Server-Sent Events** because the stream is one-way and read-only, EventSource-style framing reconnects and
passes through the same-origin/localhost checks of an ordinary GET, and a WebSocket would add a second
authentication path. `entities` is a comma list of ids; only `weather.*`, `person.*` and `sun.*` may be wildcards;
at most 600 entries.

| Event | `data` |
|---|---|
| `status` | `{status, at, reason?}`: `connected`, `resynced` (after a reconnect), `stale` (no heartbeat), `disconnected`, `auth-failed` |
| `snapshot` | `{entities: [state], missing: [ids HA does not know], fetchedAt}`; sent first and again after each reconnect |
| `state` | one HA-shaped state `{entity_id, state, attributes, last_changed, last_updated}`, or `{entity_id, removed: true}` |

States pass through as HA reports them (`unknown`, `unavailable`). Attributes are cut to an allow-list per domain
(`attributeAllowList` in `src/ha/live.ts`). Only requested entities are ever sent.

One HA socket serves all open pages. It opens with the first page and closes with the last, and asks only for
`get_states`, `subscribe_events` (`state_changed`) and `ping`. A ping goes out every 10 s: with no answer for 25 s
the stream says `stale`, after 50 s it drops the socket and reconnects (1, 2, 5, 15 s steps) and says `resynced` with a fresh
snapshot. A refused token says `auth-failed` once and is not retried until the settings are saved again.
Changing house or bindings means closing the stream and opening another (`createHaLive().setScope`); the
adapter clears the old states first. The browser adapter `src/app/ha-live.ts` implements `StateSource` of
`src/viewer/contract.ts` (`live`, `stale` or `disconnected`; never simulated) and reads the stream with fetch.
Limits: a page switch briefly reopens the HA socket; weather forecasts and entity registry rows are not streamed.

## Camera pictures

A tap on a camera or doorbell with `entity: camera.…` in Live opens a box beside it with a still (#969). These are pictures
of people's homes, so this is all that happens:

| Who asks | Whom | When |
|---|---|---|
| Studio's page (local server) | `GET /api/ha/camera?house=&entity=camera.a` on the same server | when the box opens, then every 10 s while it is open, one at a time |
| the dev server | `GET <Home Assistant>/api/camera_proxy/camera.a`, with the token | once for each of those |
| a page inside Home Assistant (Studio's panel, and the card once it passes `pictures`) | the entity's own `entity_picture`, only on Home Assistant's own origin | the same: at once, then every 10 s while the box is open |

- **It stops** when the box closes: its button, Escape, a tap elsewhere, another floor, view or source, a new model, a hidden
  page, or the camera leaving the view. A request under way is ended, to Home Assistant too. Turning the model a little
  keeps the box beside its camera.
- **Nothing is kept.** The still is in the page's memory until the next one or until the box closes. It is not written to disk,
  logged or cached (`Cache-Control: no-store`), and is not in playback, saved views, links, shared houses, exports, renders or
  the AI chat. It lies over the 3D view and is not part of it, so a picture or film of the view does not have it. A
  screenshot that you take of the whole screen does.
- **The dev server refuses** everything but a `camera.` entity that stands as a thing's `entity` in the saved house on disk
  (400 `invalid`, 404 `no-house`, 403 `not-bound`). The page names a camera, never an address. A redirect is not followed, and the
  answer must be a JPEG, PNG, GIF or WebP by its first bytes, at most 8 MB (502 `redirect`, `not-picture`, `too-large`,
  `no-picture`). No error says the token or the address. A camera's `entity_picture`, which holds its own access token, is
  taken out of the live stream to the page.
- **No picture and no request**: Simulated (a placeholder says so), a playback of the past, states that are not current, a guest's
  view and a shared house. The viewer never asks for a
  stream. **Details** shows the camera's state in Studio; in the card it opens Home Assistant's own dialog, which plays the camera.

Code: `src/app/ha-camera-api.ts`, `src/ha/camera-still.ts`, `src/core/still.ts`, `src/viewer/camera-{layer,picture}.ts`. Checked by
`bun test test/camera-pictures.test.ts` and `bun run test:cameras`.

## Why did this change?

Task #284. In Live with the Home Assistant source, and in its playback of the last 24 hours, a chosen thing has **Why did this change?**: its last five changes up to
the moment shown, each marked **Recorded** (Home Assistant's records name the person, automation, script or service),
**Only probable** (something in the same room changed within two seconds before: a guess, and said to be one) or **Not known**
(with the reason). A named thing can be chosen and a time shown in playback. `src/ha/why.ts` reads, `src/core/investigate.ts`
decides, `src/core/why-answer.ts` is the answer's shape and `src/app/why-words.ts` its sentences.

Everything is read when asked, with four read-only messages: `history/history_during_period`, `logbook/get_events`, `trace/contexts`
and `trace/get` (the last three added to `READ_ONLY` for this). Bounds: one entity, a day back (a week when that holds no
change), five changes, 12 runs. Nothing is kept or logged; people are named by their `person` entity, their user ids and the
traces' configuration never reach the page.

- History and logbook give no context id for a change. The logbook names the automation; asking it for each run's context
  shows which run made the change; the kept trace says what started it. Without the trace the logbook's own words are used.
- Traces need an administrator's token and only an automation's last few are kept. Without them the automation is still
  named, and what is missing is said.
- An account without a `person` is said to be one. A change with neither person nor automation (a wall switch, the device's
  own app) is **Not known**, never a cause.
- Gaps: at each start Home Assistant writes `sun.sun` anew, and the logbook confirms the start and shows the silence before it.
  Without the `sun` integration gaps are not seen.
- Guesses need the house to be open on the dev server (its rooms); otherwise there are none.

## Controlling bound lights and window coverings

Task #82. Off by default and never persistent. The read connection above still sends only its allow-list
(`READ_ONLY` in `src/ha/client.ts` refuses `call_service`); controls use a separate method, `HaConnection.callService`,
which sends only the registered services of `CONTROL_SERVICES` (today `light.toggle`, `light.turn_on` with an optional
`brightness` 0–255, `light.turn_off`, and `cover.open_cover`, `cover.close_cover`, `cover.stop_cover`) and nothing else.
Since #836 also `toggle`, `turn_on` and `turn_off` for `switch`, `fan`, `media_player` and `input_boolean`, with no data but
`entity_id`. A switch can run a heater or a pump, and the confirmation says so.

**Colour, warmth, effect and scenes (#965).** `light.turn_on` may also carry one of `rgb_color` (three whole numbers 0–255),
`color_temp_kelvin` and `effect`, and `transition` (0–10 s; no control in the page uses it). `src/ha/light-control.ts` checks the
shape and builds the data anew, both in `control.ts` and again in `HaConnection.callService`. `control.ts` also asks what the lamp
says at that moment: a colour needs a colour mode in `supported_color_modes`, a warmth `color_temp` there and the lamp's own
`min_color_temp_kelvin` to `max_color_temp_kelvin`, an effect must be in its `effect_list`, and a lamp without a state takes none of them.
`scene.turn_on` takes no data and only a scene whose area in Home Assistant is the `area` of a room in the house file
(`src/ha/scenes.ts`; hidden and disabled ones are left out). The areas are read when the scene is run; when they cannot be read in time,
or control ended meanwhile, nothing is sent. `GET /api/ha/scenes?house=` gives the page the same list. What a scene holds is not known
to Home Studio and can be locks, garage doors or alarms: the page says so and asks once for each scene in a page.
In the box a tap opens, a lamp has a colour ring, a warm-to-cold slider and its effects, each only when it has them, and a room its
scenes. A slider or the ring sends once, when it is let go; an effect whose name says it flashes asks first; a dry run shows what would be sent.
The lights of a strip's `segments` are bound lamps too.

| Route | |
|---|---|
| `POST /api/ha/control/enable {house, confirm}` | `confirm` must equal the instance address (the one `/api/ha/status` shows). Answers `{grant, house, instance, expiresInMs, allowed: [{domain, service, entities}]}` |
| `POST /api/ha/control/disable {grant}` | ends the session |
| `GET /api/ha/control?house=<id>` (header `x-control-grant`) | `{available, instance, enabled, expiresAt, connected, kinds, allowed}`; `allowed` is empty without a valid grant |
| `POST /api/ha/control/perform {grant, action: {kind, entity_id, …data}, id}` | `{outcome: 'done'\|'denied'\|'timeout', reason?, id}`; HTTP 200 for every answered request |

**Checks, in this order.** The grant exists (a grant ends when the configured address changes, and the live socket must be to that address), is for this house, and was used in the last 30 minutes (use extends it). It
lives in the server's memory only, so a restart ends it. `id` is 1–64 characters. `kind` is registered and the entity
belongs to its domain. The entity is bound by a **lamp or device `entity`** (a cover: only by a window's
`covering.entity`, so never a garage door bound as a device; a switch, fan, player or helper that is also bound under a door or window opening is refused) in the house file as it is on disk now
(`controllableEntities`, over `usedEntities`); for an element with an installation history, only its current confirmed install, never a past device or a replacement waiting for confirmation ([format](format.md#installation-history-installs), #319). The action has no other fields, and data only on `light.turn_on`. The live
stream for that house is connected, not stale. Only then is the command sent, once. Refused requests send nothing to
Home Assistant. The grant is random and unrelated to the HA token; no response carries the token.

**Outcome.** `done`: Home Assistant answered the `call_service` with success (the state change follows on the live
stream). `denied` with a `reason`: any refusal above, or Home Assistant refusing. `timeout`: no answer within 5 s. A
late answer is ignored. "Pending" is the client's state while the request is out.

**Never replayed.** Nothing is queued or retried: not on a disconnect, a reconnect, a reload, a server restart, editing or
simulation (which never reach this server). A second `perform` with the same `id` in a session gets the first answer and
sends nothing. A disconnected or stale stream refuses commands.

Browser side: `createHaActions()` in `src/app/ha-actions.ts` is the viewer's `ActionAdapter`. Its `allowed` is empty and
`perform` answers `denied` (without a request) until `enable(house, confirm)` succeeds. It keeps the grant in memory
only, so a reload is off again.

**In Live (#81, #239).** Live offers Home Assistant as a state source when `/api/ha/status` says a connection is configured (otherwise the
Live button is disabled with the reason). Inside Home Assistant's own panel Live opens with the real states (#840), observing only; on the local
server it opens simulated. One status element on the view always names the state:

| State | Means | Left by |
|---|---|---|
| Simulated | made-up states, no Home Assistant | choosing Live |
| Observing | live states, nothing can be sent | Enable control, Replay, choosing Simulated, leaving Live |
| Controls enabled | a tap acts on real devices (or, with Dry run, shows what would) | Disable, Replay, anything below |
| Historical | the last 24 hours as recorded; nothing can be pressed | Back to live (to Observing) |

**Simulated** (#836): a click or tap on a lamp, switch, TV, speaker, fan, machine, window covering or a door switches it
in the picture, and the panel's boxes follow. Lamps, TVs and speakers with no entity can be switched too: the preview is
built with made-up entities (`light.home_studio_sim_…`, `src/app/sim-things.ts`) that are never written to the house
file, never followed or controlled in Home Assistant. `bun run test:live-tap` checks it.

**The lamps' light** (#964): under Lamps in the simulated panel, choose one lamp or all, then its own light, a white
(2200 to 6500 K) or a colour, and an effect (colour loop, candle, slow pulse). With Home Assistant's states a lamp shows
what its `color_mode` says, its white channels included. Strobe and other flashing effects are drawn as a slow pulse, a lamp
that is switched on and off very fast is held steady, and with reduced motion set in the system every lamp is steady. An effect
Home Studio does not know the look of has its name on a tag at the lamp.

It also shows the instance's name and how fresh the data is ("updated 5 s ago", "stale", "reconnecting").
Entering Live starts in Observing. "Enable control…" shows the instance and the bound lamps and asks for the
instance address; a tap on a bound light or switch then toggles it, and the box a tap opens has a turn on/off button
(for a lamp also a brightness slider), each showing sending…, done, denied or timeout. While observing, that box says
control is off and offers the same confirmation; for a thing with no entity it says it is not linked. Leaving Live, a house switch or reload of the house, a
lost connection, a different instance, replay or a page reload turns control off; it never turns on by itself.
The state machine is `src/app/live-state.ts`, the element `src/app/render-state.ts`, the session
`src/app/render-live.ts`; `bun run test:live` and `test:live-workspace` check it in Chrome against the fake
(`HOME_STUDIO_HA_HEARTBEAT_MS` shortens the heartbeat there).

### Robots (#958)

Live can send the house's vacuums and mowers: Start, Pause, Stop and Go home, **Clean this room** (or several) for a vacuum, and
Start, Pause and Go home for a mower. The rules are one pure file, `src/ha/robot-control.ts`, used by the server, the page and the panel.

- **Off until switched on.** Robots are a choice of their own inside a control session: a box in the confirmation that is never ticked
  beforehand, or **Robots too** while control is on. It ends with the session and is in no file, archive, share or browser storage.
- **Every start asks**, in a box that names the machine, what it will do, where, and that a machine will start moving. A yes counts once.
  Go home asks too, unless the machine is known to be moving (a state that says so, heard in the last 10 minutes). The box closes
  with nothing sent if the machine's state, the house or the control session changes under it.
- **Pause and Stop never ask**, and go out also when the last state is old, unknown or unavailable, or the connection has gone quiet.
- **Only this house's robots**: an entity bound as a device of kind `vacuum` or `mower`. `vacuum.clean_area` takes 1 to 20 areas that are the
  `area` of rooms in the house, and only when Home Assistant has the service (2026.3), the vacuum has the feature, and its own rooms are
  matched to those areas (in the settings of the vacuum entity in Home Assistant). Otherwise the box says which of these is missing.
- No brand's own services, no areas for a mower, no other data. No answer and an error are said as they are: the machine may have
  started. Nothing is sent again by itself or kept for later.

| Route | |
|---|---|
| `POST /api/ha/control/robots {grant, on}` | robots on or off in this session; `on` must be `true` or `false` |
| `POST /api/ha/control/robot {grant, id, action: {kind, entity_id, cleaning_area_id?, confirmed?}}` | as `perform`, with a `code` for a refusal; a start without `confirmed: true` is refused |
| `GET /api/ha/robots` | `{cleanArea, mapped}`: does Home Assistant have `vacuum.clean_area`, and which areas each vacuum knows |

`vacuum` and `lawn_mower` are not in `CONTROL_SERVICES`, so `perform`, a tap in the picture, scenes, `HaConnection.callService` and the panel's
`serviceAllowed` refuse them. The agent, the MCP tools and the command line have no way to a robot (`test/robot-control.test.ts` checks it).
The dashboard card and the integration's panel (ha-home-studio, #1011) go by the same file, through `hostRobotRefusal` in `house-live.js`, right before
each call. The card has its own switch and its own question; there Pause and Stop work also with the switch off. `bun run test:card-robots`, `test:ha-live-panel`.
Simulated, the made-up robot does what is asked in the picture, with the same question, and nothing is sent. `bun run test:robot-ask`.

### Live inside Home Assistant's panel (#658)

In the integration's "Home Studio" sidebar panel (`?host=ha`) there is no dev server: the panel page holds `hass` and
answers the editor over `postMessage` (`src/ha/panel-channel.ts`; the panel is ha-home-studio's
`frontend/home-studio-panel.js`). Live offers Home Assistant as a state source when the panel answers `features` with `watch`; an older
integration says to update it. The checks and the watch are this repository's own, in `house-live.js` ([viewer-contract.md](viewer-contract.md)). Then:

| Request / push | What it does |
|---|---|
| `{op: 'watch', watch, entities}` | the house's entities plus `sun.sun` and `weather.*`; answered with `{entities, missing}` (the snapshot) |
| `{hs: 'states', watch, changed, removed}` | pushed by the panel, at most every 250 ms, each entity at its latest |
| `{hs: 'states', watch, status: 'disconnected' \| 'resynced', snapshot?}` | Home Assistant's socket lost, and back with every state again |
| `{op: 'unwatch', watch}` | leaving Live (the panel also stops when it is left) |
| `{op: 'watch' \| 'unwatch', part: 'energy', …}` | a second watch beside Live's, for the energy layer's sensors; it never widens what `service` may be asked for |
| `{op: 'reads', watch, reads: ['<service>@<entity>', …]}` | what this watch asks of [the services that only answer](#services-that-only-answer), answered with `{taken, refused: [{key, why, code?}]}`; `[]` ends it, and so does the end of the watch |
| `{hs: 'read', watch, key, at, response \| error}` | pushed by the panel: an answer, or the last one there is |
| `{op: 'service', domain, service, data}` | `hass.callService`, admins only, only `CONTROL_SERVICES` on one watched entity |
| `{op: 'service', robots: true, confirmed?, domain, service, data}` | a vacuum or a mower (#958), only to a panel whose `features` has `robots`; it asks `hostRobotRefusal` with the **published** house before `hass.callService`; the panel refuses a second start with the id of a request that already had its yes |

The panel finds changes by comparing `hass.states` at each `set hass` (Home Assistant replaces the object of each
state that changed): no subscription of its own is opened. The diff and throttle are `src/ha/panel-live.ts`
(`test/ha-panel-live.test.ts`). The editor's side is
`src/app/ha-panel-live.ts`: the same state source and control adapter interfaces as the dev server's, with
`src/ha/control.ts`'s rules run in the page (only what the house binds, nothing while the states are
not live, never a garage door or gate, nothing queued). Switches, fans, players and helpers are sent only when the panel's
`features` includes `switching` (its service list takes them); else the box explains. Control keeps its opt-in (type the instance address, the
page's own origin); a user who is not an administrator only observes. Playback reads
`history/history_during_period` through the panel.

**Robots, energy and why (#988).** `reads` and the second watch are there when `features` includes `reads`; the editor sends an older
panel neither, and an older editor never asks. They are for administrators only.
- The editor names keys, the panel decides (`src/ha/panel-reads.ts`). It reads the **published** twin.json itself, checks each key with
  `readRefusal`, and before every call reads the house again and builds the message with `planRead`. Nothing else in the editor's
  message is looked at. A robot that is only in the draft is refused with `code: 'not_published'`, which *Line up the robot's map* says.
- Intervals, back-off and the docked rule are the poller's. When a docked mower was last asked is in the browser's storage, one
  record for the panel and the dashboard card, so neither wakes it again for the other.
- A price sensor is the one the published house names, else the one of Home Assistant's Energy settings, as Home Assistant answered the
  panel. The editor reads `energy/get_prefs` once, when the energy layer is first switched on (again after another house or source was chosen).
- "Why did this change?" is `src/ha/why.ts` run in the page (`src/app/ha-panel-why.ts`): history, logbook and traces through `ws`,
  reads only, once per press, kept nowhere. The rooms for its guesses are those of the open house.

No token is ever passed into the iframe. `bun test/browser/ha-live-panel.ts` checks it with a stand-in for an older panel, and then with
the integration's own panel (`HOME_STUDIO_FRONTEND`, or the checkout beside this one).

### Pictures, models and versions inside Home Assistant's panel (#813, #814)

The editor in the sidebar panel works with the house's own files, not only its text:

- **Open** shows the plan pictures and the house's own models. Each file is fetched when it is first needed, a few at a time,
  checked against its size and SHA-256, and kept in memory while the page is open.
- **Add a picture or a model** as in the desktop editor. It says "goes to Home Assistant when you save". Until then it is in this
  page and in the browser's draft.
- **Save** first sends the files that Home Assistant lacks, then the text with the whole list of files the house refers to. If a file
  is refused or the draft was saved elsewhere meanwhile, nothing is saved, the reason is said and nothing is lost in the editor.
- **Publish** saves first when something is unsaved, and builds the house with the files.
- **A file that does not come** is named on the card "files this house uses cannot be found". The house is open all the same, a save
  goes through, and the house's text keeps naming the file.
- **Versions** says which Home Studio built each version, when that is known, and which one this editor is. When the house on
  the dashboards was built by another version, it says so. Publish builds it with this one.

An integration or a panel page from before this works as before. Then the editor says that Home Assistant needs a newer Home Studio
integration before a picture or model is picked. *Go on anyway* keeps the file in this browser only.

| Request | What it does |
|---|---|
| `{op: 'ws', msg: {type: 'home_studio/studio/info'}}` | `features` (`files`, `built_by`), `limits`, and `editor`: the version of the editor served there. `unknown_command`: none of it |
| `{op: 'features'}` | the panel page can carry files when its answer has `files` |
| `{op: 'file-get', sha256}` | `{data: ArrayBuffer}` |
| `{op: 'file-put', sha256, data}` | `{sha256, size}` |
| `studio/files/have`, `studio/save` with `files`, `studio/draft` | what is missing there; `path -> {sha256, size}` for the whole house |

The files are those of `dependencyPaths` (`src/io/project-deps.ts`), so never designs, history, private records or credentials.
The neighbours' file goes its own way (above). `src/ha/panel-files.ts` has the logic and `src/ha/panel-page.ts` the panel's side. Home
Assistant is often opened over plain http, where the browser has no `crypto.subtle`: the hash is then worked out in the
page. Tests: `test/ha-panel-files.test.ts`, `bun run test:ha-panel-files`.

### Unsupported dashboard actions

Only the actions above are supported (no `set_cover_position`). The HA dashboard card can do more through `hass.callService`; Studio does
not: switches, other covers (garage doors, gates), climate (set point, mode), media players (play, volume, source), locks, fans, scripts and
automations, scenes of areas no room is linked to, `more-info` dialogs (a host request that Studio answers with its own panels),
and groups, areas or devices as targets. Any of these answers `denied` ("not registered"). Further
actions are added to `CONTROL_SERVICES` with a test, one domain at a time.

Limits: the dev server, or Home Assistant's panel (above); one session per house; sessions are not shared between server processes; `done` is HA's
acceptance of the command, not a check that the lamp changed (the live state shows that).

## Model-derived sensors (K8)

A house can give Home Assistant sensors worked out from the model: a room's area, volume and ceiling height, open
windows per room, floor and house, floor areas, when the model was published, and the `ha_sensors:` with
`publish: true`. Opt in with `ha_entities:` (format.md); `except_rooms:` leaves rooms out. `home-studio entities
house.yaml` lists what would be made.

- **Only the published house.** Publish ships `derived-entities.json` with the version; the Home Studio integration
  makes one sensor per entry from the active version. Saving the draft changes no sensor.
- **Identity.** Each sensor's `unique_id` comes from the floor id, the room key and the quantity, never a name: a
  renamed room keeps its entity id in Home Assistant. Changing a room's `key` makes a new sensor.
- **Provenance.** Each sensor has `revision` (the build), `published_version` and `published_at` attributes.
- **Removing.** A sensor the house no longer asks for is removed with the next publish, also from Home Assistant's
  entity registry, also when you disabled it. A version without the file leaves the sensors unavailable.
- **Going back** to an earlier version gives that version's values; after a restart Home Assistant reads the active
  version again.
- **Disabled** sensors stay disabled and make no errors.
- **No loops.** Studio computes these from the model, never from their own states, and Home Assistant never uses one
  derived sensor as an input of another (it lists it as `ignored_inputs`).
- **Never offered as a link.** These sensors and the sun sensors are left out of the entity pickers, of suggestions
  and matching (Walk round and link, Place devices, `commission`, completeness, drift). One is known by its registry
  entry (platform `home_studio`, `unique_id` starting with `home_studio:`), also after a rename; without the registry,
  by its provenance attributes (`src/core/own-entities.ts`). A house that already links to one keeps the link: "Links to
  Home Assistant" in House settings and `home-studio health --snapshot` say so.
- **Sloping ceilings.** A room under a sloping ceiling gets the volume under the slope; its `ceiling_height` is the
  floor's height, with `mean_ceiling_height` and `min_ceiling_height` as attributes.
- **Which exist.** The integration's bridge (`home_studio/bridge/derived_entities`, ha-home-studio's docs/bridge.md)
  says which sensors it made, from which version, which are disabled and their states.

## Placement guide

Task #367. Which Home Assistant devices are not in the house yet, one at a time, room by room. `src/core/placement-guide.ts`
(`buildGuide(raw, snapshot, {skipped, only})`, pure) groups a K1 snapshot's entities by device and leaves out what is no
thing in the house: disabled, hidden, config and diagnostic entities, helpers (`input_*`, `template`, `group`, ...),
automations, scripts, weather and the like, devices of `entry_type: service`, and devices with only class-less sensors.
A device is placed once the house binds any of its entities (one named on a roof's panels or under `energy` places the panels, not the device behind them). Each waiting device has a suggested room (the room with its
HA area, else a room named like the area, else a room its name mentions), a kind and the entity it binds; the queue runs
in the house's room order, then by name. Progress is "placed of total".

Placing (`src/core/ops/place-guide.ts`, `placeCommands`) is one batch of ordinary edit commands, one undo step:

| HA device | becomes |
|---|---|
| light | `lamp.add` of the kind its name suggests (English and Swedish; ceiling when nothing matches) |
| media_player | `device.add` screen or speaker, drawn as what its class and name suggest: a wall TV, small speaker, soundbar, receiver, media box … |
| camera, climate, lawn mower, valve, switch/fan/vacuum | `device.add` camera, heat, mower, water, running, drawn and put at a height to suit (a switch with nothing else said is a smart plug) |
| garage door | `device.add` lift |
| motion, moisture, power sensor | `sensor.add` motion (in the room under the point), leak, power |
| door contact | `opening.set` on the door clicked near (within 1.2 m); a window's contact: `opening.set {entity}` or Walk round and link |
| temperature/humidity sensor | `room.set` temperature and humidity of the room under the point |
| the home's battery and the inverter, by the Energy settings (#959) | `device.add`, bound to the charge and to what the panels make |
| a group of solar panels in the Energy settings | `solar.set` on panels drawn on the roof there without an entity, else `solar.add` on that roof |
| anything else | `device.add` meter (tap for details) |

The looks and the suggestion are `src/core/device-looks.ts` (#459). `item.add` and `item.set` take `kind`, so furniture
already drawn (a TV) can be bound as a screen.

Skipped devices are kept per project in `private/placement.json` (a loose house: `<house>.placement.json`), never exported.
CLI: `home-studio place-guide <house> --snapshot f.json list [--only id,id] | next | skip <id> | unskip <id> | place <id> --at x,y [--floor f] [--dry-run]`;
MCP: the `place_guide` tool. Ids are HA device ids, or `entity:<entity_id>` for an entity without a device.

## Walking round to link devices

**Walk round and link…** (House tab ▸ Work with the house, and under "Not linked" in House settings ▸ Home Assistant) goes through the lamps, doors,
windows, sensors and devices that are linked to nothing, room by room (#323). It is made for a phone: open Home Studio in
Home Assistant's sidebar, or use the editor on a computer near by.

1. The plan shows the thing. Go there and press **I am there**: what changes on the way is not listened to.
2. Work it by hand (switch it, open it, walk past it). What changed in Home Assistant and could be that thing is suggested.
3. **Yes, link it** writes the link in the house file, one undo step. Nothing is linked without it, and nothing is ever sent
   to Home Assistant.

- Several changes at the same time are all listed, the room's own area and a like name first. **Work it once more** keeps
  those that changed both times; **No** and **None of these** leave them out for that thing.
- Nothing within a minute: **Listen again**, **Skip**, or **Not in Home Assistant** (`ha: none`).
- Only entities of a fitting kind are followed: for a door a contact, never a motion sensor or a meter. What is linked
  already is named, not offered. A device that goes away or comes back, and what changed while the connection was broken,
  count for nothing. Something heard often without being chosen is listed last ("often changes by itself").
- The choosing is `src/core/walk-match.ts`; the sheet is `src/app/walk-link.ts`. It listens over the same read-only stream as
  Live. An agent does the same work from names and areas with `home-studio commission`.

## Links that no longer match

House settings ▸ Home Assistant lists the house's links that Home Assistant no longer matches (#289), under "Links to Home Assistant", and the House tab has one line that leads there when there are any:
an entity that was renamed, removed, switched off, or unavailable for more than a day. A row says how that is known,
goes to the thing, and repairs the link in the house file in one undo step: link to the new name, choose another, or
unlink. A link to one of Home Studio's own sensors (see Model-derived sensors) is listed too, with choose another or
unlink. One folded line names the devices that are not on the plan and opens "Place devices".

- A rename is recognised by the entity's registry id, else by its integration's `unique_id`, never by its name. For that
  the server remembers who the saved house's linked entities were when last seen: `<config>/known-entities/<hash>.json`
  (0600, next to `ha.json`; no token, no states, never in the house's folder). A link that was already broken before
  the first look can only be reported as gone.
- Nothing is judged without a connection. An entity without a registry entry is missing while Home Assistant starts, so
  it counts as gone only when Home Assistant has run for 6 hours without it.
- `GET /api/ha/links?house=<name>` gives `{snapshot, known}`; the page judges (`src/ha/house-links.ts`), so an unsaved
  repair clears its row at once. It only reads Home Assistant. Without a server that has it, the section is absent.
