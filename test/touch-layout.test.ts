// #219: which pointer does what beside a pen, the phone sheet's heights, and how far the view moves.
import { expect, test } from 'bun:test';
import { PEN_RECENT_MS, PenTouch } from '../src/app/pen-touch.ts';
import { nearestSize, nextSize, panToShow, readSizes, sheetHeight, viewCover } from '../src/app/sheet-logic.ts';

test('without a pen fingers draw, pan and pinch as before', () => {
  const s = new PenTouch();
  expect(s.down(1, 'touch', 0)).toEqual({ use: true, drop: [] });
  expect(s.down(2, 'touch', 1)).toEqual({ use: true, drop: [] });
  expect(s.fingerPans(2)).toBe(false);
  expect(s.down(3, 'mouse', 3).use).toBe(true);
});

test('while the pen is down every touch is ignored to its end', () => {
  const s = new PenTouch();
  expect(s.down(1, 'pen', 0).use).toBe(true);
  expect(s.down(2, 'touch', 1).use).toBe(false);
  expect(s.move(2, 'touch', 2)).toBe(false);
  expect(s.move(1, 'pen', 2)).toBe(true);
  expect(s.up(1, 'pen', 3)).toBe(true);
  expect(s.move(2, 'touch', 4)).toBe(false);          // still the same palm
  expect(s.up(2, 'touch', 5)).toBe(false);
  expect(s.down(2, 'touch', 6).use).toBe(true);       // a new press
});

test('a palm that landed before the pen is dropped', () => {
  const s = new PenTouch();
  s.down(5, 'touch', 0);
  expect(s.down(1, 'pen', 1)).toEqual({ use: true, drop: [5] });
  expect(s.move(5, 'touch', 2)).toBe(false);
});

test('a finger pans for a while after the pen, and on a button it is never swallowed', () => {
  const s = new PenTouch();
  s.down(1, 'pen', 1000);
  expect(s.down(2, 'touch', 1001, false).use).toBe(true);     // not on the view
  s.up(1, 'pen', 2000);
  expect(s.fingerPans(2000 + PEN_RECENT_MS - 1)).toBe(true);
  expect(s.fingerPans(2000 + PEN_RECENT_MS)).toBe(false);
  s.move(1, 'pen', 500_000);                                  // hovering counts
  expect(s.fingerPans(500_001)).toBe(true);
});

test('the sheet has three heights, a drag settles on the nearest and the button steps round', () => {
  expect(['small', 'half', 'full'].map((s) => sheetHeight(s as 'small', 250, 740))).toEqual([250, 444, 740]);
  expect(nearestSize(300, 250, 740)).toBe('small');
  expect(nearestSize(400, 250, 740)).toBe('half');
  expect(nearestSize(700, 250, 740)).toBe('full');
  // Paint's low form (#1008): the half size is as high as that, never under the smallest or over the room there is
  expect(['small', 'half', 'full'].map((s) => sheetHeight(s as 'small', 62, 690, 190))).toEqual([62, 190, 690]);
  expect([sheetHeight('half', 62, 690, 40), sheetHeight('half', 62, 150, 190)]).toEqual([62, 150]);
  expect([90, 260, 500].map((h) => nearestSize(h, 62, 690, 190))).toEqual(['small', 'half', 'full']);
  expect([nextSize('small'), nextSize('half'), nextSize('full')]).toEqual(['half', 'full', 'small']);
  expect(readSizes('{"panel":"half","chat":"huge"}')).toEqual({ panel: 'half', chat: 'half' });
  expect(readSizes('nonsense')).toEqual({ panel: 'small', chat: 'half' });
});

test('the view moves just enough, and only for what the sheet grows over', () => {
  const full = { top: 100, bottom: 700 }, half = { top: 100, bottom: 400 };
  expect(panToShow({ top: 500, bottom: 560 }, half, full)).toBe(168);      // covered: up to 8 px over it
  expect(panToShow({ top: 200, bottom: 260 }, half, full)).toBe(0);        // already in sight
  expect(panToShow({ top: 720, bottom: 780 }, half, full)).toBe(0);        // panned away before: left there
  expect(panToShow({ top: 500, bottom: 560 }, half, half)).toBe(0);        // nothing grew
  expect(panToShow({ top: 500, bottom: 560 }, half, null)).toBe(168);      // just selected
  expect(panToShow({ top: 500, bottom: 560 }, { top: 100, bottom: 140 }, full)).toBe(0);   // full height: no view left
  // taller than the view: still while it shows in half of it (a tapped lawn does not jump), else up until it does
  expect(panToShow({ top: 150, bottom: 650 }, half, null)).toBe(0);
  expect(panToShow({ top: -300, bottom: 900 }, half, full)).toBe(0);
  expect(panToShow({ top: 380, bottom: 760 }, half, null)).toBe(130);
});

test('framing keeps to the part of the view above a raised sheet (#942)', () => {
  const view = { top: 50, bottom: 750 };
  expect(viewCover(view, 0, [])).toEqual({ top: 0, bottom: 0 });                       // desktop, sheet down
  expect(viewCover(view, 300, [])).toEqual({ top: 0, bottom: 300 });
  // the tool bar rides on the sheet: still at the foot, though above the middle of the whole view
  expect(viewCover(view, 450, [{ top: 240, bottom: 290 }])).toEqual({ top: 0, bottom: 450 + 68 });
  expect(viewCover(view, 0, [{ top: 690, bottom: 740 }])).toEqual({ top: 0, bottom: 68 });
  expect(viewCover(view, 300, [{ top: 60, bottom: 100 }])).toEqual({ top: 58, bottom: 300 });
  expect(viewCover(view, 680, [{ top: 20, bottom: 60 }])).toEqual({ top: 0, bottom: 0 });   // a full sheet: nothing to fit into
});
