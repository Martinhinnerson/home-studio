// The house handbook (Q7, #329) on a fictional project: owner and contractor copies, redaction, links.
import { beforeAll, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { runHandbook } from '../src/cli/handbook.ts';
import { createAlt } from '../src/cli/alt.ts';
import { CONTRACTOR_RULES } from '../src/export/handbook.ts';

const FIXTURE = join(import.meta.dir, 'fixtures/handbook/Fiction.hstudio');
let tmp = '', owner = '', contractor = '', plain = '';

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; });
const textOf = (paths: string[]) => paths.map((p) => readFileSync(p).toString('latin1') + '\n' + readFileSync(p, 'utf8')).join('\n');

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'hs-handbook-'));
  const proj = join(tmp, 'Fiction.hstudio');
  cpSync(FIXTURE, proj, { recursive: true });
  const house = join(proj, 'house.yaml');
  await createAlt(house, 'wider-window', { text: readFileSync(house, 'utf8').replace('offset: 4.5, width: 1.4', 'offset: 4.5, width: 2.0') });
  owner = join(tmp, 'owner'); plain = join(tmp, 'plain'); contractor = join(tmp, 'contractor');
  const log = console.log; console.log = () => {};
  try {
    expect(await runHandbook([proj, '-o', plain, '--date', '2026-12-24'])).toBe(0);
    expect(await runHandbook([proj, '-o', owner, '--include-private', '--pdf', join(tmp, 'owner.pdf'), '--date', '2026-12-24'])).toBe(0);
    expect(await runHandbook([proj, '-o', contractor, '--pdf', join(tmp, 'contractor.pdf'), '--copy', 'contractor', '--date', '2026-12-24'])).toBe(0);
  } finally { console.log = log; }
}, 60000);

test('the owner copy has every section, the private details and the renovation', () => {
  for (const p of ['index', 'plans', 'rooms', 'devices', 'maintenance', 'renovation', 'electrical', 'materials', 'photos']) expect(existsSync(join(owner, `${p}.html`))).toBe(true);
  const all = textOf(files(owner));
  for (const s of ['12 Imaginary Lane', 'light.living_ceiling', 'SN-SECRET-998877', 'Quiet Sage', 'wider-window', 'W2']) expect(all).toContain(s);
  expect(existsSync(join(owner, 'assets/photos/02-rating-plate.png'))).toBe(true);
  expect(readFileSync(join(tmp, 'owner.pdf')).subarray(0, 5).toString()).toBe('%PDF-');
});

// Each rule with fictional values from the fixture that it must keep out of the contractor copy (HTML, SVG, PDF).
const FORBIDDEN: Record<string, string[]> = {
  location: ['Imaginary Lane', '10.12345', '20.54321'],
  people: ['device_tracker', 'robins_phone', 'Robin'],
  'ha-entities': ['light.living_ceiling', 'binary_sensor.boiler_running', 'switch.hall_socket', 'sensor.router_uptime'],
  network: ['10.0.0.77', 'aa:bb:cc:11:22:33'],
  codes: ['4711'],
  'security-devices': ['Hall camera', 'Front door lock', 'SpyCam', 'lock.front_door', 'camera.hall_cam'],
  'private-files': ['rating-plate', 'camera-manual'],
  'private-notes': ['spare bulbs', 'back panel loose'],
  'private-records': ['SN-SECRET', 'CAM-SECRET', '2031-05-01', 'new filter'],
  costs: ['EUR', 'Costs per room'],
};

test('every redaction rule has forbidden fixture values, and none reaches the contractor copy', () => {
  expect(Object.keys(FORBIDDEN).sort()).toEqual(CONTRACTOR_RULES.map((r) => r.id).sort());
  const out = [...files(contractor), join(tmp, 'contractor.pdf')];
  const all = textOf(out);
  for (const [rule, values] of Object.entries(FORBIDDEN)) for (const v of values) expect({ rule, v, found: all.includes(v) }).toEqual({ rule, v, found: false });
  expect(all).not.toMatch(/\b(light|switch|sensor|binary_sensor|lock|camera|person|device_tracker)\.[a-z0-9_]+\b/);
  expect(out.some((p) => relative(contractor, p).startsWith('private'))).toBe(false);
  // what stays: the rooms, the boiler's released record, the public photo and manual, the circuits
  for (const s of ['Living room', 'HeatBox 3000', 'Quiet Sage', 'security device', 'W1']) expect(all).toContain(s);
  expect(existsSync(join(contractor, 'assets/photos/01-boiler.png'))).toBe(true);
  expect(existsSync(join(contractor, 'assets/manuals/boiler.pdf'))).toBe(true);
});

test('the default handbook carries the public record fields only; --include-private adds the rest', async () => {
  const all = textOf(files(plain));
  for (const s of ['HeatBox 3000', 'Example Heating', 'heatbox-manual']) expect(all).toContain(s);
  for (const s of ['SN-SECRET', 'CAM-SECRET', '2031-05-01', 'new filter', 'rating-plate', 'camera-manual']) expect(all).not.toContain(s);
  expect(existsSync(join(plain, 'assets/manuals/boiler.pdf'))).toBe(true);
  expect(files(plain).some((p) => relative(plain, p).startsWith('private'))).toBe(false);
  const own = textOf(files(owner));
  for (const s of ['SN-SECRET-998877', '2031-05-01', 'new filter']) expect(own).toContain(s);
  expect(await runHandbook([join(tmp, 'Fiction.hstudio'), '-o', join(tmp, 'x'), '--copy', 'contractor', '--include-private'])).toBe(1);
});

test('every relative href and src resolves to a file in the output, and nothing loads from the network', () => {
  for (const dir of [owner, contractor]) {
    for (const f of files(dir).filter((p) => p.endsWith('.html'))) {
      const html = readFileSync(f, 'utf8');
      for (const m of html.matchAll(/\b(href|src)="([^"]*)"/g)) {
        const url = m[2];
        if (m[1] === 'src' || url.endsWith('.css')) expect(url).not.toMatch(/^[a-z]+:|^\/\//i);   // loaded: always local
        if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('#')) continue;                    // a link out (a manual's URL)
        expect({ page: relative(dir, f), url, ok: existsSync(resolve(dirname(f), url.split('#')[0])) }).toEqual({ page: relative(dir, f), url, ok: true });
      }
    }
  }
});

test('--sections makes only those pages', async () => {
  const out = join(tmp, 'some'), log = console.log; console.log = () => {};
  try { expect(await runHandbook([join(tmp, 'Fiction.hstudio'), '-o', out, '--sections', 'rooms,materials'])).toBe(0); } finally { console.log = log; }
  expect(readdirSync(out).filter((f) => f.endsWith('.html')).sort()).toEqual(['index.html', 'materials.html', 'rooms.html']);
  expect(await runHandbook([join(tmp, 'Fiction.hstudio'), '-o', out, '--sections', 'kitchen'])).toBe(1);
});
