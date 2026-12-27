// Names in the CSV files people open in a spreadsheet never run as formulas (#799).
import { expect, test } from 'bun:test';
import { csvCell } from '../src/core/csv.ts';
import { loadHouse } from '../src/core/index.ts';
import { schedules, toCsv } from '../src/core/schedules.ts';
import { measurementCsv, measurementList } from '../src/export/drawing.ts';

test('a cell: formulas are text, numbers and signs stay', () => {
  expect(['=1+1', '+A1', '-Oak', '@SUM(A1)', '\tx'].map((v) => csvCell(v))).toEqual(["'=1+1", "'+A1", "'-Oak", "'@SUM(A1)", "'\tx"]);
  expect([-3, '-3', '+2.5', '-', 'Hall', '', null, undefined].map((v) => csvCell(v))).toEqual(['-3', '-3', '+2.5', '-', 'Hall', '', '', '']);
  expect(csvCell('=HYPERLINK("x","y")')).toBe('"\'=HYPERLINK(""x"",""y"")"');
  expect(csvCell('=1+1', false)).toBe('=1+1');
});

test('the measurement list and the schedules', () => {
  const l = loadHouse(`house: Test
floors:
  - id: main
    name: "+Ground"
    walls:
      - {from: [0, 0], to: [4, 0]}
      - {from: [4, 0], to: [4, 3]}
      - {from: [4, 3], to: [0, 3]}
      - {from: [0, 3], to: [0, 0]}
    rooms: [{key: a, name: "=cmd|x", rects: [[0, 0, 4, 3]]}]
`, { lenient: true });
  const list = measurementCsv(measurementList(l.house));
  expect(list).toContain("'+Ground;");
  expect(list).toContain(";'=cmd|x;");
  expect(toCsv(schedules(l.document.raw(), l.house))).toContain("'=cmd|x");
  for (const text of [list, toCsv(schedules(l.document.raw(), l.house))]) expect(text).not.toMatch(/(^|[;,\n"])[=@+][A-Za-z]/);
});
