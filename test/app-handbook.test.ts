// The editor's house handbook (#329): the logic behind File > House handbook, on the fictional fixture project.
import { beforeAll, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { handbookBundle, handbookFileName, leftOut, LEFT_OUT, type BundleInput } from '../src/app/handbook-logic.ts';
import { CONTRACTOR_RULES, SECTION_IDS } from '../src/export/handbook.ts';
import { loadHouse } from '../src/core/index.ts';
import { parseRecords } from '../src/core/records.ts';

const DIR = join(import.meta.dir, 'fixtures/handbook/Fiction.hstudio');
// made-up private facts, in every field a record keeps private
const EXTRA = `
  router:
    model: Nimbus 5
    serial: PRIVATE-SERIAL-0001
    notes: PRIVATE-NOTE-0002
    purchase: {date: 2030-01-02, shop: PRIVATE-SHOP-0003, price: 98765}
    warranty_until: 2033-09-09
    spares: [PRIVATE-SPARE-0004]
    service: [{date: 2029-03-04, note: PRIVATE-SERVICE-0005}]
    ha: {entity_id: sensor.private_marker}
`;
const MARKERS = ['PRIVATE-SERIAL-0001', 'PRIVATE-NOTE-0002', 'PRIVATE-SHOP-0003', '98765', '2033-09-09', 'PRIVATE-SPARE-0004', 'PRIVATE-SERVICE-0005', 'private_marker', 'SN-SECRET', 'CAM-SECRET', 'camera-manual', 'rating-plate'];

let base: Omit<BundleInput, 'copy' | 'format'>;
const asked: string[] = [];

/** Every entry of a zip, inflated. */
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
const textOf = (zip: Map<string, Buffer>) => [...zip].map(([name, data]) => `${name}\n${data.toString('utf8')}`).join('\n');

beforeAll(() => {
  const loaded = loadHouse(readFileSync(join(DIR, 'house.yaml'), 'utf8'), { dir: DIR, lenient: true });
  base = {
    house: loaded.house, raw: loaded.document.raw(), sections: SECTION_IDS, date: '2026-12-25',
    records: parseRecords(readFileSync(join(DIR, 'private/records.yaml'), 'utf8') + EXTRA).records,
    readFile: async (p) => { asked.push(p); return new Uint8Array(readFileSync(join(DIR, p))); },
  };
});

test('a contractor copy carries no private record, even if private details are asked for', async () => {
  const web = await handbookBundle({ ...base, copy: 'contractor', format: 'html', includePrivate: true });
  const pdf = await handbookBundle({ ...base, copy: 'contractor', format: 'pdf', includePrivate: true });
  const all = textOf(unzip(web.bytes)) + Buffer.from(pdf.bytes).toString('latin1');
  for (const m of MARKERS) expect({ m, found: all.includes(m) }).toEqual({ m, found: false });
  expect(all).toContain('Nimbus 5');                  // the released fields stay
  expect(all).toContain('HeatBox 3000');
  expect(all).not.toContain('--include-private');
  expect(asked.filter((p) => p.startsWith('private'))).toEqual([]);
  expect([...unzip(web.bytes).keys()]).toEqual(expect.arrayContaining(['index.html', 'style.css', 'assets/manuals/boiler.pdf', 'assets/photos/01-boiler.png']));
  expect(web.name).toBe('Fiction Cottage-handbook-contractor.zip');
});

test('the owner copy has the private details only when asked, and never reads a private file', async () => {
  const plain = textOf(unzip((await handbookBundle({ ...base, copy: 'owner', format: 'html' })).bytes));
  for (const m of MARKERS) expect({ m, found: plain.includes(m) }).toEqual({ m, found: false });
  asked.length = 0;
  const own = await handbookBundle({ ...base, copy: 'owner', format: 'html', includePrivate: true });
  const all = textOf(unzip(own.bytes));
  for (const m of ['PRIVATE-SERIAL-0001', 'PRIVATE-NOTE-0002', '2033-09-09', 'PRIVATE-SPARE-0004', 'PRIVATE-SERVICE-0005', 'private file, not included']) expect(all).toContain(m);
  expect(own.privateLeft.sort()).toEqual(['private/camera-manual.pdf', 'private/photos/rating-plate.png']);
  expect(asked.filter((p) => p.startsWith('private'))).toEqual([]);
  const pdf = await handbookBundle({ ...base, copy: 'owner', format: 'pdf', includePrivate: true });
  expect(Buffer.from(pdf.bytes).toString('latin1')).toContain('PRIVATE-SERIAL-0001');   // so the search above means something
});

test('a file that cannot be read is left out and named; a path out of the folder is never read', async () => {
  const seen: string[] = [];
  const records = parseRecords('records:\n  boiler:\n    model: X\n    manuals: [assets/gone.pdf, ../outside.pdf, /etc/hosts]\n').records;
  const out = await handbookBundle({ ...base, records, copy: 'contractor', format: 'html', readFile: async (p) => { seen.push(p); throw new Error('no'); } });
  expect(out.missing.sort()).toEqual(['assets/gone.pdf', 'assets/photos/boiler.png']);
  expect(seen.some((p) => p.includes('outside') || p.includes('etc'))).toBe(false);
  const all = textOf(unzip(out.bytes));
  expect(all).toContain('gone.pdf (missing)');
  expect(all).not.toContain('/etc/hosts');
  expect([...unzip(out.bytes).keys()].some((n) => n.startsWith('assets/photos'))).toBe(false);
});

test('the dialog says what every redaction rule leaves out, and names the files', () => {
  expect(Object.keys(LEFT_OUT).sort()).toEqual(CONTRACTOR_RULES.map((r) => r.id).sort());
  expect(leftOut((s) => s).split(', ').length).toBeGreaterThanOrEqual(CONTRACTOR_RULES.length);
  expect(handbookFileName('A/b: c', 'owner', 'pdf')).toBe('A-b- c-handbook-own.pdf');
  expect(handbookFileName('', 'contractor', 'html')).toBe('house-handbook-contractor.zip');
});
