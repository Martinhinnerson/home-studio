// `site <house> within` (#917): the apartment house a home is in (site.within). Its outline from the map, from a list of
// corners or as a rectangle; how high it is from OpenStreetMap's tags or as marked guesses. One site.set, a dry run
// unless --write. The map is asked only as `geo fit` asks it: when site.context does not hold the building.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { stageCommands, type EditCommand } from '../app/commands.ts';
import { HouseDocument } from '../core/document.ts';
import { geoProblem, overpassToGeoJSON } from '../core/geo.ts';
import { buildingAt, buildingsOf, frameAt, geoOf, onlyBuildings, overpassWayQuery, placeQuery, ringIn } from '../core/map-buildings.ts';
import { normalize } from '../core/normalize.ts';
import type { P2 } from '../core/spec.ts';
import { closedBy, guessWithin, layHome, rectangleRound, withinStoreys } from '../core/within.ts';
import { houseShape } from '../geom/house-outline.ts';
import { facingInside, homeWindows } from '../geom/within.ts';
import { commitHouse, CommitConflict } from './commit.ts';

const HELP = `home-studio site <house.yaml> within --building <osm way id | lat,lon> [--direction N] [--endpoint URL] [settings] [--write]
home-studio site <house.yaml> within --size WIDTHxDEPTH | --outline '[[x,y],...]' [settings] [--write]
home-studio site <house.yaml> within [settings] [--write]      change the building that is there
home-studio site <house.yaml> within --remove [--write]
home-studio site <house.yaml> within                           what is there now
The apartment house a home is in (site.within): a plain white building round the home, on the right floor. It is
  context: seen in 3D, in the plan and by the sun, and in no area, quantity or model file.
settings: --floors N (storeys above the ground)  --on-floor N (the storey of the home's lowest floor; 0: the ground floor)
  --floor-height M  --ground-height M (the ground floor's)  --plinth M  --roof flat|gable|hip  --roof-height M
  --color '#rrggbb'  --windows yes|no (yes: the usual ones)  --window-spacing M (from middle to middle)  --window-width M
  --window-height M  --window-sill M (over each floor)  --name TEXT
--building takes the outline from the site.context file when it has the building, else from OpenStreetMap through the
  Overpass API: THAT SENDS the way number, or the point given, to the service. The home is laid against the building's
  walls; the ways to lay it are listed best first (flush: the share of its outline against the building's, 0 to 1), and --direction N
  takes another. The house's place on the map (site.geo) is set by it. Floors, height and roof are read from the map
  where it has them; the rest are guesses, listed under guessed.
--size makes a rectangle with the home in its middle, --outline takes the corners in the house's own metres.
The home never moves: the ground is put under it (site.grade is taken away, as the building decides it).
A dry run unless --write.`;

const OVERPASS = 'https://overpass-api.de/api/interpreter';
const WINDOW = ['spacing', 'width', 'height', 'sill'] as const;
const r2 = (v: number) => Math.round(v * 100) / 100;

