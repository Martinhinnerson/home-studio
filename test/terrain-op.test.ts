// The op terrain.import (#765): the same ground as `terrain import` from the same file, a file that must lie beside the
// house, and the house's height above the sea (site.datum; the survey points' wins). Invented coordinates.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommands, stageCommands } from '../src/app/commands.ts';
import { editHouse } from '../src/cli/edit.ts';
import { runTerrainImport } from '../src/cli/terrain-import.ts';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { stripLocation } from '../src/io/project-format.ts';
import { houseZero, writeHeights } from '../src/io/heights-place.ts';

const house = (o: { site?: string; survey?: boolean; heights?: boolean } = {}) => `house: Slope   # keep me
site:
  grade: -0.2
  plot: [-10, -10, 20, 15]
${o.survey === false ? '' : `  registration:
    units: m
    rigid: true
    controls:
      - {local: [0, 0], survey: [674200, 6580200]${o.heights ? ', local_z: 0, survey_z: 21' : ''}}
      - {local: [10, 0], survey: [674210, 6580200]${o.heights ? ', local_z: 0, survey_z: 21' : ''}}
`}${o.site ?? ''}floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [9, 0], outer: true}
      - {from: [9, 0], to: [9, 7], outer: true}
      - {from: [9, 7], to: [0, 7], outer: true}
      - {from: [0, 7], to: [0, 0], outer: true}
`;
/** A slope 80 m square round the origin, above the sea. */
const asc = (() => {
  const rows = Array.from({ length: 80 }, (_, r) => Array.from({ length: 80 }, (_, c) => (21 + 0.05 * (c - 40) + 0.08 * (39 - r)).toFixed(3)).join(' '));
  return `ncols 80\nnrows 80\nxllcorner 674160\nyllcorner 6580160\ncellsize 1\nNODATA_value -9999\n${rows.join('\n')}\n`;
})();
const contours = JSON.stringify({ type: 'FeatureCollection', features: [
  { type: 'Feature', geometry: { type: 'Point', coordinates: [100, 200] }, properties: { elev: 42 } },
  { type: 'Feature', geometry: { type: 'LineString', coordinates: [[95, 180], [95, 230]] }, properties: { elev: 44 } },
] });

