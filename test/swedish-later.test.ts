// The Swedish texts are a file of their own (#910): the English page starts without them, search and names in both
// languages work once they are here, and index.html picks the language as the editor does.
// What the built pages fetch is checked in offline-site.test.ts.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pickLanguage } from '../src/app/lang/choose.ts';

const root = join(import.meta.dir, '..');

test('index.html hides the page for exactly those who start in Swedish', () => {
  const html = readFileSync(join(root, 'src/app/index.html'), 'utf8'), script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;
  const run = new Function('localStorage', 'navigator', 'document', script);
  for (const stored of [null, 'sv', 'en', '']) for (const languages of [['sv'], ['sv-SE', 'en'], ['en', 'sv'], ['svx'], ['SV-fi'], []]) {
    const d = { lang: 'en', dataset: {} as Record<string, string> };
    run({ getItem: () => stored }, { languages }, { documentElement: d });
    const sv = pickLanguage(stored, languages) === 'sv';
    expect([stored, languages, d.lang, 'wordless' in d.dataset]).toEqual([stored, languages, sv ? 'sv' : 'en', sv]);
  }
  const d = { lang: 'en', dataset: {} };
  run({ getItem() { throw new Error('blocked'); } }, { languages: ['sv'] }, { documentElement: d });
  expect(d.lang).toBe('sv');
});

/** Runs as a page sees the modules: `#swedish` is empty there until it is fetched. */
function asPage(code: string): any {
  const r = Bun.spawnSync([process.execPath, '--conditions=browser', '-e', code], { cwd: root });
  if (r.exitCode) throw new Error(r.stderr.toString());
  return JSON.parse(r.stdout.toString());
}

test('in the English editor Swedish names are found as soon as the words are here', () => {
  expect(asPage(`
    const { haveSwedish, loadSwedish, swedishComing } = await import('./src/app/lang/pack.ts');
    const { searchCatalogue } = await import('./src/app/catalogue.ts');
    const { searchMaterials, materialEntries } = await import('./src/app/materials-library.ts');
    const { genericName } = await import('./src/app/replace-name.ts');
    const look = () => [haveSwedish(), searchCatalogue('fåtölj').length > 0, searchMaterials(materialEntries({}), 'fiskbensparkett').length > 0, genericName('Fåtölj 2')?.lang ?? null];
    const before = look(), told = [], who = {};
    const waits = [swedishComing(who, () => told.push('first')), swedishComing(who, () => told.push('latest')), swedishComing({}, () => told.push('other'))];
    await loadSwedish();
    await new Promise((r) => setTimeout(r, 0));
    console.log(JSON.stringify({ before, waits, told, after: look(), again: swedishComing(who, () => {}) }));
  `)).toEqual({ before: [false, false, false, null], waits: [true, true, true], told: ['latest', 'other'], after: [true, true, true, 'sv'], again: false });
});

test('the command line and the tests have the words at once', async () => {
  const { haveSwedish } = await import('../src/app/lang/pack.ts');
  expect(haveSwedish()).toBe(true);
});
