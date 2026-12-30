// `keep_materials: painted` (#995): a library model that keeps its own colours shows paint on the parts its item names,
// and only there. Which materials a key paints is `paint` in its model.json; library/paint-parts.json, the one list Paint
// and Properties read, is made from it.
import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import index from '../library/models/index.json';
import table from '../library/paint-parts.json';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { validate } from '../src/core/validate.ts';
import { place, prepare, roleOf, type ModelInfo } from '../src/geom/furniture-library.ts';
import { buildThing, type ThingContext } from '../src/geom/furniture.ts';
import { Materials } from '../src/geom/materials.ts';
import { Mesh } from '../src/geom/mesh.ts';
import type { House, Item } from '../src/core/spec.ts';

interface Entry { id: string; model: string; keep: boolean; roles: Record<string, string>; parts: Record<string, string[]> }
const KEYS = (id: string) => (table as Record<string, string>)[`lib:${id}`]!.split(' ').filter(Boolean).map((p) => p.replace(/[*=].*$/, ''));
/** What each key of the list paints: for a model that keeps its colours what model.json says, else every material of the role. */
const of = Object.fromEntries(index.models.map(({ id, roles }) => {
  const info = JSON.parse(readFileSync(join(import.meta.dir, `../library/models/${id}/model.json`), 'utf8')), keep = info.keep_materials === true;
  return [id, { keep, parts: Object.fromEntries(KEYS(id).map((k) => [k, keep ? info.paint[k] ?? [] : Object.keys(roles).filter((n) => (roles as unknown as Record<string, string>)[n]!.replace(/_dark$/, '') === k)])) as Record<string, string[]> }];
}));
const models: Entry[] = index.models.map((m) => ({ id: m.id, model: m.model, roles: m.roles as unknown as Record<string, string>, keep: of[m.id]?.keep === true, parts: of[m.id]?.parts ?? {} }));
const keeping = models.filter((m) => m.keep);
const readFile = async (p: string) => new Uint8Array(readFileSync(join(import.meta.dir, '../library', p.slice('library:'.length))));
const house = { defaults: { furniture: 'library' }, site: { grade: 0, roofs: [], outdoor: [] }, floors: [], materials: {} } as unknown as House;
const drawn = async (it: Partial<Item>) => {
  const ctx: ThingContext = { house, floor: null, z: 0, zBase: 0, ground: false, mats: new Materials(), readFile };
  return [...(await buildThing({ uid: 'u', src: 's', type: 'box', ...it } as Item, ctx)).nodes[0]!.mesh!.groups.values()];
};
/** How much of a thing is drawn with the material `name`. */
const area = (g: Awaited<ReturnType<typeof drawn>>, name: string) => g.filter((x) => x.material.name === name).reduce((n, x) => n + x.pos.length, 0);

test('the one list has every model, and for one that keeps its colours just the keys it is drawn by, in that order', () => {
  expect(Object.keys(table).filter((k) => k.startsWith('lib:')).sort()).toEqual(models.map((m) => m.model).sort());
  expect(existsSync(join(import.meta.dir, '../library/models/paint.json'))).toBe(false);
  expect(keeping.length).toBeGreaterThanOrEqual(60);
  for (const m of models) {
    const info = JSON.parse(readFileSync(join(import.meta.dir, `../library/models/${m.id}/model.json`), 'utf8'));
    expect([m.id, m.keep]).toEqual([m.id, info.keep_materials === true]);
    expect([m.id, m.keep ? Object.keys(info.paint) : info.paint]).toEqual([m.id, m.keep ? KEYS(m.id) : undefined]);
    if (info.main) expect([m.id, Object.keys(m.parts)[0]]).toEqual([m.id, info.main]);
    const names = Object.values(m.parts).flat();
    expect(new Set(names).size).toBe(names.length);                    // a material belongs to one key
    for (const n of names) expect([m.id, Object.keys(m.roles).includes(n)]).toEqual([m.id, true]);
  }
  // nothing but glow: no colour to change
  expect(models.filter((m) => !Object.keys(m.parts).length).map((m) => m.id)).toEqual(['lamp-ceiling-round', 'lamp-counter-strip', 'lamp-tube', 'lamp-wall-small']);
});

