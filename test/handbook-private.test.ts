// #329: what is private stays out of the handbook, pictures carry no position, the cost schedule, private marks and
// Swedish. Everything private here is made up and carries a marker the output is searched for.
import { beforeAll, expect, test } from 'bun:test';
import { cpSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { runHandbook } from '../src/cli/handbook.ts';
import { handbookBundle, type BundleInput } from '../src/app/handbook-logic.ts';
import { SECTION_IDS } from '../src/export/handbook.ts';
import { loadHouse, HouseDocument } from '../src/core/index.ts';
import { parseRecords } from '../src/core/records.ts';
import { stageCommands } from '../src/app/commands.ts';
import { encodeJpeg } from '../src/io/jpeg-encode.ts';
import { cleanImage, jpegOrientation } from '../src/io/picture-clean.ts';
import { recodePicture } from '../src/cli/picture-recode.ts';

const FIXTURE = join(import.meta.dir, 'fixtures/handbook/Fiction.hstudio');

/** A JPEG as a phone writes one: Exif with a turn and a position (here a marker), then a comment. */
function phonePhoto(width: number, height: number): Uint8Array {
  const px = new Uint8Array(width * height * 4).map((_, i) => (i % 4 === 3 ? 255 : (i >> 6) & 255));
  const plain = encodeJpeg(px, width, height), te = new TextEncoder();
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, ...te.encode('GPSMARK 59.1N 18.2E')];
  const seg = (m: number, body: number[]) => [0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  return new Uint8Array([...plain.subarray(0, 2), ...seg(0xe1, [...te.encode('Exif\0\0'), ...tiff]), ...seg(0xfe, [...te.encode('CAMMARK')]), ...plain.subarray(2)]);
}

// One short marker for every private place.
const PRIVATE = ['MKROOM', 'MKFLOOR', 'MKWALL', 'MKDOOR', 'MKTHING'];               // info.notes marked private
const OTHER = ['MKPUBNOTE', 'MKITEM', 'MKHIST', 'MKSERIAL', 'MKRNOTE', 'MKSHOP', 'MKSPARE', 'MKSERVICE', 'MKPRIVFILE'];
const PRICES = ['ZZK', '7777.00'];
const NEVER = ['GPSMARK', 'CAMMARK'];

function project(): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'hs-handbook-private-')), 'Fiction.hstudio');
  cpSync(FIXTURE, dir, { recursive: true });
  const doc = HouseDocument.parse(readFileSync(join(dir, 'house.yaml'), 'utf8'));
  const note = (path: (string | number)[], text: string, secret: boolean) => doc.set([...path, 'info'], secret ? { notes: text, private: true } : { notes: text });
  note(['floors', 0], 'MKFLOOR', true);
  note(['floors', 0, 'rooms', 1], 'MKROOM', true);
  note(['floors', 0, 'walls', 0], 'MKWALL', true);
  note(['floors', 0, 'walls', 0, 'openings', 0], 'MKDOOR', true);
  note(['floors', 0, 'devices', 1], 'MKTHING', true);
  note(['floors', 0, 'rooms', 0], 'MKPUBNOTE', false);
  doc.set(['floors', 0, 'devices', 0, '_note'], 'MKITEM');
  doc.set(['floors', 0, 'lamps', 0, 'installs', 1, 'note'], 'MKHIST');
  doc.set(['floors', 0, 'devices', 0, '_photo'], 'assets/photos/phone.jpg');
  doc.set(['floors', 0, 'devices', 1, '_photo'], 'assets/photos/gone.jpg');
  doc.set(['prices', 'currency'], 'ZZK');
  doc.set(['prices', 'items'], { box: { price: 7777 } });
  writeFileSync(join(dir, 'house.yaml'), doc.toString());
  writeFileSync(join(dir, 'assets/photos/phone.jpg'), phonePhoto(2000, 1000));
  writeFileSync(join(dir, 'private/records.yaml'), `records:
  boiler:
    model: HeatBox 3000
    serial: MKSERIAL
    notes: MKRNOTE
    purchase: {shop: MKSHOP}
    spares: [MKSPARE]
    service: [{date: 2029-03-04, note: MKSERVICE}]
    manuals: [private/MKPRIVFILE.pdf]
`);
  writeFileSync(join(dir, 'private/MKPRIVFILE.pdf'), 'MKPRIVFILE');
  return dir;
}

/** Every entry of a zip, inflated, with its name. */
function unzip(b: Uint8Array): Map<string, Buffer> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), out = new Map<string, Buffer>();
  let p = dv.getUint32(b.length - 6, true);
  for (let i = dv.getUint16(b.length - 12, true); i > 0; i--) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), n = dv.getUint16(p + 28, true), at = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + n));
    const data = b.subarray(at + 30 + dv.getUint16(at + 26, true) + dv.getUint16(at + 28, true));
    out.set(name, method ? inflateRawSync(data.subarray(0, size)) : Buffer.from(data.subarray(0, size)));
    p += 46 + n + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return out;
}
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; });

