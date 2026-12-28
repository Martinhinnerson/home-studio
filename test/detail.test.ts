import { expect, test } from 'bun:test';
import { DETAIL, detail, editRatio, isDetail, onDetail, setDetail } from '../src/app/detail.ts';

test('Detail (#837): high unless chosen, each step costs less, and a change is told once', () => {
  expect(detail()).toBe('high');
  const { high, medium, low } = DETAIL;
  expect(high).toEqual({ ratio: 2, shadows: 2048 });      // as the editor has always drawn
  expect(medium.ratio < high.ratio && medium.shadows < high.shadows && medium.shadows > 0).toBe(true);
  expect(low.ratio < medium.ratio && low.shadows === 0).toBe(true);
  let told = 0;
  const off = onDetail(() => { told++; });
  setDetail('low'); setDetail('low');
  expect([detail(), told, editRatio()]).toEqual(['low', 1, 1]);
  setDetail('high'); off(); setDetail('low'); setDetail('high');
  expect(told).toBe(2);
  expect([isDetail('low'), isDetail('toString'), isDetail(null)]).toEqual([true, false, false]);
});
