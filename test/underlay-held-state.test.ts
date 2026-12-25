// Plan image edits against the patched house state (#657): each field on and off reaches raw() and the text, and a
// change made to the parsed file past HouseDocument is never written.
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { parse } from 'yaml';
import { applyCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';

const src = await Bun.file(join(import.meta.dir, 'fixtures/editor/house.yaml')).text();

test('every underlay field, on and off, reaches raw() and the text', () => {
  const doc = HouseDocument.parse(src), floor = doc.raw().floors[0].id;
  const step = (f: any) => { applyCommands(doc, [{ op: 'underlay.set', floor, ...f }] as any); const u = doc.raw().floors[0].underlay; expect(parse(doc.toString()).floors[0].underlay).toEqual(u); return u; };
  step({ image: 'plan.png', at: [1, 2], width: 9 });
  for (let i = 0; i < 3; i++) for (const [k, on, off] of [['locked', true, false], ['opacity', 0.8, 0.5], ['rot', 12, 0], ['at', [3, 4], [1, 2]]] as any) {
    expect(step({ [k]: on })[k]).toEqual(on);
    const u = step({ [k]: off }); if (k === 'at') expect(u.at).toEqual(off); else expect([undefined, off]).toContain(u[k]);
  }
});
test('a change made behind its back is never written', () => {
  const doc = HouseDocument.parse(src) as any;
  doc.doc.setIn(['floors', 0, 'name'], 'Changed');
  let out = ''; try { applyCommands(doc, [{ op: 'underlay.set', floor: doc.raw().floors[0].id, image: 'p.png', at: [0, 0], width: 5 }] as any); applyCommands(doc, [{ op: 'underlay.set', floor: doc.raw().floors[0].id, locked: true }] as any); out = doc.toString(); } catch (e) { out = 'refused: ' + (e as Error).name; }
  expect(out).not.toContain('Changed');
});
