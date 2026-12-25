// #650: which groups of a proposal get a picture, what is marked on each side, and the crop.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ASPECT, changeWords, cropFor, groupPicture, groupTexts, SITE } from '../src/app/proposal-pictures-logic.ts';
import { createProposal, parseProposalInput } from '../src/app/proposals.ts';

const house = readFileSync(join(import.meta.dir, 'fixtures/health/house.yaml'), 'utf8').replace(/^.*missing-bust.*\n/m, '');
const make = (groups: unknown[], text = house) => createProposal(text, 'r1', parseProposalInput({ title: 'x', reason: 'y', groups }), { id: 'p', house: 'house.yaml', created: '2026-01-01T00:00:00Z' });

describe('crop', () => {
  test('leaves room around a small thing and keeps the shape of the pictures', () => {
    const [x0, y0, x1, y1] = cropFor([[[1, 1], [1.5, 1.5]]]);
    expect(x1 - x0).toBeCloseTo(4);
    expect((x1 - x0) / (y1 - y0)).toBeCloseTo(ASPECT);
    expect([(x0 + x1) / 2, (y0 + y1) / 2]).toEqual([1.25, 1.25]);
  });
  test('holds everything marked, on a tall change too', () => {
    const [x0, y0, x1, y1] = cropFor([[[0, 0], [1, 0]], [[0, 9], [1, 10]]]);
    expect(y0).toBeLessThan(0);
    expect(y1).toBeGreaterThan(10);
    expect((x1 - x0) / (y1 - y0)).toBeCloseTo(ASPECT);
    expect(x0).toBeLessThan(0);
  });
});

describe('which groups get a picture', () => {
  test('a move is drawn on its floor, both sides in the same crop', () => {
    const r = groupPicture(house, make([{ id: 'sofa', title: 'Move', ops: [{ op: 'move', id: 'sofa', at: [2.5, 3] }] }]), 'sofa');
    expect(r.scopes.map((s) => s.scope)).toHaveLength(1);
    const [s] = r.scopes;
    const view = (svg: string) => /viewBox="([^"]+)"/.exec(svg)![1];
    expect(view(s!.before)).toBe(view(s!.after));
    expect(s!.before).toContain('stroke="#c62828"');
    expect(s!.after).toContain('stroke="#12804a"');
    expect(s!.before).not.toBe(s!.after);
  });
  test('a name and a Home Assistant link draw nothing, and are named instead', () => {
    for (const op of [{ op: 'room.set', room: 'living', name: 'Parlour' }, { op: 'room.set', room: 'living', area: null }]) {
      const r = groupPicture(house, make([{ id: 'n', title: 'n', ops: [op] }]), 'n');
      expect(r.scopes).toEqual([]);
      expect(changeWords(r.objects).list).toContain('living');
    }
  });
  test('a removed thing is marked before only', () => {
    const r = groupPicture(house, make([{ id: 'gone', title: 'g', ops: [{ op: 'item.delete', id: 'table' }] }]), 'gone');
    const [s] = r.scopes;
    expect(s!.before).toContain('<path vector-effect');
    expect(s!.after).not.toContain('<path vector-effect');
  });
  test('a group is drawn against what it requires', () => {
    const p = make([{ id: 'a', title: 'a', ops: [{ op: 'move', id: 'table', at: [1.5, 1.5] }] }, { id: 'b', title: 'b', requires: ['a'], ops: [{ op: 'turn', id: 'table', deg: 90 }] }]);
    const g = groupTexts(house, p, 'b');
    expect(g.before).not.toBe(house);
    expect(g.before).toContain('1.5, 1.5');
    expect(groupPicture(house, p, 'b').scopes).toHaveLength(1);
  });
  test('a garden change is drawn on the plot', () => {
    const text = readFileSync(join(import.meta.dir, '../examples/hillside-house/house.yaml'), 'utf8');
    const r = groupPicture(text, make([{ id: 'g', title: 'g', ops: [{ op: 'move', id: 'site:table:terrace-table', at: [3.2, -2.4] }] }], text), 'g');
    expect(r.scopes.map((s) => s.scope)).toEqual([SITE]);
  });
  test('words from the house file stay text in the picture', () => {
    const bad = house.replace(/name: [^\n,}]+/g, "name: '<script>\"x\"</script>'");
    expect(bad).not.toBe(house);
    const r = groupPicture(bad, make([{ id: 's', title: 's', ops: [{ op: 'move', id: 'sofa', at: [2.5, 3] }] }], bad), 's');
    for (const s of r.scopes) for (const svg of [s.before, s.after]) expect(svg).not.toMatch(/<script/);
  });
});
