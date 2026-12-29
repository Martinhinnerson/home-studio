// Which rows of the Show list work where, and why a grey one does not (#755).
import { expect, test } from 'bun:test';
import { missingFor } from '../src/app/command-go.ts';
import { rowNow, SHOW_ROWS, type ShowRow, type ShowState } from '../src/app/show-rows.ts';

const base: ShowState = { mode: 'floor', site: false, roof: false, drawing: true, wholeWalls: true, showContext: true, hasRoof: true, placed: true, hasNeighbours: true, hasParcel: true, christmas: true, plain: null };
const floor3d = base, plan = { ...base, mode: 'plan' }, site3d = { ...base, site: true }, roof3d = { ...base, roof: true }, sitePlan = { ...base, mode: 'plan', site: true }, roofPlan = { ...base, mode: 'plan', roof: true };
const grey = (s: ShowState) => Object.fromEntries(SHOW_ROWS.map((r) => [r, rowNow(r, s).why]).filter(([, w]) => w)) as Partial<Record<ShowRow, string>>;

test('each view greys what does nothing there', () => {
  expect(grey(floor3d)).toEqual({ plot: 'On the whole plot', drawing: 'Plan only', layers: 'Plan only' });
  expect(grey(roof3d)).toEqual({ plot: 'On the whole plot', whole: 'Always whole here', auto: 'On a floor only', 'walls-hidden': 'On a floor only', below: 'Always shown here', drawing: 'Plan only', layers: 'Plan only' });
  expect(grey(site3d)).toEqual({ ...grey(roof3d), plot: undefined, roof: 'Always shown here' });
  expect(grey(plan)).toEqual({ plot: 'On the whole plot', whole: '3D only', auto: '3D only', xray: '3D only', below: '3D only', map: '3D or the whole plot', neighbours: '3D or the whole plot', distance: '3D or the whole plot', christmas: '3D only', realistic: '3D only', lens: '3D only' });
  expect(grey(sitePlan)).toEqual({ whole: 'On a floor in 3D', roof: 'Always shown here', auto: 'On a floor in 3D', xray: '3D only', 'walls-hidden': 'On a floor only', below: 'On a floor in 3D', christmas: '3D only', realistic: '3D only', lens: '3D only' });
});

test('Switch goes to where the row then works, and nowhere it already is', () => {
  for (const s of [floor3d, plan, site3d, roof3d, sitePlan, roofPlan]) for (const r of SHOW_ROWS) {
    const { why, needs } = rowNow(r, s);
    if (!needs) { expect([r, why]).toEqual([r, undefined]); continue; }
    expect([r, Object.keys(missingFor(s, needs)).length > 0]).toEqual([r, true]);
    const there = { ...s, ...(needs.level === 'floor' ? { site: false, roof: false } : needs.level === 'site' ? { site: true, roof: false } : {}), ...(needs.view ? { mode: needs.view } : {}) };
    expect([r, rowNow(r, there).why]).toEqual([r, undefined]);
  }
});

test('what the house, the season or the device lacks has no Switch', () => {
  expect(rowNow('roof', { ...base, hasRoof: false })).toEqual({ why: 'No roof yet', shown: false });
  expect(rowNow('map', { ...base, placed: false })).toEqual({ why: 'Not on the map yet', place: true });
  expect(rowNow('neighbours', { ...base, hasNeighbours: false })).toEqual({ why: 'None saved for this house', fetch: true });
  expect(rowNow('building', { ...base, showContext: false })).toEqual({ why: 'Turn on the garden first', can: true });
  expect(rowNow('building', plan)).toEqual({});
  expect(rowNow('christmas', { ...plan, christmas: false })).toEqual({ why: 'From Advent to 13 January' });
  expect(rowNow('auto', { ...base, wholeWalls: false }).needs).toBeUndefined();
  expect(rowNow('realistic', { ...base, plain: 'small' }).why).toBe('Needs a larger screen');
  expect(rowNow('realistic', { ...plan, plain: 'weak' }).needs).toEqual({ view: 'floor' });
  expect(rowNow('map', { ...base, showContext: false })).toEqual({ why: 'Turn on the garden first' });
  expect(rowNow('distance', { ...base, placed: false, hasNeighbours: false })).toEqual({});       // the land is round every house
});

test('the ticks tell what is seen: a house opens on its roof with whole walls', () => {
  expect([rowNow('roof', roof3d).shown, rowNow('whole', { ...roof3d, wholeWalls: false }).shown]).toEqual([true, true]);
  expect(rowNow('roof', floor3d)).toEqual({ shown: false });
  expect(rowNow('roof', site3d)).toMatchObject({ shown: true, needs: { level: 'floor' } });
  expect(rowNow('whole', floor3d)).toEqual({});                    // then the switch's own state is told
});

test('side by side: the walls rows work beside the plan, and Switch only changes level (#780)', () => {
  const split = { ...base, mode: 'plan', split: true };
  for (const row of ['whole', 'auto', 'lens'] as const) expect(rowNow(row, split)).toEqual({});
  expect(rowNow('whole', { ...split, roof: true }).needs).toEqual({ level: 'floor' });
});

test('in Live the walls and the lens act on its picture, whatever the editor shows behind it (#831, #832)', () => {
  for (const behind of [base, plan, roof3d, sitePlan]) {
    const live = { ...behind, live: 'upper' };
    for (const row of ['whole', 'auto', 'lens'] as const) expect(rowNow(row, live)).toEqual({});
    expect(rowNow('auto', { ...live, wholeWalls: false })).toEqual({ why: 'Turn on Whole walls first', can: true });
    // the whole house stands with whole walls; there is nowhere for Switch to go
    expect(rowNow('whole', { ...live, live: 'outdoor', wholeWalls: false })).toEqual({ why: 'Always whole here', shown: true });
    expect(rowNow('auto', { ...live, live: 'outdoor' })).toEqual({ why: 'On a floor only', can: true });
    expect(rowNow('lens', { ...live, live: 'outdoor' })).toEqual({});
  }
});

test('lowering the walls can be switched wherever it says why it does nothing (#864)', () => {
  for (const s of [plan, roof3d, sitePlan, { ...base, site: true }, { ...base, wholeWalls: false }, { ...base, live: 'outdoor' }]) {
    const now = rowNow('auto', s);
    expect([now.why === undefined, now.can, now.shown]).toEqual([false, true, undefined]);
  }
  expect(rowNow('auto', base)).toEqual({});
});

test('the property line is a choice for the whole plot, switchable everywhere once there is one (#865)', () => {
  for (const s of [sitePlan, site3d]) expect(rowNow('plot', s)).toEqual({});
  for (const s of [floor3d, plan, roof3d]) expect(rowNow('plot', s)).toEqual({ why: 'On the whole plot', needs: { level: 'site' }, can: true });
  expect(rowNow('plot', { ...site3d, hasParcel: false })).toEqual({ why: 'No property line yet' });
});
