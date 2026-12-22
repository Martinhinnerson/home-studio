import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { handlePalettes, loadPalettes, paletteDir } from '../src/app/palettes-api.ts';
import { serveEditor } from '../src/app/server.ts';

const EXAMPLE = resolve(import.meta.dir, 'fixtures/palettes/example.json');
const BASE = 'http://localhost:5173';
const get = (path: string) => new Request(BASE + path, { headers: { host: 'localhost:5173' } });

/** A temporary config folder with a palettes folder inside; never the real ~/.config. */
function fixtureConfig(files: Record<string, string> = {}) {
  const config = mkdtempSync(join(tmpdir(), 'palettes-config-'));
  const dir = join(config, 'palettes');
  mkdirSync(dir, { recursive: true });
  copyFileSync(EXAMPLE, join(dir, 'example.json'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return { config, dir };
}

const ALL_PATHS = /\/(var|private|tmp|Users|home)\b|palettes-config-|\.json/;

let cleanup: string[] = [];
afterAll(() => { for (const d of cleanup) rmSync(d, { recursive: true, force: true }); });

describe('GET /api/palettes', () => {
  test('lists the palettes in the config folder, without file paths', async () => {
    const { config, dir } = fixtureConfig();
    cleanup.push(config);
    const r = handlePalettes(get('/api/palettes'), { dir });
    expect(r.status).toBe(200);
    const text = await r.text();
    const body = JSON.parse(text);
    expect(body.palettes.map((p: any) => p.vendor)).toEqual(['example']);
    expect(body.palettes[0].colours).toHaveLength(5);
    expect(body.palettes[0].colours[0]).toMatchObject({ code: '0101', name: 'Vågskum', hex: '#e4e7e2', lrv: 78 });
    expect(body.warnings).toEqual([]);
    expect(text).not.toContain(config);
    expect(text).not.toContain(dir);
    expect(text).not.toMatch(ALL_PATHS);
  });

  test('HOME_STUDIO_CONFIG moves the folder; no folder gives an empty list', () => {
    const { config } = fixtureConfig();
    cleanup.push(config);
    expect(paletteDir({ env: { HOME_STUDIO_CONFIG: config } })).toBe(join(config, 'palettes'));
    const elsewhere = mkdtempSync(join(tmpdir(), 'palettes-none-'));
    cleanup.push(elsewhere);
    expect(loadPalettes(join(elsewhere, 'missing'))).toEqual({ palettes: [], warnings: [] });
  });

  test('?q= searches every palette by name, code or NCS, accents ignored', async () => {
    const { config, dir } = fixtureConfig();
    cleanup.push(config);
    const body = await handlePalettes(get('/api/palettes?q=vagskum'), { dir }).json();
    expect(body.query).toBe('vagskum');
    expect(body.matches.map((m: any) => m.colour.code)).toEqual(['0101']);
    expect(body.matches[0].vendor).toBe('example');
    expect(body.matches[0].colour.name).toBe('Vågskum');
    expect(JSON.stringify(body)).not.toContain(dir);

    const byNcs = await handlePalettes(get('/api/palettes?q=s6020g10y'), { dir }).json();
    expect(byNcs.matches.map((m: any) => m.colour.code)).toEqual(['0207']);

    const none = await handlePalettes(get('/api/palettes?q=zzzz-nothing'), { dir }).json();
    expect(none.matches).toEqual([]);
    expect(none.palettes).toHaveLength(1);
  });

  test('a bad palette file is skipped, with a warning, and the rest still load', async () => {
    const { config, dir } = fixtureConfig({
      'broken.json': '{ "format": "home-studio-palette/1", "vendor": "broken", "colours": [ { "code": 12, "hex": "nope" } ] }',
      'not-json.json': '{ this is not json',
      'notes.txt': 'ignored: not a palette',
    });
    cleanup.push(config);
    const body = await handlePalettes(get('/api/palettes?q=vagskum'), { dir }).json();
    expect(body.palettes.map((p: any) => p.vendor)).toEqual(['example']);
    expect(body.matches).toHaveLength(1);
    const files = body.warnings.map((w: any) => w.file);
    expect(files).toEqual(['broken.json', 'not-json.json']);
    expect(body.warnings[0].message).toContain('colours[0].code');
    expect(body.warnings[0].message).toContain('leading zeros');
    expect(body.warnings[1].message).toContain('not valid JSON');
    const text = JSON.stringify(body);
    expect(text).not.toContain(config);
    expect(text).not.toContain(dir);
  });

  test('a palette whose lrv disagrees with its hex loads, with a warning', async () => {
    const { config, dir } = fixtureConfig({
      'odd.json': JSON.stringify({ format: 'home-studio-palette/1', vendor: 'odd', colours: [{ code: '1', hex: '#ffffff', lrv: 10 }] }),
    });
    cleanup.push(config);
    const body = await handlePalettes(get('/api/palettes'), { dir }).json();
    expect(body.palettes.map((p: any) => p.vendor)).toEqual(['example', 'odd']);
    expect(body.warnings).toEqual([expect.objectContaining({ file: 'odd.json', message: expect.stringContaining('lrv 10') })]);
  });

  test('other methods are refused', async () => {
    const { config, dir } = fixtureConfig();
    cleanup.push(config);
    const r = handlePalettes(new Request(BASE + '/api/palettes', { method: 'POST', body: '{}' }), { dir });
    expect(r.status).toBe(405);
  });

  test('served by the dev server route, from HOME_STUDIO_CONFIG', async () => {
    const { config } = fixtureConfig();
    cleanup.push(config);
    const before = process.env.HOME_STUDIO_CONFIG;
    process.env.HOME_STUDIO_CONFIG = config;
    const server = serveEditor(() => new Map(), 0, false);
    try {
      const r = await fetch(`${server.url}api/palettes?q=tallskog`);
      expect(r.status).toBe(200);
      const text = await r.text();
      const body = JSON.parse(text);
      expect(body.palettes[0].vendor).toBe('example');
      expect(body.matches[0].colour.code).toBe('0207');
      expect(text).not.toContain(config);
    } finally {
      server.stop(true);
      if (before === undefined) delete process.env.HOME_STUDIO_CONFIG; else process.env.HOME_STUDIO_CONFIG = before;
    }
  });
});
