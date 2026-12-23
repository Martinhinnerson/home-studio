import { expect, test } from 'bun:test';
import { chatMarks } from '../src/app/chat-marks.ts';

test('bold, code and headings become runs; everything else stays text', () => {
  expect(chatMarks('## Kitchen\nIt is **18.4 m²**, id `kitchen`.\n- <b>x</b> 2 * 3 ** 2')).toEqual([
    { tag: 'strong', text: 'Kitchen' }, { text: '\nIt is ' }, { tag: 'strong', text: '18.4 m²' }, { text: ', id ' },
    { tag: 'code', text: 'kitchen' }, { text: '.\n- <b>x</b> 2 * 3 ** 2' },
  ]);
  expect(chatMarks('half **an ans')).toEqual([{ text: 'half **an ans' }]);
});