let dir = '';
/** The command's two formats as text (names of files included), and what it printed. */
async function command(...args: string[]): Promise<{ web: string; pdf: string; said: string }> {
  const out = mkdtempSync(join(tmpdir(), 'hs-hb-out-')), lines: string[] = [], log = console.log;
  console.log = (s: string) => { lines.push(s); };
  try { expect(await runHandbook([dir, '-o', join(out, 'web'), '--pdf', join(out, 'h.pdf'), '--date', '2026-12-25', ...args])).toBe(0); }
  finally { console.log = log; }
  return { web: files(join(out, 'web')).map((p) => `${p.slice(out.length)}\n${readFileSync(p, 'latin1')}`).join('\n'), pdf: readFileSync(join(out, 'h.pdf'), 'latin1'), said: lines.join('\n') };
}

/** The editor's two formats of the same project. */
async function editor(over: Partial<BundleInput>): Promise<{ web: string; pdf: string }> {
  const loaded = loadHouse(readFileSync(join(dir, 'house.yaml'), 'utf8'), { dir, lenient: true });
  const base: Omit<BundleInput, 'format'> = {
    house: loaded.house, raw: loaded.document.raw(), sections: SECTION_IDS, date: '2026-12-25', copy: 'contractor',
    records: parseRecords(readFileSync(join(dir, 'private/records.yaml'), 'utf8')).records, recode: recodePicture,
    readFile: async (p) => new Uint8Array(readFileSync(join(dir, p))), ...over,
  };
  const web = await handbookBundle({ ...base, format: 'html' }), pdf = await handbookBundle({ ...base, format: 'pdf' });
  return { web: [...unzip(web.bytes)].map(([n, d]) => `${n}\n${d.toString('latin1')}`).join('\n'), pdf: Buffer.from(pdf.bytes).toString('latin1') };
}

const found = (text: string, markers: string[]) => markers.filter((m) => text.includes(m));

beforeAll(() => { dir = project(); });

test('nothing private, no price and no camera data reaches a contractor copy, in either format', async () => {
  for (const got of [await command('--copy', 'contractor'), await editor({ includePrivate: true })]) {
    for (const text of [got.web, got.pdf]) expect(found(text, [...PRIVATE, ...OTHER, ...PRICES, ...NEVER])).toEqual([]);
  }
}, 60000);

test('the owner copy has the notes but not the private ones, unless asked; then every marker is there (so the search means something)', async () => {
  const plain = await command();
  for (const text of [plain.web, plain.pdf]) {
    expect(found(text, ['MKPUBNOTE', 'MKITEM', 'MKHIST', 'ZZK'])).toEqual(['MKPUBNOTE', 'MKITEM', 'MKHIST', 'ZZK']);
    expect(found(text, [...PRIVATE, 'MKSERIAL', 'MKRNOTE', ...NEVER])).toEqual([]);
  }
  const all = await command('--include-private');
  for (const text of [all.web, all.pdf]) {
    expect(found(text, [...PRIVATE, 'MKPUBNOTE', 'MKITEM', 'MKHIST', 'MKSERIAL', 'MKRNOTE', 'MKSERVICE', 'MKSPARE'])).toHaveLength(12);
    expect(found(text, NEVER)).toEqual([]);
  }
  const fromEditor = await editor({ copy: 'owner' });
  for (const text of [fromEditor.web, fromEditor.pdf]) expect(found(text, [...PRIVATE, ...NEVER])).toEqual([]);
}, 90000);

test('a private element hides its note, its own note keys and its install notes, not the thing', async () => {
  const d = HouseDocument.parse(readFileSync(join(dir, 'house.yaml'), 'utf8'));
  d.set(['floors', 0, 'devices', 0, 'info'], { private: true });
  d.set(['floors', 0, 'lamps', 0, 'info'], { private: true });
  const loaded = loadHouse(d.toString(), { dir, lenient: true });
  const got = await editor({ copy: 'owner', house: loaded.house, raw: loaded.document.raw() });
  expect(found(got.web, ['MKITEM', 'MKHIST'])).toEqual([]);
  expect(got.web).toContain('Boiler');
});

