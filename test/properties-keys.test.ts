// Which documented keys of each kind of thing have no friendly row in Properties (#860): they are only under
// Advanced. The list is committed (test/fixtures/properties-without-row.json). A new key in the schema fails here
// until it gets a row (name it in ROWS) or is added to the list.
import { expect, test } from 'bun:test';
import schema from '../schema/house.schema.json';
import without from './fixtures/properties-without-row.json';

const S = schema as any;
const keys = (node: any): string[] => Object.keys((node.properties ? node : (node.oneOf ?? node.anyOf).find((x: any) => x.properties)).properties);
const items = (node: any) => node.items.properties ? node.items : (node.items.oneOf ?? node.items.anyOf).find((x: any) => x.properties);
const floor = S.properties.floors.items.properties, site = S.properties.site.properties;
const wall = items(floor.walls), opening = items(wall.properties.openings);
const nested = (under: string, of: string[]) => of.map((k) => `${under}.${k}`);

/** The documented keys: the schema's, and for a kitchen run those docs/format.md gives beside it. */
const DOCUMENTED: Record<string, string[]> = {
  wall: [...keys(wall), ...nested('finish', keys(S.$defs.finish_band))],
  opening: [...keys(opening), ...nested('door', keys(opening.properties.door)), ...nested('covering', keys(opening.properties.covering))],
  room: keys(items(floor.rooms)),
  furniture: keys(items(floor.furniture)),
  kitchen: ['units', ...nested('units', ['w', 'kind', 'drawers']), 'handle', 'worktop', 'plinth', 'counter', 'sink', 'hob', 'upper', 'upper_material', 'material'],
  device: keys(items(floor.devices)),
  lamp: keys(items(floor.lamps)),
  motion: keys(items(floor.motion)),
  leak: keys(items(floor.leaks)),
  power: keys(items(floor.power)),
  point: keys(items(wall.properties.electrical)),
  stair: keys(items(floor.stairs)),
  void: keys(items(floor.voids)),
  balcony: keys(items(floor.balconies)),
  block: [...keys(items(floor.blocks)), ...nested('cuts', keys(items(items(floor.blocks).properties.cuts)))],
  ramp: keys(items(site.ramps)),
  roof: keys(S.$defs.roof),
  feature: keys(S.$defs.site_feature),
};

const words = (s: string) => s.split(' ');
const RECORD = 'confirmed guessed provenance';                                  // "Where the measurements come from"
const PLACED = 'at rot z size name type material entity component';

/** The keys each kind has a friendly row, picker or button for. Keep in step with the panel's sections. */
const ROWS: Record<string, string> = {
  wall: `from to outer thickness material facade top height corner_boards plinth openings bulge finish finish.material finish.z finish.offset finish.width ${RECORD}`,
  opening: `type offset width sill head style covering covering.type covering.side covering.material covering.entity window_well door door.material door.height door.name door.hinge door.opens door.entity door.lock info installs ${RECORD}`,
  room: `key name area floor temperature humidity co2 pm25 voc info buildup ceiling counts_as ${RECORD}`,
  furniture: `${PLACED} model installs flue base front levels front_style drawers hinge downdraft microwave frame fabric soft metal legs bedding dark plant soft_metal upper_material ${RECORD}`,       // model, type: Replace, with pictures; the rest: TYPE_OPTIONS
  kitchen: 'units units.w units.kind units.drawers handle sink hob upper upper_material material worktop plinth counter',
  device: `${PLACED} model kind installs facing fov range detect frame fabric soft metal legs bedding dark plant soft_metal ${RECORD}`,     // model, type: "Change look…"
  lamp: `kind at z out entity component installs lumens lm_m kelvin beam profile dir segments ${RECORD}`,
  motion: 'room z entity kind fov range facing targets zones installs',
  leak: 'entity installs',
  power: 'kind sensor',
  point: 'type offset height side gang dimmer usb outdoor name',
  stair: 'component up rise z shape turn width flights railing winders degrees pole well_shape material railing_material under_material',
  void: 'name kind rect guard',
  balcony: 'rect railing thickness material',
  block: 'height material name cuts cuts.side cuts.at cuts.size cuts.depth cuts.hole',
  ramp: 'name points levels width material walls installs',
  roof: 'type rect pitch lower_pitch break hip_drop ridge_offset other_pitch overhang parapet eave ridge follow wall low chimney dormers windows solar posts continues material gables fascia barge gutters',
  feature: 'type name width thickness height depth z material points gates steps rim sides retain style kerbs component building pattern centre railing spacing profile widths under plant cultivar planted plants soil moisture confirmed guessed provenance',
};

test('every documented key without a friendly row is on the committed list', () => {
  const missing = Object.fromEntries(Object.entries(DOCUMENTED).map(([kind, documented]) => {
    const has = new Set(words(ROWS[kind]!));
    expect([...has].filter((k) => k && !documented.includes(k)), `${kind}: rows for keys that are not documented`).toEqual([]);
    return [kind, documented.filter((k) => !has.has(k)).sort()];
  }));
  expect(missing).toEqual(without as Record<string, string[]>);
});

test('tile bands, a kitchen\'s units and a device\'s look have rows', () => {
  const list = without as Record<string, string[]>;
  for (const [kind, key] of [['wall', 'finish'], ['wall', 'finish.z'], ['kitchen', 'units'], ['kitchen', 'units.w'], ['device', 'model'], ['device', 'type']] as const) {
    expect(DOCUMENTED[kind]).toContain(key);
    expect(list[kind]).not.toContain(key);
  }
});
