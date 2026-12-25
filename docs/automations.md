# Automations drafted by place (K9, #286)

`home-studio automation <house> <command> [name]` drafts Home Assistant automations by choosing things in the model, not
entity ids: "when there is motion in the Hall between sunset and 23:00 and the Hall is dark, turn on the lamps in the Hall
for 5 minutes". The draft names model ids; `resolve` turns it into an ordinary HA automation with the entity ids the
model binds. Nothing here contacts Home Assistant. Code: `src/core/automation-draft.ts` (read, canonicalize, resolve,
explain), `src/core/automation-sim.ts` (simulate), `src/cli/automation.ts` (store, CLI, install step).

## Where drafts live

Private files of the project (`ProjectPaths.automations`): `private/automations/<name>.yaml` in a project folder,
`<house>.automations/<name>.yaml` beside a loose house. They are never exported, packed or served; `project migrate` moves
them. `install` writes `<name>.ha.yaml` there (or `--out`).

## The draft

```yaml
format: home-studio-automation
version: 1
name: hall-motion-lights
title: Hall lights on motion
trigger:                       # any of them starts it
  - motion: ground/hall        # a room or floor: its motion sensors; or one sensor
conditions:                    # all must hold
  - between: [sunset, "23:00"] # sunset, sunrise or HH:MM (see "Periods with sunset or sunrise")
  - dark: ground/hall          # the room's light sensors (sensor.*illuminance|lux|light_level), or sensor: <thing>
    below: 30
  - someone_home: true         # zone.home above 0 (nobody_home: below 1)
actions:
  - turn_on: ground/hall       # a thing, a room or floor (= its lamps; only: any adds switches), or a list
    for: 5m                    # then turn them off again; the rule runs in restart mode
names: {ground/hall: Hall}     # what each reference was called, so a removed one is still named
```

Triggers: `motion`, `occupied` (`for`), `vacant` (`for`), `opened`, `closed` (`for`; door and window contacts, covers,
locks), `pressed` (a button: `event.*` fires on any new state, a binary sensor on `on`), `sun` (`offset`), `time`.
Actions: `turn_on` (`brightness` 1–100 for lights), `turn_off`, `toggle` on light, switch, fan, input_boolean and
media_player entities. `new` and the MCP `draft` accept names and room keys ("Hall", "Front door") and store ids.

## Checks

| Code | Severity | Meaning |
| --- | --- | --- |
| `removed` | error | the draft names a thing or room the model no longer has (named by its stored name) |
| `unbound` | warning / error | a thing has no entity: left out; an error when nothing bound remains |
| `unsupported` | error | an action or trigger Studio does not offer, or an entity that cannot be switched |
| `empty`, `no-sensor` | error | a place without lamps, motion sensors or light sensors |
| `never` | warning | the conditions can never all hold, or never when this trigger happens (`core/automation-never.ts`) |
| `invalid`, `not-found`, `ambiguous` | error | malformed draft; a name that matches nothing or several things (at `new`) |

`resolve` and `explain` exit 2 when there is an error. `resolve` prints a **review hash** of the generated rule.

## Simulate

### Periods with sunset or sunrise

The Home Assistant rule is the same every day, so a period has one reading all year: it runs past midnight (an `or`
in the rule) or it lies within one day (an `and`).

- When the house has `site.latitude/longitude` and the two ends keep the same order all year, that order is the
  reading: "sunset to 23:00" is within the day; where the sun always sets after 17:00, "sunset to 17:00" runs into the
  next day. The time zone is this computer's when it fits the longitude, else the longitude's (no daylight saving).
- When they change order during the year, or the house has no position: a morning time after sunset (to 12:00) and an
  evening time before sunrise (from 12:00) mean the next day, as do "sunrise to 03:00 or earlier" and "23:00 or later
  to sunset". Anything else is within one day. So "sunset to 17:00" in Stockholm is a winter afternoon and is empty in
  summer. The editor and the CLI warn about it (`sun-season`).
- On a day the sun does not set or rise (far north or south) Home Assistant never fires that sun trigger and a
  condition naming it is false; the try-out does the same, and there is a warning (`sun-missing`).

`simulate <name> --events f.json` runs the generated rule itself (state, sun and time triggers, `for`; state,
numeric_state, sun, time, and/or conditions; service calls and delays; restart and single modes) over state changes,
and lists what happens when: blocked by which condition, calls, waits, restarts. No live effects.

```json
{"sun": {"sunrise": "08:40", "sunset": "14:50"}, "states": {"sensor.hall_illuminance": 5, "zone.home": 1},
 "events": [{"at": "2026-12-24T17:00", "thing": "ground:motion:0", "state": "on"},
            {"at": "2026-12-24T17:03", "entity_id": "binary_sensor.hall_motion", "state": "off"}]}
```

