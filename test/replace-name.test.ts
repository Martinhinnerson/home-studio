// The name a replaced piece gets (#728): generic names take the new piece's word, chosen ones stay.
import { describe, expect, test } from 'bun:test';
import { genericName, pieceWord, replaceNames, type Lang } from '../src/app/replace-name.ts';

const ROOMS = [{ name: 'Bedroom' }, { name: 'Bedroom 2' }, { name: 'Living room' }, { name: 'Sovrum' }, { name: 'Sovrum 2' }, { key: 'hall' }];
const house = (furniture: any[], lamps: any[] = []) => ({ floors: [{ id: 'g', rooms: ROOMS, furniture, lamps }] });
/** The first piece is replaced by a `word`; the rest stand beside it. null: the name stays. */
const one = (name: string | undefined, word: string, lang: Lang = 'en', others: string[] = [], lamps: any[] = []) => {
  const raw = house([{ name }, ...others.map((n) => ({ name: n }))], lamps);
  return replaceNames(raw, [{ id: 'a', path: ['floors', 0, 'furniture', 0], item: raw.floors[0]!.furniture[0] }], pieceWord(word), lang).get('a') ?? null;
};

describe('the name of a replaced piece', () => {
  test.each([
    // English
    ['Chair', 'Bed', 'Bed'], ['chair 3', 'Bed', 'Bed'], ['Dining chair 2', 'Bed', 'Bed'], ['Sofa bed', 'Armchair', 'Armchair'],
    ['Wooden chair', 'Bed', 'Bed'], ['Armchair, oak and upholstery', 'Sofa', 'Sofa'], ['Small plant 1', 'TV', 'TV'],
    ['Round table', 'Desk', 'Desk'], ['Cottage chair 2', 'Sofa', 'Sofa'], ['Box 1', 'Desk', 'Desk'],
    // Swedish stays Swedish, whatever the editor is in
    ['Stol 3', 'Bed', 'Säng'], ['Matstol 2', 'Sofa', 'Soffa'], ['Bäddsoffa', 'Desk', 'Skrivbord'], ['Trästol', 'Bed', 'Säng'],
    // with a room
    ['Bedroom wardrobe', 'Bed', 'Bedroom bed'], ['Bedroom 2 wardrobe 2', 'Desk', 'Bedroom 2 desk'], ['Living room rug', 'TV', 'Living room TV'],
    ['Garderob i sovrum', 'Bed', 'Säng i sovrum'], ['Soffa i Sovrum 2', 'Desk', 'Skrivbord i Sovrum 2'], ['Hall wardrobe', 'Desk', 'Hall desk'],
    // chosen by a person, or in doubt
    ["Grandma's chair", 'Bed', null], ['Emmas stol', 'Bed', null], ['Soffan', 'Armchair', null], ['Our sofa', 'Bed', null],
    ['Chair by the window', 'Bed', null], ['Office wardrobe', 'Bed', null], ['Garderob i hallen', 'Bed', null], ['Stol A', 'Bed', null],
    // a model's long name cannot go cleanly beside a room
    ['Bedroom wardrobe', 'Armchair, oak and upholstery', null],
    // it says it already
    ['Chair 2', 'Chair', null], ['Stol 2', 'Chair', null], [undefined, 'Bed', null],
  ] as [string | undefined, string, string | null][])('%s → %s', (name, word, expected) => {
    expect(one(name, word)).toBe(expected);
  });

  test('a word the same in both languages takes the editor\'s', () => {
    expect([one('TV', 'Bed', 'sv'), one('Piano 1', 'Bed', 'en')]).toEqual(['Säng', 'Bed']);
    expect(genericName('TV')!.lang).toBeNull();
  });
  test('a taken word is numbered from 1, past the numbers in use', () => {
    expect(one('Chair', 'Bed', 'en', ['Bed 1'])).toBe('Bed 2');
    expect(one('Chair', 'Bed', 'en', ['bed'])).toBe('Bed 1');
    expect(one('Stol 3', 'Bed', 'en', ['Säng 2'])).toBe('Säng 1');
    expect(one('Chair', 'Bed', 'en', ['Bed by the door'])).toBe('Bed');
  });
  test('a lamp model that shares its name with its light keeps it', () => {
    expect(one('Box', 'Desk', 'en', [], [{ name: 'Box', mesh: false }])).toBeNull();
    expect(one('Box', 'Desk', 'en', [], [{ name: 'Box' }])).toBe('Desk');
  });
  test('several at once get distinct names; a chosen one among them stays', () => {
    const raw = house([{ name: 'Chair 1' }, { name: "Emma's chair" }, { name: 'Chair 2' }, { name: 'Bed 1' }]);
    const pieces = [0, 1, 2].map((i) => ({ id: `p${i}`, path: ['floors', 0, 'furniture', i], item: raw.floors[0]!.furniture[i] }));
    expect([...replaceNames(raw, pieces, pieceWord('Bed'), 'en')]).toEqual([['p0', 'Bed 2'], ['p2', 'Bed 3']]);
  });
  test('a garden thing is numbered among the garden', () => {
    const raw = { floors: [], site: { outdoor: [{ name: 'Birch' }, { name: 'Tree' }] } };
    expect(replaceNames(raw, [{ id: 'b', path: ['site', 'outdoor', 0], item: raw.site.outdoor[0] }], pieceWord('Table'), 'en').get('b')).toBe('Table');
  });
});
