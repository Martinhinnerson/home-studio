// #236, #275: the editor's review of an agent proposal. The pure parts of src/app/proposal-review.ts; the card itself
// is checked in a real editor page by test/browser/proposal-review.ts.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProposal, parseProposalInput } from '../src/app/proposals.ts';
import { acceptStaged, assess, healthOf, revisionOf, stageChosen, toggleGroup } from '../src/app/proposal-review.ts';
import { HouseDocument } from '../src/core/index.ts';

const health = readFileSync(join(import.meta.dir, 'fixtures', 'health', 'house.yaml'), 'utf8');
const rev = (s: string) => createHash('sha256').update(s).digest('base64url');
const make = (text: string, groups: unknown) => createProposal(text, rev(text), parseProposalInput({ title: 'Trial', reason: 'Because', groups }), { id: 'trial', house: 'house.yaml', created: '2026-01-01T00:00:00.000Z' });
const raw = (t: string) => HouseDocument.parse(t).raw();
const sofa = (t: string) => raw(t).floors[0].furniture.find((f: any) => f.id === 'sofa');

const GROUPS = [
  { id: 'sofa', title: 'Move the sofa', ops: [{ op: 'move', id: 'sofa', at: [2.5, 3] }] },
  { id: 'table', title: 'Move the table', ops: [{ op: 'move', id: 'table', at: [3.5, 2] }] },
  { id: 'turn', title: 'Turn the table', requires: ['table'], ops: [{ op: 'turn', id: 'table', deg: 90 }] },
];

describe('revisions', () => {
  test('match the command line digest', () => {
    for (const s of ['', 'a', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(64), 'åäö · 🏠\n'.repeat(40), health]) expect(revisionOf(s)).toBe(rev(s));
  });
});

describe('assess', () => {
  test('the draft the agent saw: fresh, every group usable', () => {
    const p = make(health, GROUPS), a = assess(health, p);
    expect(a).toMatchObject({ stale: false, usable: ['sofa', 'table', 'turn'], conflicts: [] });
    expect(a.proposal).toBe(p);
  });
  test('a draft edited meanwhile: rechecked and bound to it', () => {
    const p = make(health, GROUPS), now = health.replace('    walls:\n', '    walls:\n      - {from: [2, 0], to: [2, 1]}\n');
    const a = assess(now, p);
    expect(a).toMatchObject({ stale: true, usable: ['sofa', 'table', 'turn'], conflicts: [] });
    expect(a.proposal.revision).toBe(rev(now));
    const s = stageChosen(now, a, ['sofa']);
    expect(s.ok && sofa(s.value.staged.text).at).toEqual([2.5, 3]);
  });
  test('a group whose object was removed is a conflict, with what requires it; the rest can be accepted', () => {
    const p = make(health, GROUPS), now = health.replace(/      - \{id: table,.*\n/, '');
    const a = assess(now, p);
    expect(a.usable).toEqual(['sofa']);
    expect(a.conflicts.map((c) => c.group)).toEqual(['table', 'turn']);
    expect(a.conflicts.every((c) => !c.confirmed)).toBe(true);
    const s = stageChosen(now, a, ['sofa']);
    expect(s.ok).toBe(true);
  });
  test('a measurement confirmed meanwhile is a refusal, named as such', () => {
    const p = make(health, GROUPS), now = health.replace('{id: sofa, type: box,', '{id: sofa, confirmed: [position], type: box,');
    const a = assess(now, p);
    expect(a.conflicts).toMatchObject([{ group: 'sofa', confirmed: true }]);
    expect(a.usable).toEqual(['table', 'turn']);
  });
});

test('ticking a group ticks what it requires; unticking one unticks what requires it', () => {
  const p = make(health, GROUPS);
  expect(toggleGroup(p, [], 'turn', true)).toEqual(['table', 'turn']);
  expect(toggleGroup(p, ['sofa', 'table', 'turn'], 'table', false)).toEqual(['sofa']);
  expect(toggleGroup(p, ['sofa', 'table', 'turn'], 'turn', false)).toEqual(['sofa', 'table']);
});

describe('stage', () => {
  test('lost bindings need a tick; replaced ones do not', () => {
    const p = make(health, [{ id: 'gone', ops: [{ op: 'room.set', room: 'living', area: null }] }, { id: 'swap', ops: [{ op: 'lamp.set', id: 'ground:lamp:ceiling', entity: 'light.new_ceiling' }] }]);
    const a = assess(health, p), s = stageChosen(health, a, ['gone', 'swap']);
    if (!s.ok) throw new Error(s.message);
    expect(s.value.dropped).toEqual([{ ref: 'area:living_room', at: 'living.area' }]);
    expect(s.value.staged.review.refs.lost.find((l) => l.to)).toMatchObject({ ref: 'light.living_ceiling', to: 'light.new_ceiling' });
  });
  test('an unlocked confirmed measurement is listed', () => {
    const marked = health.replace('{id: sofa, type: box,', '{id: sofa, confirmed: [position], type: box,');
    const p = make(marked, [{ id: 'm', ops: [{ op: 'move', id: 'sofa', at: [2, 3] }, { op: 'unlock', quantities: ['sofa:position'] }] }]);
    const s = stageChosen(marked, assess(marked, p), ['m']);
    if (!s.ok) throw new Error(s.message);
    expect(s.value.certainty.unlocked).toMatchObject([{ id: 'sofa', quantity: 'position', now: 'unmarked' }]);
  });
  test('health: new and resolved issues', () => {
    const p = make(health, [{ id: 'apart', ops: [{ op: 'move', id: 'table', at: [1.5, 1.5] }] }]);
    const s = stageChosen(health, assess(health, p), ['apart']);
    if (!s.ok) throw new Error(s.message);
    const h = healthOf(health, s.value.staged);
    expect(h.resolved.some((i) => i.ids.includes('sofa') && i.ids.includes('table'))).toBe(true);
  });
  test('no group chosen', () => {
    const p = make(health, GROUPS);
    expect(stageChosen(health, assess(health, p), [])).toMatchObject({ ok: false });
  });
});

describe('accept', () => {
  // the parts of Editor that accepting uses: one edit, refused edits leave the draft alone
  const editor = (text: string) => {
    const ed: any = { doc: HouseDocument.parse(text), steps: 0, refusal: '' };
    ed.edit = (fn: (d: HouseDocument) => void) => {
      const before = ed.doc.toString();
      try { fn(ed.doc); } catch (e) { ed.doc = HouseDocument.parse(before); ed.refusal = (e as Error).message; return false; }
      ed.steps++;
      return true;
    };
    return ed;
  };
  test('the draft becomes exactly the staged text, in one edit', () => {
    const p = make(health, GROUPS), s = stageChosen(health, assess(health, p), ['table', 'turn']);
    if (!s.ok) throw new Error(s.message);
    const ed = editor(health);
    expect(acceptStaged(ed, s.value.staged)).toEqual({ ok: true });
    expect(ed.doc.toString()).toBe(s.value.staged.text);
    expect(ed.steps).toBe(1);
    expect(ed.doc.toString()).toContain('# Synthetic house');   // comments kept
  });
  test('a draft that is not the reviewed one is left alone', () => {
    const p = make(health, GROUPS), s = stageChosen(health, assess(health, p), ['sofa']);
    if (!s.ok) throw new Error(s.message);
    const other = health.replace('name: Sofa', 'name: Couch'), ed = editor(other);
    expect(acceptStaged(ed, s.value.staged).ok).toBe(false);
    expect(ed.doc.toString()).toBe(other);
  });
});