const rev = (text: string) => createHash('sha256').update(text).digest('base64url');
async function folder<T>(run: (dir: string, f: (name: string) => string) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), 'terrain-op-'));
  try {
    const at = (name: string) => join(dir, name);
    await writeFile(at('heights.asc'), asc);
    await writeFile(at('contours.geojson'), contours);
    return await run(dir, at);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
/** `edit` on a house holding `text`: what it wrote and said, or how it refused. */
async function edit(path: string, text: string, ops: unknown[], write = true) {
  await writeFile(path, text);
  try {
    const r = await editHouse({ file: path, expected: rev(text), write, batch: async () => ops });
    return { r, error: '', text: await readFile(path, 'utf8') };
  } catch (e) {
    return { r: null, error: String((e as any).body?.error?.message ?? (e as Error).message), text: await readFile(path, 'utf8') };
  }
}
async function command(path: string, text: string, args: string[]) {
  await writeFile(path, text);
  const out: string[] = [], err: string[] = [], log = console.log, error = console.error, code = process.exitCode;
  console.log = (x: string) => void out.push(String(x)); console.error = (x: string) => void err.push(String(x));
  try { await runTerrainImport(['import', path, ...args]); } finally { console.log = log; console.error = error; process.exitCode = code ?? 0; }
  return { out: out.length ? JSON.parse(out.join('')) : null, error: err.join('\n'), text: await readFile(path, 'utf8') };
}
const op = (more: Record<string, unknown> = {}) => ({ op: 'terrain.import' as const, file: 'heights.asc', ...more });
const site = (text: string) => HouseDocument.parse(text).raw().site;

describe('terrain.import and terrain import give the same ground', () => {
  test('by the survey points, with the garden\'s level, the house\'s zero, or neither', () => folder(async (_, at) => {
    const cases: [string, string[], Record<string, unknown>][] = [
      [house(), ['--datum', '20.8'], { garden_height: 20.8 }],
      [house(), ['--zero', '21'], { datum: 21 }],
      [house(), ['--datum', '20.8', '--interval', '0.5'], { datum: 21, interval: 0.5 }],
      [house({ heights: true }), [], {}],
    ];
    for (const [text, flags, more] of cases) {
      const a = await command(at('a.yaml'), text, [at('heights.asc'), ...flags, '--write']);
      const b = await edit(at('b.yaml'), text, [op(more)]);
      expect(a.error + b.error).toBe('');
      expect(site(a.text).terrain.lines.length).toBeGreaterThan(0);
      expect(b.text).toBe(a.text);
    }
  }), 30000);

  test('by hand (origin), and again with replace', () => folder(async (_, at) => {
    const flags = [at('contours.geojson'), '--origin', '100,200', '--rotate', '90'], more = { file: 'contours.geojson', origin: [100, 200], rotate: 90 };
    const a = await command(at('a.yaml'), house(), [...flags, '--write']);
    const b = await edit(at('b.yaml'), house(), [op(more)]);
    expect(b.text).toBe(a.text);
    expect(site(b.text).datum).toBeUndefined();       // the height at the house is a guess: not kept
    const a2 = await command(at('a.yaml'), a.text, [...flags, '--datum', '43', '--replace', '--write']);
    const b2 = await edit(at('b.yaml'), b.text, [op({ ...more, garden_height: 43, replace: true })]);
    expect(b2.text).toBe(a2.text);
    expect(site(b2.text).datum).toBe(43.2);
  }), 30000);

  test('the same file replays to the same bytes, and the batch says what came in', () => folder(async (_, at) => {
    const one = await edit(at('a.yaml'), house(), [op({ datum: 21 })]), two = await edit(at('b.yaml'), house(), [op({ datum: 21 })]);
    expect(two.text).toBe(one.text);
    expect(one.text).toContain('# keep me');
    expect(one.r!.changes[0]).toMatchObject({ op: 'terrain.import', file: 'heights.asc', datum: 21, garden_height: 20.8, datum_from: 'given', replaced: 0 });
    expect((one.r!.changes[0] as any).said).toMatch(/^From heights\.asc: \d+ contour lines and \d+ spot heights, ground from [\d.]+ m to [\d.]+ m .* house's zero is 21\.00 m \(as given\)\. site\.datum is set to 21\.00 m\.$/);
    const dry = await edit(at('c.yaml'), house(), [op({ datum: 21 })], false);
    expect(dry.text).toBe(house());
    expect(dry.r!.changes).toEqual(one.r!.changes);
  }));
});

describe('the file', () => {
  test('lies in the house\'s folder; anything else is refused and nothing changes', () => folder(async (dir, at) => {
    await mkdir(at('house'));
    await writeFile(at('house/bad.asc'), 'not heights');
    await writeFile(at('house/big.asc'), '');
    await truncate(at('house/big.asc'), 65 * 1024 * 1024);
    await symlink(at('heights.asc'), at('house/out.asc'));
    await symlink(dir, at('house/up'));
    const cases: [unknown, RegExp][] = [
      ['../heights.asc', /must lie in the house file's folder/], [at('heights.asc'), /must lie in/], ['a/../../heights.asc', /must lie in/],
      ['..\\heights.asc', /must lie in/], ['file:heights.asc', /must lie in/], [undefined, /file is the heights file/], ['house.yaml', /must be a heights file/],
      ['out.asc', /link that leads outside/], ['up/heights.asc', /link that leads outside/], ['missing.asc', /no such file/],
      ['bad.asc', /expected ESRI ASCII grid/], ['big.asc', /at most 64 MiB/],
    ];
    for (const [file, why] of cases) {
      const r = await edit(at('house/h.yaml'), house(), [op({ file, datum: 21 })]);
      expect(r.error).toMatch(why);
      expect(r.text).toBe(house());
    }
  }), 30000);

  test('where no file can be read the op says so', () => {
    expect(() => stageCommands(house(), [op({ datum: 21 })])).toThrow('works with `home-studio edit`');
    expect(() => applyCommands(HouseDocument.parse(house()), [op({ file: '../x.asc' })])).toThrow('must lie in');
  });
});

describe('what is there stays', () => {
  test('hand-made ground stays; heights of an earlier file need replace; a failed op leaves the batch unwritten', () => folder(async (_, at) => {
    const hand = house({ site: '  terrain:\n    points:\n      - {name: Knoll, at: [14, 10], h: 1.4}\n' });
    const first = await edit(at('h.yaml'), hand, [op({ datum: 21 })]);
    expect(first.r!.changes[0]).toMatchObject({ kept: { points: 1 } });
    expect((first.r!.changes[0] as any).said).toContain('Kept as made by hand: 1 spot height.');
    const again = await edit(at('h.yaml'), first.text, [op()]);
    expect(again.error).toMatch(/already has \d+ imported heights; give replace: true/);
    expect(again.text).toBe(first.text);
    const replaced = await edit(at('h.yaml'), first.text, [op({ replace: true })]);
    expect((replaced.r!.changes[0] as any).said).toMatch(/Replaces \d+ heights of an earlier file\./);
    expect(site(replaced.text).terrain.points[0]).toEqual({ name: 'Knoll', at: [14, 10], h: 1.4 });
  }));
});

describe('where the heights do not go (#798)', () => {
  type Seg = [[number, number], [number, number]];
  /** the imported spot heights, and places every 5 cm along the imported lines */
  const imported = (text: string): [number, number][] => {
    const t = site(text).terrain, along = (ps: [number, number][], closed: boolean) => (closed ? [...ps, ps[0]!] : ps).flatMap((a, i, all) => {
      const b = all[i + 1];
      if (!b) return [a];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05));
      return Array.from({ length: n }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n] as [number, number]);
    });
    return [...(t.points ?? []).filter((p: any) => p.source === 'import').map((p: any) => p.at), ...(t.lines ?? []).filter((l: any) => l.source === 'import').flatMap((l: any) => along(l.points, !!l.closed))];
  };
  const toSeg = ([[ax, ay], [bx, by]]: Seg, [x, y]: [number, number]) => {
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
  };
  const strip: [number, number][] = [[-4.7, 0], [0.125, 0], [0.125, 3.4], [-4.7, 3.4]];
  /** inside a box, or nearer than m to it */
  const near = ([x0, y0, x1, y1]: number[], m = 0) => ([x, y]: [number, number]) => Math.hypot(Math.max(0, x0 - x, x - x1), Math.max(0, y0 - y, y - y1)) < m || (x > x0 && x < x1 && y > y0 && y < y1);
  const inStrip = (p: [number, number], m = 0) => near([-4.7, 0, 0.125, 3.4], m)(p);

  test('a ramp: nothing within its width and walls plus two grid steps of its centre line', () => folder(async (_, at) => {
    const ramp = '  ramps:\n    - {name: Drive, points: [[-8, -6], [8, -6]], levels: [0, -1], width: 2.5, walls: {height: 0.3, thickness: 0.2}}\n';
    const centre: Seg = [[-8, -6], [8, -6]], reach = 1.25 + 0.2 + 2 * 0.5;
    const without = await edit(at('a.yaml'), house(), [op({ datum: 21, interval: 0.1 })]);
    expect(imported(without.text).some((p) => toSeg(centre, p) < reach)).toBe(true);     // on the slope, lines cross where the ramp goes
    const r = await edit(at('b.yaml'), house({ site: ramp }), [op({ datum: 21, interval: 0.1 })]);
    expect(r.error).toBe('');
    expect(imported(r.text).length).toBeGreaterThan(0);
    expect(Math.min(...imported(r.text).map((p) => toSeg(centre, p)))).toBeGreaterThanOrEqual(reach - 1e-3);
  }), 30000);

  test('exclude and keep_clear are honoured and kept; a re-import with replace keeps out too; [] takes them away', () => folder(async (_, at) => {
    const paving = '  features:\n    - {type: paving, name: Yard, points: [[12, 2], [18, 2], [18, 8], [12, 8]]}\n';
    const yard = (p: [number, number], m = 0) => near([12, 2, 18, 8], m)(p);
    const plain = await edit(at('a.yaml'), house({ site: paving }), [op({ datum: 21, interval: 0.1 })]);
    expect(imported(plain.text).some((p) => inStrip(p))).toBe(true);
    expect(imported(plain.text).some((p) => yard(p))).toBe(true);
    const r = await edit(at('b.yaml'), house({ site: paving }), [op({ datum: 21, interval: 0.1, exclude: [strip], keep_clear: ['Yard'] })]);
    expect(r.error).toBe('');
    expect(site(r.text).terrain.import).toEqual({ exclude: [strip], keep_clear: ['Yard'] });
    expect(imported(r.text).some((p) => inStrip(p, 1 - 1e-3) || yard(p, 1 - 1e-3))).toBe(false);
    // the next file, without saying so again
    const again = await edit(at('b.yaml'), r.text, [op({ replace: true, interval: 0.2 })]);
    expect(again.error).toBe('');
    expect(site(again.text).terrain.import).toEqual({ exclude: [strip], keep_clear: ['Yard'] });
    expect(imported(again.text).length).toBeGreaterThan(0);
    expect(imported(again.text).some((p) => inStrip(p, 1 - 1e-3) || yard(p, 1 - 1e-3))).toBe(false);
    // one outline alone is a list of one; [] takes them away and the heights come back
    const one = await edit(at('c.yaml'), house({ site: paving }), [op({ datum: 21, interval: 0.1, exclude: strip })]);
    expect(site(one.text).terrain.import).toEqual({ exclude: [strip] });
    const gone = await edit(at('b.yaml'), again.text, [op({ replace: true, interval: 0.1, exclude: [], keep_clear: [] })]);
    expect(site(gone.text).terrain.import).toBeUndefined();
    expect(imported(gone.text).some((p) => inStrip(p))).toBe(true);
    // the command gives the same bytes
    const cmd = await command(at('d.yaml'), house({ site: paving }), [at('heights.asc'), '--zero', '21', '--interval', '0.1', '--exclude', JSON.stringify(strip), '--keep-clear', 'Yard', '--write']);
    expect(cmd.error).toBe('');
    expect(cmd.text).toBe(r.text);
  }), 30000);

  test('the stripped case: two flat pads and an excluded strip between them, no low lines come back', () => folder(async (_, at) => {
    const pads = '  terrain:\n    lines:\n'
      + '      - {name: Grus vid nedfarten plan, points: [[-4.7, 0], [-2.5, 0], [-2.5, 3.4], [-4.7, 3.4]], h: 0, closed: true, flat: true}\n'
      + '      - {name: Marken vid husets v\u00e4stra fot, points: [[-2, 0], [0.125, 0], [0.125, 3.4], [-2, 3.4]], h: 0, closed: true, flat: true}\n';
    const r = await edit(at('a.yaml'), house({ site: pads }), [op({ datum: 21, interval: 0.1, exclude: [strip] })]);
    expect(r.error).toBe('');
    expect(site(r.text).terrain.lines.filter((l: any) => l.flat)).toHaveLength(2);
    expect(imported(r.text).some((p) => inStrip(p, 1 - 1e-3))).toBe(false);
  }), 30000);

  test('by hand (origin) honours exclude too, and refusals name the field', () => folder(async (_, at) => {
    const more = { file: 'contours.geojson', origin: [100, 200], rotate: 90 };
    const plain = await edit(at('a.yaml'), house(), [op(more)]);
    expect(imported(plain.text).some(near([-4, 3, 6, 7]))).toBe(true);
    const r = await edit(at('b.yaml'), house(), [op({ ...more, exclude: [[[-4, 3], [6, 3], [6, 7], [-4, 7]]] })]);
    expect(r.error).toBe('');
    const pts = imported(r.text);
    expect(pts.some(near([-4, 3, 6, 7], 1 - 1e-3))).toBe(false);
    expect(site(r.text).terrain.lines.filter((l: any) => l.source === 'import').map((l: any) => l.points)).toEqual([[[-10, 5], [-5, 5]], [[7, 5], [20, 5]]]);   // on either side
    expect((await edit(at('c.yaml'), house(), [op({ datum: 21, exclude: [[0, 0], [1, 1]] })])).error).toContain('exclude is a list of outlines');
    expect((await edit(at('c.yaml'), house(), [op({ datum: 21, keep_clear: ['Nowhere'] })])).error).toContain('no garden feature is named "Nowhere"');
  }), 30000);

  test('site.terrain.import is checked when the house is read', () => {
    const bad = (t: string) => () => loadHouse(house({ site: `  terrain:\n    import: ${t}\n` }));
    expect(bad('{exclude: [[[0, 0], [1, 1], [2, 0]]], keep_clear: [Yard]}')).not.toThrow();
    expect(bad('{other: 1}')).toThrow(/site\.terrain\.import.*'other' is not/);
    expect(bad('{exclude: [[[0, 0], [1, 1]]]}')).toThrow(/site\.terrain\.import\.exclude\[0\]/);
    expect(bad('{keep_clear: [1]}')).toThrow(/site\.terrain\.import\.keep_clear/);
  });

  test('a house without them reads and writes as before', () => folder(async (_, at) => {
    const r = await edit(at('a.yaml'), house(), [op({ datum: 21 })]);
    expect(site(r.text).terrain.import).toBeUndefined();
    expect(r.text).not.toContain('import:');
  }));
});

