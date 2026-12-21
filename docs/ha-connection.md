# Connecting the editor to Home Assistant

This page describes the current connection. See the [runtime plan](plan.md#shared-rendering-and-live-home-assistant-access) for proposed live subscriptions and device controls.

The development editor (`bun run dev`) can read a Home Assistant instance, so that the house's entity fields
(a lamp's light, a door's contact, a room's area and sensors, a device's entity) are chosen from a list of the
real entities with fuzzy search, instead of typed by hand. **It only reads: it never calls a service and never
changes anything in Home Assistant.** Without a connection every field stays a plain text field that checks the
entity id's format.

## Setup

1. In Home Assistant, open your profile, *Security*, and create a **long-lived access token**.
2. Either
   - start the dev server with `HA_URL=http://homeassistant.local:8123 HA_TOKEN=<token> bun run dev`, or
   - open the editor's Home Assistant settings, enter the URL and the token, press *Test connection*, then *Save*.
3. Select a lamp (or any thing with an entity) and click its entity field: the list opens.

The environment wins over saved settings. `/dev/ha?example=<house>` on the dev server is a test page with every
Home Assistant field of a house and the picker on each; nothing on it is saved.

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

## The dev server's API

Development only (a production server answers 404), to same-origin requests from localhost only, like the
task list's API.

| Route | |
|---|---|
| `GET /api/ha/status` | `{configured, source: env\|file, url, tokenSaved, connected, fetchedAt, count, haVersion, error}` |
| `GET /api/ha/entities` | `{entities: [{entity_id, name, domain, device_class, area_id, area, device, state, unit}], areas: [{area_id, name}], fetchedAt}`; `?refresh=1` re-reads |
| `POST /api/ha/refresh` | re-reads, answers as `/entities` |
| `POST /api/ha/test` `{url, token}` | tries the connection without saving; no token: the saved one |
| `POST /api/ha/settings` `{url, token}` | saves; no token keeps the saved one |

| `GET /api/ha/live?house=<id>&entities=a.b,c.d,weather.*` | a Server-Sent Events stream of live states, see below |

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

Entities in the area of the thing's room come first. An entity the house already uses elsewhere is marked
with where (`ground.lamps[0].entity`).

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
