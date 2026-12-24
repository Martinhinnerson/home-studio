// Inventory (#391): public subset in the viewer export and handbook, per-field private flags, due reminders, manuals. Fictional data.
import { expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInventory } from '../src/cli/inventory.ts';
import { runHandbook } from '../src/cli/handbook.ts';
import { makeDraft } from '../src/cli/publish.ts';
import { dueList, addSpan } from '../src/core/inventory.ts';
import { exportFilter, parseRecords } from '../src/core/records.ts';

const HOUSE = `house: Fiction
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms: []
    furniture:
      - {id: fridge, type: box, name: Fridge, at: [3, 2], size: [0.6, 0.6, 1.8]}
      - {id: oven, type: box, name: Oven, at: [1, 1], size: [0.6, 0.6, 0.9]}
`;
const RECORDS = `records:
  fridge:
    maker: Frostco
    model: FR-100
    installed: 2024-02-01
    serial: SN-QQ-4242
    purchase: {date: 2024-01-20, price: 8765, currency: SEK}
    receipts: [private/receipt-fridge.pdf]
    notes: landlord pays half
    warranty_until: 2027-01-15
    service_every: 12m
    service: [{date: 2025-12-20, note: filter}]
    manuals: [assets/manuals/fridge.pdf, https://example.com/fr-100]
  oven:
    model: OV-7
    serial: SN-OVEN-0001
    warranty_until: 2027-02-10
    service_every: 6m
    purchase: {date: 2026-06-01}
    field_private: {model: true, serial: false}
`;
const SECRET = ['SN-QQ-4242', '8765', 'receipt-fridge', 'landlord pays half', 'filter'];
const quiet = async <T>(f: () => Promise<T>): Promise<T> => { const l = console.log, e = console.error; console.log = () => {}; console.error = () => {}; try { return await f(); } finally { console.log = l; console.error = e; } };
const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : [p]; });

function project() {
  const dir = mkdtempSync(join(tmpdir(), 'inv-')), proj = join(dir, 'Fic.hstudio');
  mkdirSync(join(proj, 'assets/manuals'), { recursive: true }); mkdirSync(join(proj, 'private'), { recursive: true });
  writeFileSync(join(proj, 'project.yaml'), 'format: home-studio-project\nversion: 1\nid: 00000000-0000-4000-8000-000000000391\nname: Fic\nhouse: house.yaml\nunits: metric\nsettings: {}\ncreated: 2026-12-24T10:00:00Z\n');
  writeFileSync(join(proj, 'house.yaml'), HOUSE);
  writeFileSync(join(proj, 'private/records.yaml'), RECORDS);
  writeFileSync(join(proj, 'assets/manuals/fridge.pdf'), '%PDF-1.4 fictional');
  writeFileSync(join(dir, 'outside.pdf'), '%PDF-1.4 outside');
  return { dir, proj };
}

test('field flags: kind defaults, per-field override, whole-record private', () => {
  const { records } = parseRecords(RECORDS);
  expect(exportFilter(records)).toEqual({
    fridge: { maker: 'Frostco', model: 'FR-100', installed: '2024-02-01', manuals: ['assets/manuals/fridge.pdf', 'https://example.com/fr-100'] },
    oven: { serial: 'SN-OVEN-0001' },   // model flagged private, serial released on purpose
  });
  expect(exportFilter({ x: { ...records.fridge, private: true } })).toEqual({});
});

test('glb extras and twin.json carry the public subset only', async () => {
  const { proj } = project();
  const d = await makeDraft(join(proj, 'house.yaml'));
  const glb = Buffer.from(d.files.get('house.glb')!).toString('latin1'), twin = Buffer.from(d.files.get('twin.json')!).toString();
  for (const blob of [glb, twin]) { for (const s of SECRET) expect(blob).not.toContain(s); expect(blob).toContain('FR-100'); expect(blob).toContain('Frostco'); }
  expect(JSON.parse(twin).records.fridge).toMatchObject({ name: 'Fridge', category: 'furniture', model: 'FR-100', installed: '2024-02-01' });
  expect(glb).toContain('"record"');
});

test('handbook: public by default, private with --include-private, manuals listed, outside files not copied', async () => {
  const { dir, proj } = project();
  writeFileSync(join(proj, 'private/records.yaml'), RECORDS.replace('https://example.com/fr-100]', 'https://example.com/fr-100, ../outside.pdf]'));
  const plain = join(dir, 'plain'), own = join(dir, 'own');
  expect(await quiet(() => runHandbook([proj, '-o', plain, '--sections', 'devices,maintenance', '--date', '2026-12-24']))).toBe(0);
  expect(await quiet(() => runHandbook([proj, '-o', own, '--include-private', '--sections', 'devices,maintenance', '--date', '2026-12-24']))).toBe(0);
  const text = (d: string) => files(d).map((p) => readFileSync(p, 'utf8')).join('\n');
  for (const s of SECRET) expect(text(plain)).not.toContain(s);
  for (const s of ['landlord pays half', 'filter', '2027-01-15']) expect(text(own)).toContain(s);
  expect(text(plain)).toContain('FR-100');
  expect(text(plain)).toContain('fridge.pdf'); expect(text(plain)).toContain('https://example.com/fr-100');
  expect(existsSync(join(plain, 'assets/manuals/fridge.pdf'))).toBe(true);
  expect(files(plain).some((p) => p.endsWith('outside.pdf'))).toBe(false);
  expect(text(plain)).toContain('outside.pdf (missing)');
});

test('due list: soonest first, overdue included, window respected', async () => {
  const { records } = parseRecords(RECORDS);
  const due = dueList(records, '2026-12-24', '90d');
  expect(due.map((d) => `${d.date} ${d.id} ${d.kind}`)).toEqual([
    '2026-12-01 oven service',      // purchased 2026-06-01, every 6m: overdue
    '2026-12-20 fridge service',    // last service 2025-12-20, every 12m: overdue
    '2027-01-15 fridge warranty',
    '2027-02-10 oven warranty',
  ]);
  expect(due.map((d) => d.date)).toEqual([...due.map((d) => d.date)].sort());
  expect(due.find((d) => d.id === 'fridge' && d.kind === 'service')).toMatchObject({ date: '2026-12-20', days: -4 });
  expect(dueList(records, '2026-12-24', '30d').map((d) => d.kind + d.id)).toEqual(['serviceoven', 'servicefridge', 'warrantyfridge']);
  expect(addSpan('2026-01-31', '1m')).toBe('2026-03-03');
  const { proj } = project(); const logs: string[] = [], l = console.log; console.log = (m: string) => logs.push(m);
  try { expect(await runInventory(['due', join(proj, 'house.yaml'), '--within', '90d', '--today', '2026-12-24'])).toBe(0); } finally { console.log = l; }
  expect(logs.join('\n')).toMatch(/2026-12-20 +4d overdue +Fridge \(fridge\)/);
  expect(await quiet(() => runInventory(['due', join(proj, 'house.yaml'), '--within', 'soon']))).toBe(2);
});
