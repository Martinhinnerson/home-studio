// stair.free (#793): a deck's or terrace's `steps` as a stair of its own, so the owner can move, resize and give it
// a railing like any other stair. The stair goes on the deck's floor (its `level`), else the ground floor, like the
// house's front steps: a straight stair whose foot (`z`) is the ground there, below the floor, `under: solid`, treads
// in the deck's material and the solid under them in its sides'. It stands where the steps stood (the same edge,
// width and offset along it, `up` towards the deck) and has the steps' risers: one per about 17 cm from the ground up
// to the deck's top, the deck itself being the top step, treads 30 cm. The deck's `steps` are taken off in the same
// step; a railing on its free sides gets a gap over that edge, so it keeps its look.
import type { HouseDocument } from '../document.ts';
import { HouseError } from '../normalize.ts';
import type { House, P2, SiteFeature, Side } from '../spec.ts';
import { OpError } from '../edit-ops.ts';
import { dirToOwn, toOwn } from '../frame.ts';
import { deckTop, stepEdge, stepSpan } from '../../geom/site-features.ts';
import { groundFloorOf } from '../../geom/settle.ts';
import { groundAt, solveTerrain } from '../../geom/terrain.ts';
import { addStair, type StairTarget } from './stair.ts';
import { featureIndex } from './garden.ts';

type Aliases = Map<string, { kind: string } & Record<string, any>>;

export const STAIR_FREE_COMMANDS = [
  { op: 'stair.free', fields: ['from', 'as'], summary: 'make a deck\'s or terrace\'s steps a stair of its own (#793), to move, resize and give a railing like any stair: a straight stair on the deck\'s floor (its level, else the ground floor) where the steps were (the same edge, width and offset), from the ground there (z below the floor) up to one riser under the deck\'s top, with the steps\' risers (about 17 cm) and 30 cm treads, under: solid, material the deck\'s, under_material its sides\'; the deck\'s steps are taken off (a railing on its free sides gets a gap over that edge, so it looks the same), in one step. from: the deck or terrace (uid, name, "site.features[i]" or an alias), or "all" (every deck and terrace with steps). Refused when the steps\' edge is not square to that floor. Alias: the stair', example: '{"op":"stair.free","from":"Deck"}' },
];

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const fail = (message: string, field = 'from'): never => { throw new OpError(message, field); };
const TREAD = 0.3;
const SIDE_OF: Record<string, Side> = { '1,0': 'e', '-1,0': 'w', '0,1': 'n', '0,-1': 's' };

function read(doc: HouseDocument): House {
  try { return doc.house(); } catch (e) { if (e instanceof HouseError) return fail(e.message); throw e; }
}

/** The stair a deck's steps make: the floor it goes on and its keys. Exported for the tests and the plan's preview. */
export function stairFromSteps(h: House, f: SiteFeature): { fi: number; stair: Record<string, unknown> } {
  if (f.type !== 'deck' && f.type !== 'terrace') fail(`${f.name} is a ${f.type}: stair.free takes a deck or a terrace`);
  if (!f.steps) fail(`${f.name} has no steps to make a stair (give it steps first, or add a stair with stair.add)`);
  const edge = stepEdge(f), span = stepSpan(f);
  if (!edge || !span) return fail(`${f.name}'s steps have no edge to go down from`);
  const fl = f.level ? h.floors.find((x) => x.id === f.level) : groundFloorOf(h.floors, null, h.site);
  if (!fl) return fail(`there is no floor for ${f.name}'s stair`);
  const fi = h.floors.indexOf(fl);
  // outwards from the edge (the outline runs counter-clockwise: outside is to the right), in the floor's own frame
  const [a, b] = edge, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const outSite: P2 = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
  const o = dirToOwn(fl.frame, outSite);
  const ax = Math.abs(o[0]) >= Math.abs(o[1]) ? [Math.sign(o[0]), 0] : [0, Math.sign(o[1])];
  if (Math.abs(o[0] * ax[0]! + o[1] * ax[1]!) < 0.999) fail(`${f.name}'s steps go down from an edge that is not square to floor ${fl.id}'s walls: a stair is a rectangle along them (straighten that edge first)`);
  const out = ax as P2, up = SIDE_OF[`${-out[0] + 0},${-out[1] + 0}`]!;
  const p0 = toOwn(fl.frame, span[0]), p1 = toOwn(fl.frame, span[1]);
  // where the steps meet the ground: the deck's top down to the ground under the lowest tread, risers of about 17 cm
  const grid = !f.level ? solveTerrain(h.site) : null;
  const top = deckTop(h, f);
  const mid: P2 = [(span[0][0] + span[1][0]) / 2, (span[0][1] + span[1][1]) / 2];
  const ground = (d: number) => (grid ? groundAt(grid, mid[0] + outSite[0] * d, mid[1] + outSite[1] * d) : h.site.grade);
  let foot = ground(TREAD / 2), n = 2;
  for (let k = 0; k < 2; k++) {
    n = Math.max(2, Math.round((top - foot) / 0.17));
    foot = ground((n - 1) * TREAD - TREAD / 2);
  }
  const H = top - foot;
  if (H < 0.12) fail(`${f.name}'s top is only ${Math.round(H * 100)} cm above the ground there: no steps to make a stair of`);
  n = Math.max(2, Math.round(H / 0.17));
  const run = (n - 1) * TREAD;
  const xs = [p0[0], p1[0], p0[0] + out[0] * run, p1[0] + out[0] * run], ys = [p0[1], p1[1], p0[1] + out[1] * run, p1[1] + out[1] * run];
  const rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(r3);
  return {
    fi,
    stair: { rect, up, z: r3(foot - fl.z), rise: r3((H * (n - 1)) / n), steps: n - 1, material: f.material, under: 'solid', under_material: f.sides ?? f.material },
  };
}

/** stair.free: the steps of a deck or terrace (or of every one, "all") as a stair of its own. */
export function stairFree(doc: HouseDocument, c: { from?: unknown }, aliases: Aliases): { change: Record<string, unknown>; target?: StairTarget } {
  const h = read(doc);
  if (c.from === 'all') {
    const froms = (h.site.features ?? []).filter((f) => (f.type === 'deck' || f.type === 'terrace') && f.steps).map((f) => f.uid);
    if (!froms.length) fail('no deck or terrace has steps to make a stair');
    const done = froms.map((from) => stairFree(doc, { from }, aliases));
    return { change: { op: 'stair.free', from: froms, stairs: done.map((d) => d.change.stair) }, target: done[0]!.target };
  }
  const i = featureIndex(doc, c.from, aliases as any, 'from');
  const f = h.site.features![i]!;
  const { fi, stair } = stairFromSteps(h, f);
  const raw = doc.raw().site.features[i];
  // a railing along the free sides left the steps' edge out: it still does, as a gap over that whole edge
  if (f.railing && !f.railing.sides) {
    const [a, b] = stepEdge(f)!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const gap = { side: f.steps!.side, width: r3(L + 0.1), offset: 0 };
    const r = raw.railing;
    if (r && typeof r === 'object') doc.set(['site', 'features', i, 'railing', 'gaps'], [...(Array.isArray(r.gaps) ? r.gaps : []), gap]);
    else doc.set(['site', 'features', i, 'railing'], { gaps: [gap] });
  }
  doc.remove(['site', 'features', i, 'steps']);
  const added = addStair(doc, fi, stair);
  read(doc);
  const { id, ...rest } = added.change;
  return { change: { op: 'stair.free', from: f.uid, stair: id, ...rest }, target: { kind: 'stair', ...added.t } };
}
