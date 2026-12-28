// #796: one name for each thing. Every text the editor shows is a key of sv.ts (test/app-i18n.test.ts sees to that),
// so the retired words of the word list in docs/ui-menus.md are looked for there, in both languages. The old words
// stay as search words (command-list.ts, house-search.ts), which are not texts the editor shows.
import { expect, test } from 'bun:test';
import { WORDS } from '../src/app/command-list.ts';
import { words } from '../src/app/lang/sv.ts';

/** Where an old word is right. It is cut out before the looking. */
const ALLOWED_EN = [
  /\bSite plan\b/g,                   // the architect's name for the sheet
  /\bon site\b/g,                     // a measurement checked where the building stands
  /\bsite\.(geo|datum)\b/g,           // keys of the house file
  /\bother sites\b/g,                 // websites
];
const RETIRED_EN: [RegExp, string][] = [
  [/\bsites?\b/i, 'Whole plot (the level) or plot (the land)'],
  [/surroundings/i, 'Garden and floors below, or Around it'],
  [/realistic/i, 'Sun, shadows and lamps'],
  [/\bDrawing (view|on|off)\b/, 'Drawn plan'],
  [/\bFind (in|things)\b/i, 'Search'],
  [/3D rendering|render quality|rendered one/i, 'Live (Render is for pictures, #823)'],
  // #828: Render as the name of the live-states mode. The word stays free for pictures (#823), so only the old phrasings are looked for; "Render a picture" is #823's.
  [/^Render[:\s](?!a picture)|\b(in|of|leave|or|than|Shown in) Render\b|\bRender('s|\s+(floors|needs|also|panel|mode|view))/, 'Live (Render is for pictures, #823)'],
];
const RETIRED_SV: [RegExp, string][] = [
  [/ytterområd|omgivning/i, 'Trädgård och våningar under, eller Runt omkring'],
  [/realistisk|verklighetstrogen/i, 'Sol, skuggor och lampor'],
  [/tomtläge|tomtnivå/i, 'Hela tomten'],
  [/3D-rendering|renderingskvalitet/i, 'Live (Rendering är för bilder, #823)'],
  [/(^|\s)(i|av|från|Samma val som i) Rendering(en)?\b|^Rendering\b|\bi renderingen|Våningar i renderingen|Rendering (kräver|hänger)/, 'Live (Rendering är för bilder, #823)'],
];
/** Texts about a unit of measure, where Swedish says Måttenhet: Enhet is a device (or the computer). */
const UNIT = /\bunits?\b/i;
const OTHER_UNIT = new Set(['Unit of time']);      // Tidsenhet

const plain = (s: string) => ALLOWED_EN.reduce((a, re) => a.replace(re, ''), s.split('|')[0]!);

test('no English text uses a retired word', () => {
  expect(Object.keys(words).flatMap((k) => RETIRED_EN.filter(([re]) => re.test(plain(k))).map(([, say]) => `${JSON.stringify(k)}: say ${say}`))).toEqual([]);
});

test('no Swedish text uses a retired word', () => {
  expect(Object.values(words).flatMap((v) => RETIRED_SV.filter(([re]) => re.test(v)).map(([, say]) => `${JSON.stringify(v)}: säg ${say}`))).toEqual([]);
});

test('a unit of measure is Måttenhet, never Enhet', () => {
  const wrong = Object.entries(words).filter(([k, v]) => UNIT.test(k) && !OTHER_UNIT.has(k) && /(?<![a-zåäö])enhet(en|er|erna)?(?![a-zåäö])/i.test(v));
  expect(wrong.map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`)).toEqual([]);
});

test('the old words still find the thing', () => {
  for (const [id, old] of [['site', ['site']], ['surroundings', ['surroundings', 'ytterområde']], ['realistic', ['realistic', 'realistisk']], ['drawing', ['drawing']]] as const) {
    for (const w of old) expect(WORDS[id]!.split('|')).toContain(w);
  }
});