export async function runWithin(argv: string[], deps: { fetch?: typeof fetch } = {}): Promise<number> {
  try {
    const text = { type: 'string' } as const, { values: v, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      building: text, direction: text, endpoint: text, size: text, outline: text, floors: text, 'on-floor': text, 'floor-height': text, 'ground-height': text, plinth: text,
      roof: text, 'roof-height': text, color: text, windows: text, 'window-spacing': text, 'window-width': text, 'window-height': text, 'window-sill': text, name: text, remove: { type: 'boolean' }, write: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    } });
    if (v.help || positionals.length !== 1) { (v.help ? console.log : console.error)(HELP); return v.help ? 0 : 1; }
    const num = (k: 'direction' | 'floors' | 'on-floor' | 'floor-height' | 'ground-height' | 'plinth' | 'roof-height' | `window-${typeof WINDOW[number]}`): number | undefined => {
      const s = v[k];
      if (s === undefined) return undefined;
      const n = Number(s.replace(',', '.'));
      if (!s.trim() || !Number.isFinite(n)) throw new Error(`--${k} must be a number`);
      return n;
    };
    if ([v.building, v.size, v.outline].filter((x) => x !== undefined).length > 1) throw new Error('give one of --building, --size and --outline');
    const housePath = positionals[0]!, source = await readFile(housePath), before = source.toString('utf8');
    const raw = HouseDocument.parse(before).raw(), house = normalize(raw), had = house.site.within, home = houseShape(house, raw).main;
    const fields: Record<string, unknown> = {}, report: Record<string, unknown> = {};
    let geo: ReturnType<typeof geoOf> | undefined;
    const onFloor = num('on-floor');

    if (v.building !== undefined) {
      if (!home) throw new Error('the home has no outer walls to lay in the building');
      const asked = v.building.trim(), id = /^\d+$/.test(asked) ? Number(asked) : undefined, at = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(asked);
      if (id === undefined && (!at || geoProblem(Number(at[1]), Number(at[2])))) throw new Error('--building <osm way id> or --building <lat>,<lon>');
      const find = (gj: unknown) => {
        const list = buildingsOf(gj), i = id !== undefined ? list.findIndex((b) => b.id === id) : buildingAt(list.map((b) => ringIn(frameAt(Number(at![1]), Number(at![2])), b)), [0, 0], 10);
        return i < 0 ? null : { b: list[i]!, tags: list[i]!.tags };
      };
      let found: ReturnType<typeof find> = null, from = 'site.context';
      if (house.site.context) try { found = find(JSON.parse(await readFile(join(dirname(resolve(housePath)), house.site.context), 'utf8'))); } catch { /* asked for below */ }
      if (!found) {
        const query = id !== undefined ? overpassWayQuery(id) : placeQuery(Number(at![1]), Number(at![2]), 60);
        const res = await (deps.fetch ?? fetch)(v.endpoint ?? OVERPASS, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'home-studio' }, body: 'data=' + encodeURIComponent(query) });
        if (!res.ok) throw new Error(`Overpass answered ${res.status} ${res.statusText}`);
        found = find(overpassToGeoJSON(onlyBuildings(await res.json())));
        from = 'overpass';
      }
      if (!found) throw new Error(id !== undefined ? `no building with way number ${id}` : 'no building outline at that point, or within 10 m of it');
      const f = frameAt(found.b.ring[0]![0], found.b.ring[0]![1]), anchor: P2 = house.site.geo?.anchor ?? [0, 0];
      const ways = layHome(home, ringIn(f, found.b), { anchor, prefer: house.site.geo?.north, windows: homeWindows(house) });
      if (!ways?.length) throw new Error('the home could not be laid in that outline');
      const pick = num('direction') ?? 1, way = ways[pick - 1];
      if (!way) throw new Error(`--direction: 1 to ${ways.length}`);
      geo = { ...geoOf(f, way, anchor), north_deg: way.north };
      fields.outline = way.outline;
      const said = guessWithin(found.tags, onFloor ?? had?.on_floor ?? 0);
      Object.assign(fields, { floors: said.floors, floor_height: said.floor_height, roof: said.roof, guessed: said.guessed });
      Object.assign(report, { from, ...(found.b.id ? { building: found.b.id } : {}), direction: pick, directions: ways.map((w, i) => ({ direction: i + 1, bearing: Math.round(w.north * 10) / 10, flush: r2(w.flush) })) });
    } else if (v.outline !== undefined) {
      try { fields.outline = JSON.parse(v.outline); } catch { throw new Error("--outline: corners as JSON, '[[x,y],[x,y],...]'"); }
    } else if (v.size !== undefined) {
      const m = /^\s*([\d.,]+)\s*[x×]\s*([\d.,]+)\s*$/i.exec(v.size), [w, d] = m ? [m[1]!, m[2]!].map((s) => Number(s.replace(',', '.'))) as [number, number] : [NaN, NaN];
      if (!(w > 0 && d > 0)) throw new Error('--size WIDTHxDEPTH in metres, such as 36x14');
      fields.outline = rectangleRound(home ?? [], w, d);
    }
    if (!had && fields.outline && !('floors' in fields)) { const said = guessWithin(null, onFloor ?? 0); Object.assign(fields, { floors: said.floors, floor_height: said.floor_height, guessed: said.guessed }); }

    // what was said by hand is no guess
    const roof = { ...(fields.roof as object | undefined), ...(v.roof !== undefined && { type: v.roof }), ...(num('roof-height') !== undefined && { height: num('roof-height') }) };
    const sizes = Object.fromEntries(WINDOW.map((k) => [k, num(`window-${k}`)] as const).filter(([, x]) => x !== undefined)), sized = Object.keys(sizes).length > 0;
    if (v.windows !== undefined && v.windows !== 'yes' && v.windows !== 'no') throw new Error('--windows is yes or no');
    if (v.windows === 'no' && sized) throw new Error('--windows no goes without --window-spacing, --window-width, --window-height and --window-sill');
    // sizes change the windows there are, side by side; after --windows yes, the usual ones
    const windows = v.windows === 'no' ? false : !sized ? null : v.windows === 'yes' ? { spacing: null, width: null, height: null, sill: null, sides: null, ...sizes } : sizes;
    const given: Record<string, unknown> = { floors: num('floors'), on_floor: onFloor, floor_height: num('floor-height'), ground_height: num('ground-height'), plinth: num('plinth'), color: v.color, name: v.name,
      ...(v.roof !== undefined || v['roof-height'] !== undefined ? { roof: { ...(had && !fields.roof ? had.roof : {}), ...roof } } : {}),
      ...(v.windows !== undefined || sized ? { windows } : {}) };
    for (const [k, x] of Object.entries(given)) if (x !== undefined) { fields[k] = x; if (Array.isArray(fields.guessed)) fields.guessed = fields.guessed.filter((g) => g !== k); }
    if (Array.isArray(fields.guessed) && !fields.guessed.length) delete fields.guessed;
    if (v.remove) { if (Object.keys(fields).length) throw new Error('--remove goes alone'); if (!had) throw new Error('the house has no site.within'); }
    if (!had && fields.outline && fields.on_floor === undefined) { fields.on_floor = 0; report.note = 'on the ground floor: --on-floor N says another'; }
    const changes = v.remove || Object.keys(fields).length > 0;
    if (!had && !v.remove && !fields.outline) throw new Error(changes ? 'the house is in no building yet: give --building, --size or --outline' : 'the house is in no building: site <house> within --help');

    let after = before;
    if (changes) {
      const op = { op: 'site.set', within: v.remove ? null : fields, ...(geo ? { geo } : {}) } as unknown as EditCommand;
      const staged = stageCommands(before, [op]);
      after = String(staged.document);
      report.operation = op;
      if (staged.warnings?.length) report.warnings = staged.warnings;
    }
    const now = normalize(HouseDocument.parse(after).raw()), w = now.site.within;
    const written = !!v.write && after !== before;
    if (written) await commitHouse(housePath, source, after);
    const inside = facingInside(now, { raw: HouseDocument.parse(after).raw() });
    const out = { version: 1, command: 'site within', dryRun: !written, ...report, within: w ?? null, grade: r2(now.site.grade),
      ...(w ? { storeys: withinStoreys(w, now.floors).length, closed: closedBy(w, now.floors) } : {}), ...(geo ? { geo } : {}),
      ...(inside.length ? { windowsFacingTheBuilding: inside.map((o) => o.src) } : {}) };
    console.log(JSON.stringify(out, null, 2));
    return 0;
  } catch (e) {
    console.error((e as Error).message);
    return e instanceof CommitConflict ? 3 : 2;
  }
}
