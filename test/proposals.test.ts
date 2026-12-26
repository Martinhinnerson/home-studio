// D4 (#236): agent proposals. The pure rules (src/app/proposals.ts), then the command line on copies of public fixtures.
import { afterEach, beforeEach, describe, expect, test, setDefaultTimeout } from 'bun:test';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changeMarks, createProposal, droppedRefs, parseProposal, parseProposalInput, ProposalError, recheckProposal, stageProposal, type Proposal } from '../src/app/proposals.ts';
import { HouseDocument } from '../src/core/index.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const fixture = (name: string) => readFileSync(join(import.meta.dir, 'fixtures', name, 'house.yaml'), 'utf8');
const rev = (s: string | Buffer) => createHash('sha256').update(s).digest('base64url');
const health = fixture('health'), semantic = fixture('semantic');
const make = (text: string, groups: unknown, more = {}) => createProposal(text, rev(text), parseProposalInput({ title: 'Trial', reason: 'Because', groups, ...more }), { id: 'trial', house: 'house.yaml', created: '2026-01-01T00:00:00.000Z' });
const code = (fn: () => unknown) => { try { fn(); } catch (e) { if (e instanceof ProposalError) return e.code; throw e; } return 'ok'; };
const raw = (text: string) => HouseDocument.parse(text).raw();

// deleting wall 0 moves every later wall up; "widen" is independent and names the west wall's window by position
const SHIFT = [
  { id: 'open', title: 'Take out the south wall', ops: [{ op: 'wall.delete', wall: 'ground.walls[0]', drop_refs: true }] },
  { id: 'widen', title: 'Widen the west window', ops: [{ op: 'opening.set', opening: 'ground.walls[3].openings[0]', width: 1.3 }] },
  { id: 'after', title: 'Narrow the front door', requires: ['open'], ops: [{ op: 'opening.set', opening: 'ground.walls[1].openings[0]', width: 0.7 }] },
];

describe('groups', () => {
  test('independent groups keep their targets in every combination', () => {
    const p = make(health, SHIFT);
    const west = (t: string) => raw(t).floors[0].walls.find((w: any) => w.from[0] === 0 && w.from[1] === 5).openings[0];
    const north = (t: string) => raw(t).floors[0].walls.find((w: any) => w.from[0] === 8 && w.from[1] === 5).openings[0];
    const all = stageProposal(health, p.revision, p);
    expect(west(all.text)).toMatchObject({ width: 1.3, entity: 'binary_sensor.ghost_window' });
    expect(north(all.text).width).toBe(0.7);
    expect(all.ops[1]).toMatchObject({ opening: 'ground.walls[2].openings[0]' });   // followed, not retargeted
    const one = stageProposal(health, p.revision, p, ['widen']);
    expect(west(one.text).width).toBe(1.3);
    expect(raw(one.text).floors[0].walls).toHaveLength(5);
    expect(north(stageProposal(health, p.revision, p, ['open', 'after']).text).width).toBe(0.7);
  });
  test('a missing requirement, an unknown group and a circle are refused', () => {
    const p = make(health, SHIFT);
    expect(code(() => stageProposal(health, p.revision, p, ['after']))).toBe('missing_dependency');
    expect(code(() => stageProposal(health, p.revision, p, ['nope']))).toBe('not_found');
    const op = [{ op: 'move', id: 'sofa', at: [1, 1] }];
    expect(code(() => make(health, [{ id: 'a', requires: ['b'], ops: op }, { id: 'b', requires: ['a'], ops: op }]))).toBe('invalid_input');
    expect(code(() => make(health, [{ id: 'a', requires: ['x'], ops: op }]))).toBe('invalid_input');
  });
  test('a group that needs another one without saying so is refused when the proposal is made', () => {
    const add = { op: 'item.add', floor: 'ground', type: 'box', id: 'stool', at: [2, 2], size: [0.4, 0.4, 0.4] };
    const turn = { op: 'move', id: 'stool', at: [1, 3] };
    expect(code(() => make(health, [{ id: 'a', ops: [add] }, { id: 'b', ops: [turn] }]))).toBe('invalid_input');
    expect(code(() => make(health, [{ id: 'b', requires: ['a'], ops: [turn] }, { id: 'a', ops: [add] }]))).toBe('ok');
    // each applies alone, but not both
    const both = [{ id: 'a', ops: [{ op: 'item.delete', id: 'bed' }] }, { id: 'b', ops: [{ op: 'move', id: 'bed', at: [6.5, 2] }] }];
    expect(code(() => make(semantic, both))).toBe('impossible');
  });
  test('the input and the stored file are checked', () => {
    expect(code(() => parseProposalInput({ title: 'x', reason: 'y' }))).toBe('invalid_input');
    expect(code(() => parseProposalInput({ title: 'x', groups: SHIFT }))).toBe('invalid_input');
    const p = JSON.parse(JSON.stringify(make(health, SHIFT)));
    expect(parseProposal(p).groups).toHaveLength(3);
    expect(code(() => parseProposal({ ...p, version: 2 }))).toBe('invalid_input');
    p.groups[0].ops.push(p.groups[0].ops[0]);
    expect(code(() => parseProposal(p))).toBe('invalid_input');
  });
});

