// What a house file says that nothing reads: furniture types the builder cannot draw and misspelled keys on
// floors, walls, openings, doors and rooms. The schema leaves those mappings open (the file still loads), so
// `check` warns and `check --strict` fails. Known types are the builder's; known keys are the schema's
// `properties`, so a key the program or the viewer reads there must be listed in the schema.
// Not covered: the keys of furniture, devices, outdoor things and lamps (types have options of their own and
// the viewer's keys pass through), stairs, the site and the other sections.

import { unknownType } from '../geom/furniture.ts';
import { TYPES } from '../geom/furniture-shapes.ts';
import { HOUSE_SCHEMA, pathString } from './validate.ts';
import { isPlantType, PLANT_TYPES, plantedProblem } from './plant-identity.ts';
import { radarProblems } from './radar.ts';
import { peopleProblem } from './whereabouts.ts';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const FLOOR = HOUSE_SCHEMA.properties.floors.items.properties;
const WALL = FLOOR.walls.items.oneOf.find((s: any) => s.properties).properties;   // the other form is [x0, y0, x1, y1]
const OPENING = WALL.openings.items.properties;
const DOOR = OPENING.door.properties;
const ROOM = FLOOR.rooms.items.properties;
const MODEL = (HOUSE_SCHEMA.properties.models.additionalProperties as any).properties;
const MODEL_MATERIAL = MODEL.materials.additionalProperties.properties;
const MODEL_PART = MODEL.parts.items.properties;

/** Edits between two words; letters swapped with their neighbour count as one. */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

export function didYouMean(word: string, known: string[]): string {
  let best = '', score = Math.min(3, word.length);      // at most two edits, and something of the word must remain
  // a word that begins with a known one (rotation: rot) or the other way round is the near-miss too
  const prefix = known.find((k) => k.length >= 3 && word.length >= 3 && k !== word && (word.startsWith(k) || k.startsWith(word)));
  if (prefix) return `; did you mean '${prefix}'?`;
  for (const k of known) {
    const n = distance(word, k);
    if (n < score) { best = k; score = n; }
  }
  return best ? `; did you mean '${best}'?` : '';
}

/** One line per unknown furniture type or key, "floors[0].heigt: 'heigt' is not a known key here; ...". */
export function unrecognized(raw: any): string[] {
  const out: string[] = [];
  const keys = (v: unknown, known: Obj, at: (string | number)[]) => {
    if (!isObj(v)) return;
    for (const k of Object.keys(v)) {
      if (Object.hasOwn(known, k) || k.startsWith('_')) continue;
      out.push(`${pathString([...at, k])}: '${k}' is not a known key here${didYouMean(k, Object.keys(known))}`);
    }
  };
  const things = (v: unknown, at: (string | number)[]) => list(v).forEach((item, i) => {
    const t = isObj(item) ? unknownType(item) : null;
    if (isObj(item) && item.detect !== undefined && item.kind !== 'camera') out.push(`${pathString([...at, i, 'detect'])}: 'detect' is only read on a camera (kind: camera)`);
    if (t !== null) out.push(`${pathString([...at, i])}: unknown furniture type '${t}'${didYouMean(t, Object.keys(TYPES))}`);
  });
  list(raw?.floors).forEach((floor, f) => {
    if (!isObj(floor)) return;
    keys(floor, FLOOR, ['floors', f]);
    list(floor.walls).forEach((wall, w) => {
      keys(wall, WALL, ['floors', f, 'walls', w]);
      if (!isObj(wall)) return;
      list(wall.openings).forEach((opening, o) => {
        const at = ['floors', f, 'walls', w, 'openings', o];
        keys(opening, OPENING, at);
        if (isObj(opening)) keys(opening.door, DOOR, [...at, 'door']);
      });
    });
    list(floor.rooms).forEach((room, r) => keys(room, ROOM, ['floors', f, 'rooms', r]));
    list(floor.motion).forEach((m, i) => out.push(...radarProblems(m).map((why) => `${pathString(['floors', f, 'motion', i])}: ${why}`)));   // (#967)
    things(floor.furniture, ['floors', f, 'furniture']);
    things(floor.devices, ['floors', f, 'devices']);
  });
  things(raw?.site?.outdoor, ['site', 'outdoor']);
  // #1014: a planting date nobody can read was always passed over, so it is said here and is no error
  list(raw?.site?.outdoor).forEach((item, i) => {
    if (!isObj(item) || typeof item.type !== 'string') return;
    const grows = isPlantType(item.type), at = ['site', 'outdoor', i];
    for (const k of ['plant', 'cultivar']) if (!grows && item[k] !== undefined && !(k === 'plant' && item.model !== undefined)) out.push(`${pathString([...at, k])}: '${k}' is only read on ${PLANT_TYPES.join(', ')}`);
    const why = grows && item.planted !== undefined && item.planted !== null ? plantedProblem(item.planted) : null;
    if (why) out.push(`${pathString([...at, 'planted'])}: ${why}`);
  });
  const who = raw?.people === undefined || raw.people === null ? null : peopleProblem(raw.people);
  if (who) out.push(who);
  for (const [id, model] of Object.entries(isObj(raw?.models) ? raw.models : {})) {
    keys(model, MODEL, ['models', id]);
    if (!isObj(model)) continue;
    for (const [k, m] of Object.entries(isObj(model.materials) ? model.materials : {})) keys(m, MODEL_MATERIAL, ['models', id, 'materials', k]);
    list(model.parts).forEach((p, i) => keys(p, MODEL_PART, ['models', id, 'parts', i]));
  }
  return out;
}
