// #918, #921: the roofs of a build that keeps parts are those of a full build, also where rooms and other floors decide.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { loadEdited, MODEL } from './model-helpers.ts';
import { build } from '../src/build.ts';
import { BuildKeep } from '../src/geom/keep.ts';
const text = readFileSync(MODEL + '/roofs.yaml', 'utf8');
const opt = (keep?: BuildKeep) => ({ readFile: async () => { throw new Error('no'); }, now: new Date(0), ...(keep ? { keep } : {}) }) as any;
const flat = (r: any) => { const out: any[] = []; const walk = (n: any) => { out.push(n); (n.children ?? []).forEach(walk); }; r.nodes.forEach(walk); return out; };
const sum = (r: any) => Object.fromEntries(flat(r).filter((n) => n.mesh).map((n) => { let k = 0, z = Infinity; for (const g of n.mesh.groups.values()) { k += g.pos.length / 9; for (let i = 2; i < g.pos.length; i += 3) z = Math.min(z, g.pos[i] + (n.loc?.[2] ?? 0)); } return [n.name, `${k}@${z.toFixed(2)}`]; }));
const main = (r: any) => { r.site.roofs = r.site.roofs.filter((x: any) => x.name === 'Main'); };
const lower = { name: 'Ext', floor: 'ground', type: 'shed', rect: [-1, -3, 4, 0], low: 's', pitch: 8, eave: 2.0, overhang: 0.2, against: ['n'] };
const ext = (r: any) => { main(r); r.site.roofs.push(lower); };
/** a room of the attic out where the eave's downpipe stands */
const room = (r: any) => { main(r); r.floors.find((f: any) => f.id === 'attic').rooms.push({ key: 'out', name: 'Out', rects: [[-3, -3, 3, 1]] }); };

test('with parts kept, a downpipe is left out inside a room and ends on a lower roof, as without', async () => {
  const keep = new BuildKeep(), of = async (edit: (r: any) => void, kept?: BuildKeep) => sum(await build(loadEdited(text, edit), opt(kept)));
  const plain = await of(main);
  for (const edit of [main, room, main, ext, main]) expect(await of(edit, keep)).toEqual(await of(edit));
  expect((await of(room)).Roof).not.toEqual(plain.Roof);
});

test('a roof set on the floor below an attic leaves the attic its walls', async () => {
  const under = (rect: number[]) => (r: any) => {
    main(r);
    const m = r.site.roofs[0], attic = r.floors.find((f: any) => f.id === 'attic');
    delete m.chimney; delete m.dormers;
    Object.assign(m, { floor: 'ground', eave: attic.z + 0.6, rect });
  };
  const walls = async (edit: (r: any) => void) => Object.entries(sum(await build(loadEdited(text, edit), opt()))).filter(([k]) => /^Walls? /.test(k));
  const away = await walls(under([40, 40, 54, 52]));                     // nothing of the house is under it
  expect(away.length).toBeGreaterThan(3);
  for (const rect of [[-2, -2, 12, 10], [0, 0, 10, 8], [-0.1, -0.1, 10.1, 8.1]]) expect(await walls(under(rect))).toEqual(away);
});