describe('review', () => {
  test('lists changed objects, renamed references and lost bindings', () => {
    const p = make(health, SHIFT), { review } = stageProposal(health, p.revision, p);
    expect(review.objects.find((o) => o.id === 'ground.walls[3].openings[0]')).toMatchObject({ change: 'changed', groups: ['widen'], fields: { width: [1, 1.3] } });
    expect(review.objects.find((o) => o.id === 'ground.walls[0]')).toMatchObject({ change: 'removed', groups: ['open'] });
    expect(review.refs.renamed).toContainEqual({ from: 'ground.walls[4]', to: 'ground.walls[3]' });
    expect(review.refs.lost).toEqual([{ ref: 'binary_sensor.living_window', at: 'ground.walls[0].openings[0].entity' }]);
    expect(droppedRefs(review)).toHaveLength(1);
  });
  test('the before and after pictures mark the same things under their own names', () => {
    const p = make(health, SHIFT), marks = changeMarks(stageProposal(health, p.revision, p, ['open', 'widen']));
    expect(marks.before).toEqual(['ground.walls[0]', 'ground.walls[0].openings[0]', 'ground.walls[0].openings[1]', 'ground.walls[3].openings[0]']);
    expect(marks.after).toEqual(['ground.walls[2].openings[0]']);
    expect(marks.count).toBe(4);
  });
  test('a rebound entity is reported as replaced, and a removed room area as lost', () => {
    const p = make(health, [{ id: 'a', ops: [{ op: 'lamp.set', id: 'ground:lamp:ceiling', entity: 'light.new_ceiling' }] }, { id: 'b', ops: [{ op: 'room.set', room: 'living', area: null }] }]);
    const a = stageProposal(health, p.revision, p, ['a']).review, b = stageProposal(health, p.revision, p, ['b']).review;
    expect(a.refs.lost).toMatchObject([{ ref: 'light.living_ceiling', to: 'light.new_ceiling' }]);
    expect(droppedRefs(a)).toEqual([]);
    expect(droppedRefs(b)).toEqual([{ ref: 'area:living_room', at: 'living.area' }]);
  });
  test('a binding still needs drop_refs in the operation, as in edit', () => {
    expect(code(() => make(health, [{ id: 'a', ops: [{ op: 'wall.delete', wall: 'ground.walls[0]' }] }]))).toBe('invalid_input');
  });
});