describe('the height above the sea', () => {
  test('is asked for when nothing says it; giving both that disagree is an error', () => folder(async (_, at) => {
    expect((await edit(at('h.yaml'), house(), [op()])).error).toContain('give garden_height');
    expect((await edit(at('h.yaml'), house(), [op({ datum: 21, garden_height: 21 })])).error).toContain('disagree');
    expect((await command(at('h.yaml'), house(), [at('heights.asc'), '--datum', '21', '--zero', '21'])).error).toContain('--datum and --zero disagree');
    expect((await edit(at('h.yaml'), house(), [op({ datum: 21, garden_height: 20.8 })])).error).toBe('');
  }));

  test('site.datum keeps it: site.set, the next import, and left out of a share without its location', () => folder(async (_, at) => {
    const set = await edit(at('h.yaml'), house(), [{ op: 'site.set', datum: 21 }]);
    expect(site(set.text).datum).toBe(21);
    const r = await edit(at('h.yaml'), set.text, [op()]);
    expect(r.r!.changes[0]).toMatchObject({ datum: 21, datum_from: 'site.datum' });
    const moved = await edit(at('h.yaml'), r.text, [{ op: 'site.set', geo: { lat: 59.325, lon: 18.07 } }, { op: 'site.set', geo: { north_deg: 10 } }]);
    expect(site(moved.text).datum).toBe(21);
    expect(stripLocation(r.text).removed).toContain('site.datum');
    // the finished house is what it was
    const { datum: _datum, ...without } = loadHouse(set.text).house.site as any;
    expect(without).toEqual(loadHouse(house()).house.site as any);
    const off = await edit(at('h.yaml'), set.text, [{ op: 'site.set', datum: null }]);
    expect(site(off.text).datum).toBeUndefined();
  }));

  test('survey points that give it win over site.datum, with a warning', () => folder(async (_, at) => {
    const text = house({ heights: true, site: '  datum: 30\n' });
    const loaded = loadHouse(text);
    expect(loaded.warnings.join()).toContain('the survey points\' is used');
    expect(houseZero(loaded.house.site)).toEqual({ zero: 21, from: 'survey points' });
    const r = await edit(at('h.yaml'), text, [op()]);
    expect(r.r!.changes[0]).toMatchObject({ datum: 21, datum_from: 'survey points' });
    const given = await edit(at('h.yaml'), house({ heights: true }), [op({ datum: 22 })]);
    expect((given.r!.changes[0] as any).warnings.join()).toContain('the survey points keep theirs');
    expect(site(given.text).datum).toBeUndefined();
  }));

  test('the editor\'s height goes with the survey points, and site.datum goes', () => {
    const doc = HouseDocument.parse(house({ site: '  datum: 30\n' }));
    writeHeights(doc, { points: [], lines: [], vertices: 0, interval: null }, { zero: 22 });
    expect(doc.raw().site.registration.datum).toBe(22);
    expect(doc.raw().site.datum).toBeUndefined();
  });

  test('placed by site.geo needs by: "geo" and a file that says its system', () => folder(async (_, at) => {
    const text = house({ survey: false, site: '  geo: {lat: 59.325, lon: 18.07}\n' });
    expect((await edit(at('h.yaml'), text, [op({ datum: 21 })])).error).toContain('by: "geo"');
    expect((await edit(at('h.yaml'), text, [op({ datum: 21, by: 'geo' })])).error).toContain('give crs');
  }));
});
