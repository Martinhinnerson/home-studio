// #631: the shared read-only view. What goes in is an allow-list: a house stuffed with marked private values is shared
// and every byte of the output (the model's JSON chunk and the decoded model included) is searched for them.
import { afterAll, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { runShare } from '../src/cli/share.ts';
import { folderFiles, scriptJson, shareFileName, singleFile, SHARE_MARK } from '../src/share/files.ts';
import { shareModel, shareReader } from '../src/share/model.ts';
import { loadHouse } from '../src/core/index.ts';
import { glbJson } from '../src/viewer/contract.ts';
import { sha256 } from '../src/core/sha256.ts';

const root = join(import.meta.dir, '..');
const temp = mkdtempSync(join(tmpdir(), 'hs-share-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
const library = (p: string) => new Uint8Array(readFileSync(join(root, 'library', p.slice('library:'.length))));

// ------------------------------------------------------------------ a house full of secrets
const secrets = new Set<string>();
const secret = (s: string) => { secrets.add(s); return s; };
let n = 0;
const mark = (what: string) => secret(`zzsecret_${what}_${++n}`);

function stuffed(dir: string): string {
  cpSync(join(root, 'examples/small-villa'), dir, { recursive: true });
  const h = parse(readFileSync(join(dir, 'house.yaml'), 'utf8').replaceAll('building: Garage', 'building: zzsecret_shed'));
  secrets.add('zzsecret_shed');
  const walk = (v: any) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      if (['entity', 'remaining', 'status', 'presence', 'lock', 'alert'].includes(k) && typeof x === 'string' && x.includes('.')) v[k] = secret(`${x.split('.')[0]}.${mark('entity')}`);
      else if (k === 'alert_text') v[k] = mark('alert');
      else walk(x);
    }
    // names of things and doors (floors and rooms are shown, and set apart below)
    if (typeof v.name === 'string' && (v.type || v.entity || v.hinge)) v.name = mark('name');
  };
  walk(h.floors); walk(h.site.outdoor); walk(h.grid);
  for (const it of [h.site.outdoor, ...h.floors.flatMap((f: any) => [f.furniture, f.devices, f.lamps])].flat().filter(Boolean)) it.note = mark('note');
  Object.assign(h.site, { geo: { lat: 59.123456, lon: 17.654321, north_deg: 12 }, latitude: 59.234567, longitude: 17.765432, context: 'zzsecret_neighbours.geojson' });
  secrets.add('59.123456').add('17.654321').add('59.234567').add('17.765432').add('zzsecret_neighbours');
  writeFileSync(join(dir, 'zzsecret_neighbours.geojson'), JSON.stringify({ type: 'FeatureCollection', features: [] }));
  h._address = mark('address');
  h._note = mark('housenote');
  h.car = { name: mark('carname'), floor: h.floors[0].id };
  for (const [id, m] of Object.entries(h.materials ?? {}) as [string, any][]) m.name = mark('material');
  h.floors[0].underlay = { image: secret('zzsecret_scan.png'), width: 10 };
  writeFileSync(join(dir, 'zzsecret_scan.png'), 'zzsecret_pixels');
  secrets.add('zzsecret_pixels');
  h.floors[0].buildup = [{ name: mark('layer'), thickness: 0.02, material: 'concrete' }];
  h.floors[0].devices.push({ type: 'camera', entity: `camera.${mark('cam')}`, at: [1, 1], z: 2 });
  h.views = [{ id: mark('viewid'), name: 'Shown view </script>"', floor: h.floors[0].id, layers: ['lighting', 'problems'], camera: { position: [-10, -10, 8], target: [4, 4, 1] } }];
  writeFileSync(join(dir, 'house.yaml'), stringify(h));
  writeFileSync(join(dir, 'house.records.yaml'), `records:\n  x1:\n    model: ${mark('record')}\n    serial: ${mark('serial')}\n`);
  mkdirSync(join(dir, 'private'), { recursive: true });
  writeFileSync(join(dir, 'private/records.yaml'), `records:\n  x2:\n    model: ${mark('private')}\n`);
  return join(dir, 'house.yaml');
}

/** Every text in the output: the files, and what is carried encoded inside them, decoded. */
function everything(files: string[]): { text: string; glb: Uint8Array } {
  let text = '', glb = new Uint8Array();
  for (const f of files) {
    const s = readFileSync(f, 'utf8');
    text += s + '\n';
    const m = /(?:"|\\u0022)?glb(?:"|\\u0022)?:"([A-Za-z0-9+/=]+)"/.exec(s);
    if (m) { glb = new Uint8Array(Buffer.from(m[1]!, 'base64')); text += Buffer.from(glb).toString('latin1') + Buffer.from(glb).toString('utf16le'); }
  }
  return { text, glb };
}

test('nothing private is in either form, decoded model included', async () => {
  const house = stuffed(join(temp, 'stuffed'));
  const lines: string[] = [], log = console.log;
  console.log = (s: string) => lines.push(s);
  try {
    expect(await runShare([house, '--out', join(temp, 'one/view.html'), '--single-file'])).toBe(0);
    expect(await runShare([house, '--out', join(temp, 'folder')])).toBe(0);
  } finally { console.log = log; }
  expect(lines.join('\n')).toContain('left out: inventory records; notes; Home Assistant');
  expect(lines.join('\n')).toContain('removed 1 camera');

  for (const files of [[join(temp, 'one/view.html')], readdirSync(join(temp, 'folder')).map((f) => join(temp, 'folder', f))]) {
    const { text, glb } = everything(files);
    expect(glb.length).toBeGreaterThan(100000);
    expect([...secrets].filter((s) => text.includes(s))).toEqual([]);
    expect(text.toLowerCase()).not.toContain('zzsecret');
    expect(text).not.toContain(temp);
    expect(text).not.toContain(process.env.HOME!);
    // no entity id of any domain in the model's JSON chunk, and no key that would carry one
    const json = JSON.stringify(glbJson(glb));
    expect(json).not.toMatch(/\b(light|switch|sensor|binary_sensor|climate|media_player|cover|lock|camera|person|device_tracker)\.[a-z]/);
    expect(json).not.toMatch(/entity|"src"|"uid"|latitude|presence|alert/);
  }
  const data = JSON.parse(readFileSync(join(temp, 'one/view.html'), 'utf8').match(/id="share-data">(.*?)<\/script>/)![1]!);
  expect(data.twin.lamps).toEqual([]);
  expect(Object.keys(data.twin.site).sort()).not.toContain('geo');
  expect(data.views).toEqual([{ id: 'v1', name: 'Shown view </script>"', floor: 'f1', camera: { position: [-10, -10, 8], target: [4, 4, 1] } }]);
}, 120000);

test('a name that would end a script stays text, and only the page\'s own code may run', async () => {
  expect(scriptJson({ a: '</script><!--&\u2028' })).not.toMatch(/[<>&\u2028]/);
  expect(JSON.parse(scriptJson({ a: '</script>"\'' }))).toEqual({ a: '</script>"\'' });

  const src = readFileSync(join(root, 'examples/small-villa/house.yaml'), 'utf8');
  const { house } = loadHouse(src, { dir: join(root, 'examples/small-villa'), lenient: true });
  const model = await shareModel(house, { readFile: async (p) => library(p), name: '</script><img src=x onerror=alert(1)>"\'' });
  const runtime = 'const a="</script>",b="<!--";';
  const html = singleFile(model, runtime);
  expect(html).not.toContain('<img src=x');
  expect(html.match(/<\/script>/g)!.length).toBe(2);
  expect(html).toContain('<title>&#60;/script&#62;');
  const js = html.match(/<script>([\s\S]*?)<\/script>/)![1]!;
  expect(html).toContain(`script-src 'sha256-${Buffer.from(sha256(new TextEncoder().encode(js))).toString('base64')}';`);
  expect(html).toContain("default-src 'none'");
  expect(html).toContain(SHARE_MARK);
  const folder = folderFiles(model, runtime);
  expect([...folder.keys()]).toEqual(['index.html', 'house.js', 'share.js']);
  expect(folder.get('index.html')).not.toContain('<img src=x');
  expect(folder.get('house.js')).not.toContain('<');
  expect(shareFileName('a/b: "c"')).toBe('a-b- -c--view.html');
  expect(shareFileName('..')).toBe('house-view.html');
}, 60000);

test('nothing that share did not write is written over', async () => {
  const house = join(root, 'examples/small-villa/house.yaml');
  const busy = join(temp, 'busy');
  mkdirSync(busy);
  writeFileSync(join(busy, 'index.html'), '<p>mine</p>');
  writeFileSync(join(temp, 'mine.html'), '<p>mine</p>');
  const errors: string[] = [], err = console.error, log = console.log;
  console.error = (s: string) => errors.push(s);
  console.log = () => {};
  try {
    expect(await runShare([house, '--out', busy])).toBe(2);
    expect(await runShare([house, '--out', join(temp, 'mine.html'), '--single-file'])).toBe(2);
    expect(await runShare([house])).toBe(1);
    // an earlier share may be written again, and other files in it stay
    expect(await runShare([house, '--out', join(temp, 'again')])).toBe(0);
    writeFileSync(join(temp, 'again/keep.txt'), 'kept');
    expect(await runShare([house, '--out', join(temp, 'again')])).toBe(0);
    // a folder, for one file: named after the house
    expect(await runShare([house, '--out', busy, '--single-file'])).toBe(0);
  } finally { console.error = err; console.log = log; }
  expect(readFileSync(join(busy, 'index.html'), 'utf8')).toBe('<p>mine</p>');
  expect(readFileSync(join(temp, 'mine.html'), 'utf8')).toBe('<p>mine</p>');
  expect(existsSync(join(busy, 'Small villa-view.html'))).toBe(true);
  expect(readFileSync(join(temp, 'again/keep.txt'), 'utf8')).toBe('kept');
  expect(errors.join('\n')).toContain('is not empty');
}, 120000);

test('a private model file is never read, by the command or the editor', async () => {
  const read: string[] = [];
  const reader = shareReader(async (p) => { read.push(p); return new Uint8Array(); }, async (p) => { read.push('library:' + p); return new Uint8Array(); });
  for (const p of ['private/chair.glb', '../chair.glb', '/etc/passwd', 'history/a.glb']) await expect(reader(p)).rejects.toThrow();
  await reader('models/chair.glb');
  await reader('library:kenney/x.glb');
  expect(read).toEqual(['models/chair.glb', 'library:library:kenney/x.glb']);
  // the command refuses the whole share, whether the house is a project folder or a loose file
  const dir = join(temp, 'private-model');
  mkdirSync(join(dir, 'private'), { recursive: true });
  cpSync(join(root, 'library/kenney/loungeDesignSofa.glb'), join(dir, 'private/chair.glb'));
  writeFileSync(join(dir, 'house.yaml'), readFileSync(join(root, 'examples/small-villa/house.yaml'), 'utf8').replace('model: lampRoundFloor', 'model: private/chair.glb'));
  const errors: string[] = [], err = console.error;
  console.error = (m: string) => errors.push(m);
  try { expect(await runShare([join(dir, 'house.yaml'), '--out', join(temp, 'private-out')])).toBe(2); } finally { console.error = err; }
  expect(errors.join('\n')).toContain('private');
  expect(existsSync(join(temp, 'private-out'))).toBe(false);
});