test('pictures: scaled, upright, as JPEG in the PDF; without position in the web pages; one that is missing is named', async () => {
  const photo = phonePhoto(2000, 1000);
  const pic = await recodePicture(photo);
  expect([pic.width, pic.height]).toEqual([800, 1600]);             // turned as the camera said, longest side 1600
  expect(jpegOrientation(pic.jpeg)).toBe(1);
  const clean = cleanImage(photo, { keepTurn: true })!;
  expect(jpegOrientation(clean.bytes)).toBe(6);                     // the turn stays, the position does not
  expect(Buffer.from(clean.bytes).toString('latin1')).not.toMatch(/GPSMARK|CAMMARK/);

  const got = await command();
  expect(got.pdf).toContain('/Width 800 /Height 1600 /ColorSpace /DeviceRGB');
  const [, w, h] = got.pdf.match(/q (\S+) 0 0 -(\S+) \S+ \S+ cm \/Im\d Do Q/)!;
  expect(Number(h) / Number(w)).toBeGreaterThan(0.4);
  const placed = [...got.pdf.matchAll(/q (\S+) 0 0 -(\S+) \S+ \S+ cm \/(Im\d) Do Q/g)];
  const sizes = new Map([...got.pdf.matchAll(/\/Width (\d+) \/Height (\d+)/g)].map((m, i) => [i, Number(m[1]) / Number(m[2])]));
  placed.forEach((m, i) => expect(Number(m[1]) / Number(m[2])).toBeCloseTo(sizes.get(i)!, 2));   // never stretched
  expect(got.pdf).toContain('Pictures that could not be included');
  expect(got.pdf).toContain('outside the house');
  expect(got.said).toContain('picture not included');
  expect(got.web).toContain('Pictures that could not be included');
}, 60000);

test('a file that is no picture is said, not put in', async () => {
  const d = HouseDocument.parse(readFileSync(join(dir, 'house.yaml'), 'utf8'));
  d.set(['floors', 0, 'devices', 0, '_photo'], 'assets/manuals/boiler.pdf.jpg');
  writeFileSync(join(dir, 'assets/manuals/boiler.pdf.jpg'), 'not a picture GPSMARK');
  const loaded = loadHouse(d.toString(), { dir, lenient: true });
  const got = await editor({ copy: 'owner', house: loaded.house, raw: loaded.document.raw() });
  for (const text of [got.web, got.pdf]) expect(text).toContain('Pictures that could not be included');
});

test('the cost schedule: from the house file’s prices, with what has none; in a contractor copy only when asked', async () => {
  const own = await command();
  expect(own.web).toContain('Costs per room');
  expect(own.web).toContain('What has no price');
  expect(own.web).toContain('no price written');
  const asked = await command('--copy', 'contractor', '--costs');
  for (const text of [asked.web, asked.pdf]) {
    expect(found(text, ['ZZK', 'Costs per room'])).toEqual(['ZZK', 'Costs per room']);
    expect(found(text, [...PRIVATE, ...OTHER, ...NEVER])).toEqual([]);
  }
  const d = HouseDocument.parse(readFileSync(join(dir, 'house.yaml'), 'utf8'));
  d.remove(['prices']);
  const loaded = loadHouse(d.toString(), { dir, lenient: true });
  const none = await editor({ copy: 'owner', house: loaded.house, raw: loaded.document.raw(), sections: ['costs'] });
  expect(none.web).toContain('No price is made up');
  expect(none.web).not.toContain('Costs per room');
}, 60000);

test('Swedish, from the command and the editor', async () => {
  const got = await command('--lang', 'sv');
  const web = Buffer.from(got.web, 'latin1').toString('utf8');
  for (const s of ['lang="sv"', 'Husets pärm', 'Rum och ytskikt', 'Kostnader per rum', 'Anteckningar', 'Ägarens kopia']) expect(web).toContain(s);
  for (const s of ['Rooms and finishes', 'Costs per room', 'Nothing to list', 'Owner copy']) expect(web).not.toContain(s);
  const contractor = await editor({ lang: 'sv' });
  expect(Buffer.from(contractor.web, 'latin1').toString('utf8')).toContain('Utelämnat ur den här kopian');
  expect(await runHandbook([dir, '-o', join(tmpdir(), 'x'), '--lang', 'fi'])).toBe(1);
}, 60000);

test('note.set writes the note and the mark, and takes them away again', () => {
  const text = readFileSync(join(FIXTURE, 'house.yaml'), 'utf8');
  const set = stageCommands(text, [{ op: 'note.set', id: 'boiler', text: 'Bleed it in autumn', private: true }, { op: 'note.set', id: 'living', floor: 'ground', private: true }]);
  const raw = set.document.raw() as any;
  expect(raw.floors[0].devices[0].info).toEqual({ notes: 'Bleed it in autumn', private: true });
  expect(raw.floors[0].rooms[0].info.private).toBe(true);
  const back = stageCommands(set.document.toString(), [{ op: 'note.set', id: 'boiler', text: null, private: false }]);
  expect((back.document.raw() as any).floors[0].devices[0].info).toBeUndefined();
  expect(() => stageCommands(text, [{ op: 'note.set', id: 'nothing-there', private: true }])).toThrow(/nothing with the id/);
});
