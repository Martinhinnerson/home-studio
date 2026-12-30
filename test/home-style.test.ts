import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { coveringFor, missingModels, parseStyle, roomKindOf, surfacesFor, type HomeStyle, type RoomKind } from '../src/core/home-style.ts';
import { loadStyles, readStyles, STYLES_DIR } from '../src/cli/styles.ts';
import { libraryModels } from '../src/cli/library.ts';

const raw = () => JSON.parse(readFileSync(join(STYLES_DIR, 'white-oak.json'), 'utf8'));
const errs = (v: unknown) => { const r = parseStyle(v); return r.ok ? [] : r.errors; };
const paths = (v: unknown) => errs(v).map((e) => e.path);

describe('the starting styles', () => {
  test('each valid, named after its file, every model in library/models', () => {
    const files = readStyles();
    expect(files.length).toBeGreaterThanOrEqual(6);
    for (const f of files) expect({ file: f.file, errors: f.errors, warnings: f.warnings }).toEqual({ file: f.file, errors: [], warnings: [] });
    const styles = loadStyles();
    const known = new Set(libraryModels().map((m) => m.id));
    for (const s of styles) expect(missingModels(s, known)).toEqual([]);
    expect(new Set(styles.map((s) => s.id)).size).toBe(files.length);
  });
  test('they differ: no two share sofa, dining table and kitchen fronts', () => {
    const key = (s: HomeStyle) => [s.models.sofa, s.models.dining_table, JSON.stringify(s.kitchen.fronts)].join('|');
    expect(new Set(loadStyles().map(key)).size).toBe(loadStyles().length);
  });
  test('mostly calm: at most a third have a strong wall colour', () => {
    const sat = (hex: string) => { const n = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return (Math.max(...n) - Math.min(...n)) / 255; };
    const dark = (hex: string) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16) < 3 * 120;
    const bold = loadStyles().filter((s) => Object.values(s.rooms).some((r) => r?.walls && typeof r.walls !== 'string' && (sat(r.walls.color) > 0.15 || dark(r.walls.color))));
    expect(bold.length).toBeGreaterThan(0);
    expect(bold.length).toBeLessThanOrEqual(loadStyles().length / 3);
  });
});

describe('parseStyle', () => {
  test('reads a style and fills in room kinds from default', () => {
    const r = parseStyle(JSON.stringify(raw()));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const bath = surfacesFor(r.style, 'bathroom');
    expect(typeof bath.walls !== 'string' && bath.walls.like).toBe('wall_tiles');
    expect(surfacesFor(r.style, 'living').ceiling).toEqual(r.style.rooms.default.ceiling);
    expect(coveringFor(r.style, 'kitchen')).toBe('roller');
    expect(coveringFor(r.style, 'office')).toBe('curtain');
  });
  test('bad JSON and wrong root', () => {
    expect(errs('{nope')[0]!.message).toMatch(/not valid JSON/);
    expect(errs([])[0]!.message).toMatch(/object/);
  });
  test('header, unknown fields and missing parts', () => {
    const s = raw(); s.format = 'x'; s.id = 'White Oak'; s.colour = 1; delete s.metal; delete s.kitchen.worktop; delete s.rooms.default.trim;
    expect(paths(s)).toEqual(expect.arrayContaining(['format', 'id', 'colour', 'metal', 'kitchen.worktop', 'rooms.default.trim']));
  });
  test('materials: library ids, swatches, paint records', () => {
    const s = raw();
    s.rooms.default.walls = 'no_such';
    s.rooms.living = { walls: { color: 'white' }, floor: { color: '#aabbcc', like: 'screen' }, roof: 'oak' };
    s.kitchen.fronts = { color: '#aabbcc', paint: { vendor: 'Jo Tun', code: '1' } };
    s.metal = { color: '#aabbcc', metal: 2 };
    expect(paths(s)).toEqual(['rooms.default.walls', 'rooms.living.walls.color', 'rooms.living.floor.like', 'rooms.living.roof', 'kitchen.fronts.paint', 'metal.metal']);
    s.rooms = raw().rooms; s.metal = 'steel'; s.kitchen.fronts = { color: '#AABBCC', name: 'Fronts', paint: { vendor: 'jotun', code: '0001', name: 'Example' } };
    expect(errs(s)).toEqual([]);
  });
  test('rooms, windows, woods and slots', () => {
    const s = raw();
    s.rooms.garage = {}; s.windows.kitchen = 'drapes'; s.woods = ['oak', 'walnut', 'timber']; s.models.sofa = 'Sofa 3'; s.models.throne = 'sofa-3-seat'; s.lamps.chandelier = 'lamp-star';
    expect(paths(s)).toEqual(['rooms.garage', 'woods', 'windows.kitchen', 'lamps.chandelier', 'models.sofa', 'models.throne']);
  });
  test('cushions in one or many colours are a warning, not an error', () => {
    const s = raw(); s.textiles.cushions = ['cushion'];
    const r = parseStyle(s);
    expect(r.ok && r.warnings.map((w) => w.path)).toEqual(['textiles.cushions']);
  });
  test('a model that is not in the library is found', () => {
    const r = parseStyle(raw()); if (!r.ok) throw new Error('bad');
    r.style.models.sofa = 'sofa-made-up';
    expect(missingModels(r.style, new Set(libraryModels().map((m) => m.id)))).toEqual([{ path: 'models.sofa', message: "no library model 'sofa-made-up'" }]);
  });
});

describe('roomKindOf', () => {
  const cases: [Parameters<typeof roomKindOf>[0], RoomKind][] = [
    [{ name: 'Living room' }, 'living'], [{ key: 'vardagsrum' }, 'living'], [{ name: 'Kitchen and dining' }, 'kitchen'], [{ name: 'Kök' }, 'kitchen'],
    [{ name: "Kids' bathroom" }, 'bathroom'], [{ name: 'Badrum' }, 'bathroom'], [{ key: 'wc' }, 'bathroom'], [{ name: 'Tvättstuga' }, 'utility'],
    [{ name: 'Main bedroom' }, 'bedroom'], [{ name: 'Sovrum 2' }, 'bedroom'], [{ name: "Kids' room" }, 'child'], [{ name: 'Barnrum' }, 'child'],
    [{ name: 'Hall' }, 'hall'], [{ area: 'hallway' }, 'hall'], [{ name: 'Entré' }, 'hall'], [{ name: 'Office' }, 'office'], [{ name: 'Matsal' }, 'dining'],
    [{ name: 'Room 3' }, 'default'], [{ name: 'Badminton loft' }, 'default'], [{ key: 'living_room' }, 'living'],
  ];
  for (const [room, kind] of cases) test(`${JSON.stringify(room)} is ${kind}`, () => expect(roomKindOf(room)).toBe(kind));
});

// #978: the editor reads the styles from library/styles/editor/index.json, with a picture of each
test('the editor\'s index of the styles is up to date, with a small picture of each', async () => {
  const { indexProblems, readIndex, EDITOR_DIR } = await import('../tools/styles/pictures.ts');
  expect(await indexProblems()).toEqual([]);
  const { statSync } = await import('node:fs');
  for (const e of readIndex()!.styles) expect(statSync(`${EDITOR_DIR}/${e.picture.file}`).size).toBeLessThan(15000);
  // every style says what it is in Swedish too
  for (const e of readIndex()!.styles) expect(Object.keys((e.style as any).descriptions ?? {})).toContain('sv');
});