test('the main part of a model painted with the house\'s materials takes its key without a mark', async () => {
  for (const m of models.filter((x) => !x.keep)) {
    const now = await drawn({ model: m.model, [Object.keys(m.parts)[0]!]: '#12ab34' });
    expect([m.id, now.some((g) => g.material.color === '#12ab34')]).toEqual([m.id, true]);
  }
}, 20_000);

test('each part of each model takes its colour, and the others keep the model\'s own', async () => {
  for (const m of keeping) {
    const own = await drawn({ model: m.model });
    for (const [key, names] of Object.entries(m.parts)) {
      const now = await drawn({ model: m.model, keep_materials: 'painted', [key]: '#12ab34' });
      const was = names.reduce((n, x) => n + area(own, x), 0);
      expect([m.id, key, now.filter((g) => g.material.color === '#12ab34').reduce((n, g) => n + g.pos.length, 0)]).toEqual([m.id, key, was]);
      expect(was).toBeGreaterThan(0);
      for (const g of own) if (!names.includes(g.material.name)) expect([m.id, key, now.find((x) => x.material.name === g.material.name)]).toEqual([m.id, key, g]);
    }
  }
}, 20_000);

test('without the mark, and with only an old `material`, a model is drawn as before', async () => {
  const own = await drawn({ model: 'lib:armchair-oak' });
  expect(await drawn({ model: 'lib:armchair-oak', material: '#ff0000', fabric: '#ff0000' })).toEqual(own);
  expect(await drawn({ model: 'lib:armchair-oak', material: '#ff0000', type: 'armchair', keep_materials: 'painted' })).toEqual(own);
});

test('a named material is the house\'s own, with its pattern if it has one', async () => {
  const walnut = new Materials().get('walnut');
  const now = await drawn({ model: 'lib:armchair-oak', keep_materials: 'painted', frame: 'walnut' });
  expect(now.map((g) => g.material.name).sort()).toEqual([walnut.name, 'Upholstery'].sort());
});

test('a lamp keeps its glow when its foot is painted', async () => {
  const now = await drawn({ model: 'lib:lamp-reading', keep_materials: 'painted', metal: '#12ab34', lamp: 'light.reading' });
  expect(now.map((g) => g.material.color)).toContain('#12ab34');
  expect(now.map((g) => g.material.name)).toContain(new Materials().glow('light.reading').name);
});

test('a file without model.json is painted by role, its darker tone a shade darker', () => {
  const box = new Mesh(), mat = (name: string, color: string) => ({ key: name, name, color, rough: 1, metal: 0, alpha: 1, extras: {} });
  box.box(0, 0, 1, 1, 0, 1, mat('wood', '#aa8855')); box.box(0, 0, 1, 1, 1, 2, mat('woodDark', '#664422')); box.box(0, 0, 1, 1, 2, 3, mat('metal', '#888888'));
  const l = prepare({ nodes: [{ name: 'n', mesh: box, extras: {} }] } as never, null as ModelInfo | null), out = new Mesh();
  place(out, l, 'own.glb', [0, 0, 1, 1, 0, 3], { frame: '#ff0000' }, undefined, new Materials(), 'painted');
  expect([...out.groups.keys()].map((m) => m.color)).toEqual(['#ff0000', expect.not.stringMatching(/#ff0000|#664422/), '#888888']);
  expect(roleOf('woodDark', null)).toBe('frame_dark');
});

test('item.set and the schema take the mark and the part keys; anything else is refused', () => {
  const doc = HouseDocument.parse('house: Test\nfloors:\n  - id: ground\n    z: 0\n    walls: []\n    furniture:\n      - {id: a, type: armchair, model: "lib:armchair-oak", at: [1, 1]}\n');
  applyCommands(doc, [{ op: 'item.set', id: 'a', keep_materials: 'painted', fabric: '#8c3b2e', dark: 'black' }] as never);
  expect(doc.toString()).toContain('keep_materials: painted');
  expect(validate(doc.raw()).filter((p) => /furniture/.test(JSON.stringify(p)))).toEqual([]);
  expect(() => applyCommands(doc, [{ op: 'item.set', id: 'a', keep_materials: 'red' }] as never)).toThrow(/painted/);
});