describe('another revision', () => {
  const p = () => make(health, SHIFT);
  test('staging a stale proposal is refused', () => {
    const now = health + '# note\n';
    expect(code(() => stageProposal(now, rev(now), p()))).toBe('stale_revision');
  });
  test('positions follow their own wall; the proposal binds to the new revision', () => {
    const now = health.replace('    walls:\n', '    walls:\n      - {from: [2, 0], to: [2, 1]}\n');
    const r = recheckProposal(now, rev(now), p());
    expect(r).toMatchObject({ ok: true, stale: true });
    expect(r.groups[1].followed).toEqual([{ op: 0, field: 'opening', from: 'ground.walls[3].openings[0]', to: 'ground.walls[4].openings[0]' }]);
    const after = stageProposal(now, rev(now), r.proposal!);
    expect(after.review.objects.filter((o) => o.change === 'removed').map((o) => o.id)).toContain('ground.walls[1]');
    expect(raw(after.text).floors[0].walls[0]).toMatchObject({ from: [2, 0], to: [2, 1] });
    expect(r.proposal!.rebased).toEqual([rev(health)]);
    // and back again: the refreshed pins serve the next revision too
    expect(recheckProposal(health, rev(health), r.proposal!).ok).toBe(true);
  });
  test('a target that changed or is ambiguous fails; its neighbours are never edited instead', () => {
    const moved = health.replace('{from: [0, 5], to: [0, 0]', '{from: [0, 5], to: [0, 0.5]');
    const r = recheckProposal(moved, rev(moved), p());
    expect(r.ok).toBe(false);
    expect(r.proposal).toBeUndefined();
    expect(r.groups.map((g) => g.ok)).toEqual([true, false, true]);
    expect(r.groups[1].error).toMatchObject({ code: 'impossible' });
    const line = health.split('\n').find((l) => l.includes('to: [0, 0], openings'))!;
    const twice = health.replace(line, line + '\n' + line);
    expect(recheckProposal(twice, rev(twice), p()).groups[1].error).toMatchObject({ code: 'ambiguous' });
  });
  test('a target with its own id is found although it changed, and that is said', () => {
    const sofa = make(health, [{ id: 'a', ops: [{ op: 'turn', id: 'sofa', deg: 90 }] }]);
    const now = health.replace('name: Sofa, at: [3, 3]', 'name: Sofa, at: [2, 3]');
    expect(recheckProposal(now, rev(now), sofa)).toMatchObject({ ok: true, groups: [{ id: 'a', changed_since: ['sofa'] }] });
    const gone = health.replace(/.*id: sofa.*\n/, '');
    expect(recheckProposal(gone, rev(gone), sofa)).toMatchObject({ ok: false, groups: [{ error: { code: 'impossible' } }] });
  });
  test('a derived uid that now names another lamp is not reused', () => {
    const lamp = make(health, [{ id: 'a', ops: [{ op: 'move', id: 'ground:lamp:ceiling', at: [2, 2] }] }]);
    const other = health.replace('{entity: light.living_ceiling, kind: ceiling, at: [2.5, 2.5], name: Ceiling}', '{entity: light.hall, kind: ceiling, at: [6, 1], name: Ceiling}');
    expect(recheckProposal(other, rev(other), lamp).ok).toBe(false);
  });
  test('a reference by name that only the operation understands must still reach the same entry', () => {
    const pad = make(semantic, [{ id: 'a', ops: [{ op: 'terrain.line.set', line: 'House pad', h: 0.2 }] }]);
    const shifted = semantic.replace('    lines:\n', '    lines:\n      - {name: New bank, points: [[-9, 8], [19, 8]], h: 0.3}\n');
    expect(recheckProposal(shifted, rev(shifted), pad).ok).toBe(true);
    const swapped = semantic.replace('name: House pad', 'name: Old pad').replace('name: Bank', 'name: House pad');
    expect(recheckProposal(swapped, rev(swapped), pad).ok).toBe(false);
  });
});

