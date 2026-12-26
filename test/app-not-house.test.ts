// #690: "Open file…" says what a file is when it is no house, before anything is replaced.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { notHouse, notHouseWords } from '../src/app/not-house.ts';

const house = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');

test('a house file is let through, also a small one', () => {
  expect(notHouse('house.yaml', house)).toBeNull();
  expect(notHouse('cabin.yml', 'house: Cabin\nfloors:\n  - {id: ground, z: 0}\n')).toBeNull();
});

test('a PDF, a picture and a zip are named for what they are, by name or by content', () => {
  expect(notHouse('plan.pdf', 'anything')?.kind).toBe('pdf');
  expect(notHouse('plan.yaml', '%PDF-1.4\n')?.kind).toBe('pdf');
  expect(notHouse('foto.JPG', '\uFFFD\uFFFD\uFFFD\uFFFD\0\u0010JFIF')?.kind).toBe('picture');
  expect(notHouse('house.yaml', '\uFFFDPNG\r\n')?.kind).toBe('picture');
  expect(notHouse('villa.hstudio', 'PK\u0003\u0004')?.kind).toBe('archive');
  expect(notHouse('house.yaml', 'PK\u0003\u0004\0\0')?.kind).toBe('archive');
});

test('other YAML, an empty file and a list are no house', () => {
  for (const text of ['', '  \n', 'shopping:\n  - milk\n', '- a\n- b\n', 'just words', 'house: Cabin\nfloors: []\n', 'a\0b'])
    expect(notHouse('notes.yaml', text)?.kind).toBe('other');
});

test('a house file with a mistake keeps the line it is on', () => {
  const why = notHouse('house.yaml', 'house: Cabin\nfloors: [oops\n  x: {');
  expect(why?.kind).toBe('broken');
  expect(why?.error).toMatch(/^line \d+: /);
  // the sentence gives the line; the parser's own words are the dialog's small print (#703)
  expect(notHouseWords('house.yaml', why!)[0]).toContain(`line ${/^line (\d+)/.exec(why!.error!)![1]}`);
  expect(notHouseWords('house.yaml', why!)[0]).not.toContain(why!.error!);
});

test('the words name the file and say nothing changed', () => {
  const words = notHouseWords('plan.pdf', { kind: 'pdf' });
  expect(words[0]).toMatch(/^plan\.pdf is a PDF/);
  expect(words).toHaveLength(2);
});