Or a recorded `{"history": {entity: [{"state", "at"}]}}` as `GET /api/ha/history` answers. Times are local, without a
zone; without `sun` it takes the house's sunrise and sunset for each date, or without a position assumes 06:00 and
18:00, and says which. Calls change the simulated states but do not re-trigger.

## Scenarios (Q5, #327)

`home-studio scenario <house> [name|file.yaml] [--automations automations.yaml] [--date D] [--json]` runs every draft,
and the exported Home Assistant automations given, together against a scenario: a timeline of synthetic state
changes and the events expected to follow. Without a name it runs the six built-ins and the project's
`scenarios/*.yaml`; `scenario [<house>] --list` lists them. Exit 1 when an expectation fails.

```yaml
title: A guest at the door
start: "18:00"          # HH:MM (a time before the start is the next day) or YYYY-MM-DDTHH:MM; date: from --date
until: "18:30"
states: {zone.home: 1, binary_sensor.hall_motion: off, light.hall_ceiling: off}
timeline:
  - {at: "18:05", set: {binary_sensor.hall_motion: on}, note: a guest walks in}
expect:
  - {by: "18:06", service: light.turn_on, target: light.hall_ceiling}   # also light.* or *
  - {by: "18:30", state: {light.hall_ceiling: off}}
  - {after: "18:00", by: "18:10", notify: guest, not: true}            # notify.* or persistent_notification
```

The same file draws the dashboard card with its `states` (`preview --states`, [agent guide](agent-guide.md)); there a
state may be `{state: on, attributes: {brightness: 90}}`, of which the simulator uses the state.

Built-ins come from the house's bindings: `arrival` (an hour after the site's sunset: home, the entrance door, motion;
the entrance light comes on), `bedtime` (lights outside bedrooms off by 23:30), `door-left-open` and `device-loss`
(a notification within 15 minutes), `leak` (a notification, and a bound valve closes), `outage` (light, switch,
media_player, cover, ... entities unavailable for half an hour; motion works the light again after). One the house
cannot support is skipped with the reason. Sunrise and sunset come from `site.latitude/longitude` for the date
("none" on a day without one) unless the scenario gives `sun`; without a position 06:00 and 18:00 are assumed.

The evaluator is the simulate subset plus numeric_state triggers, `not` and weekday conditions, inline condition and
`stop` actions, parallel mode and any service call (on/off/toggle, open/close, lock/unlock change the simulated state;
a call to an unavailable entity is reported lost). Calls may trigger other rules. A rule using anything else
(templates in triggers or conditions, choose, queued mode, area targets, ...) is listed unsupported and does not run.
Over MCP, `automation {action: "scenario", name?, date?}` runs the built-ins and the project's scenarios, read-only.

It is isolated: `src/core/scenario.ts` and `src/cli/scenario.ts` import nothing from `src/ha` and no network API
(test/scenario.test.ts checks the imports and runs every built-in with `fetch` and `WebSocket` made to throw).

## Install is a separate, reviewed step

`install <name> --reviewed <hash>` writes the rule only when it has no errors and still has the hash the owner reviewed
(a changed model or draft changes it), then prints how to add it in Home Assistant (paste in *Edit in YAML*, or
`automations.yaml` and reload). It does not call Home Assistant; `installResolved(resolved, hash, adapter)` takes any
`InstallAdapter` (the tests use a fake). MCP has no install.

## In the editor (#429, #286)

Render ▸ Automation draft (`src/app/render-automation.ts`). Ways in: *Automation with this…* in the menu of a selected
lamp, sensor, device, door or room (right click, "more", Ctrl/⌘+K), *Automation drafts* in Ctrl/⌘+K, or the section
itself. It never installs or contacts Home Assistant.

- **Rows**: things are typed by name or pointed at in the house (a lamp or door stands for its room where a room is
  wanted; sensors and floors cannot be clicked). Only what is linked to an entity can be chosen; the rest is listed with the reason.
- **Sentence** (`sentence`): what the draft does, always in sight. Problems stand in the row their `at` names.
- **Try it**: `scenario` makes the events, core's `simulate` runs the generated rule, the simulated house shows each
  step under a "Simulation" sign, and `compare` puts the rule's own actions beside what happened.
- **Saved drafts**: open, copy, rename, delete. The files are the CLI's (`src/io/automation-store.ts`), through
  `/api/automations` (`src/app/automations-api.ts`, desktop editor only) or the folder the house was opened from
  (`src/app/automation-store.ts`). A write names the text it replaces, so a draft changed elsewhere is never lost.
  Renaming changes the title; the file's name, which is the rule's id in Home Assistant, stays. Where there is no
  folder (the online editor, Home Assistant) the section says so; making, trying and downloading still work.
- **Show as YAML** and **How to install it**: the text to copy, and the two commands of the reviewed step above.

Pure parts are in `src/app/automation-try.ts` (tests: `test/automation-try.test.ts`, `test/app-automations.test.ts`,
`test:automation-try`).