describe('command line', () => {
  let dir: string, file: string, env: Record<string, string | undefined>;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'propose-')); file = join(dir, 'house.yaml'); writeFileSync(file, health); env = { ...process.env, HOME_STUDIO_CACHE: join(dir, '.cache') }; });
  afterEach(() => { chmodSync(file, 0o600); rmSync(dir, { recursive: true, force: true }); });
  const hs = (args: string[], input?: unknown) => {
    const p = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'propose', file, ...args], { env, stdin: Buffer.from(input === undefined ? '' : JSON.stringify(input)) });
    expect(p.stderr.toString()).toBe('');
    return { exit: p.exitCode, ...JSON.parse(p.stdout.toString()) };
  };
  const create = (groups: unknown = SHIFT) => hs(['create', '--expect', rev(readFileSync(file))], { title: 'Open up', reason: 'More light', by: 'agent', groups });
  const store = () => readdirSync(join(dir, '.home-studio/proposals')).sort();
  const stored = (): Proposal => JSON.parse(readFileSync(join(dir, '.home-studio/proposals/open-up.json'), 'utf8'));

  test('create, list and show never touch the house; show reports health and stays small', () => {
    expect(hs(['create', '--expect', 'old'], {})).toMatchObject({ exit: 3, error: { code: 'stale_revision', revision: rev(health) } });
    expect(create()).toMatchObject({ exit: 0, id: 'open-up', status: 'open', stale: false });
    expect(create()).toMatchObject({ id: 'open-up-2' });
    expect(hs(['list']).proposals.map((p: any) => p.id)).toEqual(['open-up-2', 'open-up']);
    const out = hs(['show', 'open-up', '--preview', join(dir, 'p.png')]);
    expect(out).toMatchObject({ exit: 0, needs_drop_refs: true, preview: { view: 'plan', floor: 'ground' } });
    expect(out.health.new).toEqual([]);   // walls that only moved up in the list are not new problems
    expect(JSON.stringify(out).length).toBeLessThan(4500);
    expect(statSync(join(dir, 'p.png')).size).toBeGreaterThan(1000);
    const move = hs(['create', '--expect', rev(health)], { title: 'Move the sofa', reason: 'Free the table', ops: [{ op: 'move', id: 'sofa', at: [1.5, 4.3] }] });
    const h = hs(['show', move.id]).health;
    expect(h.new.map((i: any) => i.ids)).toEqual([['sofa', 'tv']]);
    expect(h.resolved.map((i: any) => i.ids)).toEqual([['sofa', 'table']]);
    expect(readFileSync(file, 'utf8')).toBe(health);
  });

  test('accept needs the dependency and the flag, keeps comments, and undo restores the exact bytes once', () => {
    const source = health.replace(/\n/g, '\r\n').replace('floors:', '# keep me   \r\nfloors:');
    writeFileSync(file, source); chmodSync(file, 0o640);
    create();
    expect(hs(['accept', 'open-up', '--groups', 'after'])).toMatchObject({ exit: 2, error: { code: 'missing_dependency', missing: ['open'], groups: ['open', 'after'] } });
    expect(hs(['accept', 'open-up'])).toMatchObject({ exit: 2, error: { code: 'drop_refs_required', lost: [{ ref: 'binary_sensor.living_window' }] } });
    expect(hs(['accept', 'open-up', '--drop-refs', '--dry-run'])).toMatchObject({ exit: 0, dryRun: true, status: 'open' });
    expect(readFileSync(file, 'utf8')).toBe(source);
    const r = hs(['accept', 'open-up', '--groups', 'open,widen', '--drop-refs']);
    expect(r).toMatchObject({ exit: 0, status: 'accepted', groups: ['open', 'widen'], left: ['after'] });
    const text = readFileSync(file, 'utf8');
    expect(rev(text)).toBe(r.revision);
    expect(text).toContain('# keep me   ');
    expect(hs(['accept', 'open-up'])).toMatchObject({ exit: 6, error: { code: 'not_open', status: 'accepted' } });
    expect(hs(['undo', 'open-up'])).toMatchObject({ exit: 0, status: 'undone', revision: rev(source) });
    expect(readFileSync(file).equals(Buffer.from(source))).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o640);
    expect(hs(['undo', 'open-up'])).toMatchObject({ exit: 6, error: { code: 'not_open', status: 'undone' } });
    expect(store()).toEqual(['open-up.json']);
  });

  test('undo is refused after a later edit', () => {
    create();
    hs(['accept', 'open-up', '--groups', 'widen']);
    const later = readFileSync(file, 'utf8') + '# later\n';
    writeFileSync(file, later);
    expect(hs(['undo', 'open-up'])).toMatchObject({ exit: 3, error: { code: 'stale_revision', revision: rev(later) } });
    expect(readFileSync(file, 'utf8')).toBe(later);
  });

  test('a stale proposal is refused with the next step; check --rebase binds it again', () => {
    create();
    const now = health.replace('    walls:\n', '    walls:\n      - {from: [2, 0], to: [2, 1]}\n');
    writeFileSync(file, now);
    const no = hs(['accept', 'open-up', '--groups', 'widen']);
    expect(no).toMatchObject({ exit: 3, error: { code: 'stale_revision', revision: rev(now) } });
    expect(no.error.message).toContain('--rebase');
    expect(readFileSync(file, 'utf8')).toBe(now);
    expect(hs(['check', 'open-up'])).toMatchObject({ exit: 0, ok: true, stale: true, rebased: false });
    expect(hs(['list']).proposals[0].stale).toBe(true);
    expect(hs(['check', 'open-up', '--rebase'])).toMatchObject({ exit: 0, rebased: true });
    expect(hs(['accept', 'open-up', '--groups', 'widen'])).toMatchObject({ exit: 0, status: 'accepted' });
    expect(raw(readFileSync(file, 'utf8')).floors[0].walls[4].openings[0].width).toBe(1.3);
  });

  test('check on a revision where a target is gone exits 6 and rebases nothing', () => {
    create();
    writeFileSync(file, health.replace(/.*to: \[0, 0\], openings.*\n/, ''));
    expect(hs(['check', 'open-up', '--rebase'])).toMatchObject({ exit: 6, ok: false, rebased: false });
    expect(stored().revision).toBe(rev(health));
  });

  test('a failed write leaves the house, the proposal and the folder as they were', () => {
    create();
    chmodSync(file, 0o400);
    expect(hs(['accept', 'open-up', '--groups', 'widen'])).toMatchObject({ exit: 1, error: { code: 'io_failed' } });
    chmodSync(file, 0o600);
    writeFileSync(file + '.home-studio.lock', 'other');
    expect(hs(['accept', 'open-up', '--groups', 'widen'])).toMatchObject({ exit: 3, error: { code: 'stale_revision' } });
    rmSync(file + '.home-studio.lock');
    expect(readFileSync(file, 'utf8')).toBe(health);
    expect(store()).toEqual(['open-up.json']);
    expect(stored().status).toBe('open');
    expect(hs(['accept', 'open-up', '--groups', 'widen']).exit).toBe(0);
  });

  test('an interrupted accept is told apart by the revision', () => {
    create();
    hs(['accept', 'open-up', '--groups', 'widen']);
    const path = join(dir, '.home-studio/proposals/open-up.json'), accepted = readFileSync(file, 'utf8');
    writeFileSync(path, JSON.stringify({ ...stored(), status: 'accepting' }));
    expect(hs(['list', '--all']).proposals[0].status).toBe('accepted');      // the house was written
    writeFileSync(file, health);
    expect(hs(['list', '--all']).proposals[0].status).toBe('open');          // it was not
    writeFileSync(file, health + '# other\n');
    expect(hs(['accept', 'open-up'])).toMatchObject({ exit: 6, error: { status: 'interrupted' } });
    writeFileSync(file, accepted);
    expect(hs(['undo', 'open-up'])).toMatchObject({ exit: 0, status: 'undone' });
    expect(readFileSync(file, 'utf8')).toBe(health);
  });

  test('reject, unknown ids and bad arguments', () => {
    create();
    expect(hs(['reject', 'open-up', '--note', 'Keep the wall'])).toMatchObject({ exit: 0, status: 'rejected' });
    expect(stored().decision?.note).toBe('Keep the wall');
    expect(hs(['show', 'open-up'])).toMatchObject({ exit: 6, error: { code: 'not_open' } });
    expect(hs(['show', 'nope'])).toMatchObject({ exit: 4, error: { code: 'not_found' } });
    expect(hs(['show', '../house'])).toMatchObject({ exit: 2, error: { code: 'invalid_input' } });
    expect(hs(['accept', 'open-up', '--rebase'])).toMatchObject({ exit: 2 });
    expect(hs(['frobnicate'])).toMatchObject({ exit: 2 });
    expect(existsSync(join(dir, '.home-studio/proposals/open-up.undo'))).toBe(false);
  });
});
