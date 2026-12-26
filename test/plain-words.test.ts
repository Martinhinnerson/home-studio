// The language a new browser gets (#701), type words as they are read (#706) and when a room names its Home Assistant
// area (#707); what is said about a file that cannot be opened (#703).
import { expect, test } from 'bun:test';
import { fileProblem, FileRefused, houseProblem, Told } from '../src/app/file-problem.ts';
import { ArchiveError } from '../src/io/archive.ts';
import { pickLanguage } from '../src/app/i18n.ts';
import { featureWord, itemWord } from '../src/app/words.ts';
import { houseBindsHa } from '../src/app/ha-line.ts';
import { words as SV } from '../src/app/lang/sv.ts';
import { FEATURE_TYPES } from '../src/core/site-features.ts';
import { ITEM_TYPES } from '../src/core/ops/item.ts';

test('with nothing chosen the first language of the browser decides', () => {
  expect(pickLanguage(null, ['sv-SE', 'en-US'])).toBe('sv');
  expect(pickLanguage(null, ['sv'])).toBe('sv');
  expect(pickLanguage(null, ['en-US', 'sv-SE'])).toBe('en');
  expect(pickLanguage(null, ['svg'])).toBe('en');
  expect(pickLanguage(null, [])).toBe('en');
});

test('a stored choice wins over the browser', () => {
  expect(pickLanguage('en', ['sv-SE'])).toBe('en');
  expect(pickLanguage('sv', ['en-US'])).toBe('sv');
});

test('every type of the file reads as words that have Swedish', () => {
  for (const type of ITEM_TYPES) expect([type, !!SV[itemWord(type)]]).toEqual([type, true]);
  for (const type of Object.keys(FEATURE_TYPES)) expect([type, !!SV[featureWord(type)]]).toEqual([type, true]);
  expect(itemWord('round_table')).toBe('Round table');
  expect(featureWord('bed')).toBe('Flower bed');
  expect(itemWord('bed')).toBe('Bed');
  expect(itemWord('lawn_chair')).toBe('Lawn chair');      // a type of the person's own stays theirs
});

test('a house with no Home Assistant binding has none to speak of', () => {
  const house = (room: object, furniture: object[] = []) => ({ floors: [{ rooms: [room], furniture }] });
  expect(houseBindsHa(house({ name: 'Hall' }))).toBe(false);
  expect(houseBindsHa(house({ name: 'Hall', area: 'hall' }))).toBe(true);
  expect(houseBindsHa(house({ name: 'Hall' }, [{ type: 'tv', entity: 'media_player.tv' }]))).toBe(true);
  expect(houseBindsHa({})).toBe(false);
});

// #703: a file that cannot be opened is said in plain sentences; a reader's own words are only the small print
test('a damaged archive and a house that cannot be built keep the technical line apart', () => {
  const zip = fileProblem('old.hstudio', new ArchiveError('not a .hstudio archive (no zip directory)'));
  expect(zip.text[0]).toStartWith('old.hstudio cannot be read as a project archive');
  expect(zip.text).toHaveLength(2);
  expect(zip.detail).toContain('no zip directory');
  expect(zip.text.join(' ')).not.toContain('zip directory');
  expect(fileProblem('new.hstudio', new ArchiveError('archive version 9 is newer than this editor reads (1): update home-studio')).text[0]).toContain('newer version');
  const floors = houseProblem('house.yaml', 'the house needs at least one floor');
  expect(floors.text[0]).toBe('house.yaml has no floor. A house needs at least one.');
  expect(floors.detail).toBe('the house needs at least one floor');
  expect(fileProblem('', new Error('boom'))).toEqual({ text: ['The file could not be opened.', 'Try again, or pick another file.'], detail: 'boom' });
});

test('a reader that knows why is quoted in its own translated words', () => {
  const p = fileProblem('a.lhzd', new FileRefused('a.lhzd', 'This is not a project.', 'Save it again.', 'no zip directory'));
  expect(p).toEqual({ text: ['a.lhzd: This is not a project.', 'Save it again.'], detail: 'no zip directory' });
});

test('a sentence that is already in the editor language stays the sentence, and a file the error names is used', () => {
  expect(fileProblem('', new Told('newer was made with a newer Home Studio.'))).toEqual({ text: ['newer was made with a newer Home Studio.'] });
  const broken = Object.assign(new ArchiveError('damaged zip directory'), { fileName: 'bad.hstudio' });
  expect(fileProblem('', broken).text[0]).toStartWith('bad.hstudio cannot be read');
});
