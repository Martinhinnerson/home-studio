// #224: underlay calibration maths, the underlay.set/remove commands, the path check, and that the image is
// invisible to everything that is built or exported.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync as read, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirReader, dirWriter } from '../src/app/files.ts';
import { copyImages, underlayImages, underlayPdfs } from '../src/app/underlay-save.ts';
import { alignLine, corners, cropDrag, cropProblem, fromImage as fromImage_, lineUp, moveBy, scaleByPoints, toImage, underlayPathProblem, drawnWidth, parseSource, pdfRasterScale, sourceName, sourceProblem, type Placement, type Pt } from '../src/core/underlay.ts';
import { HouseDocument, normalize, validate } from '../src/core/index.ts';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { writeIfc } from '../src/export/ifc.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import { planSvg } from '../src/app/plan.ts';
import { referenceSvg, underlaySvg } from '../src/app/underlay.ts';
import { imageKind, storeImage, underlayName } from '../src/app/underlay-files.ts';
import { inventory } from '../src/io/asset-inventory.ts';
import { dependencyPaths } from '../src/io/project-deps.ts';
import type { Source } from '../src/app/files.ts';
import { createRequire } from 'node:module';
import { relinkAssets } from '../src/io/project-format.ts';
import { pdfjsFiles } from '../src/app/pdfjs-server.ts';

const TEXT = '# keep me\n' + readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const floorId = String(HouseDocument.parse(TEXT).raw().floors[0].id);
const run = (text: string, cmds: Record<string, unknown>[]) => {
  const doc = HouseDocument.parse(text);
  applyCommands(doc, cmds as unknown as EditCommand[]);
  return doc;
};
const SET = { op: 'underlay.set', floor: floorId, image: 'references/plan.png', at: [3, 2], width: 12 };
const close = (a: Pt, b: Pt) => { expect(a[0]).toBeCloseTo(b[0], 9); expect(a[1]).toBeCloseTo(b[1], 9); };

/** A picked point stays on the same image pixel: its offset from the centre in the image's own frame, over the width. */
const onImage = (p: Placement, q: Pt): Pt => {
  const t = -p.rot * Math.PI / 180, x = q[0] - p.at[0], y = q[1] - p.at[1];
  return [(x * Math.cos(t) - y * Math.sin(t)) / p.width, (x * Math.sin(t) + y * Math.cos(t)) / p.width];
};
const fromImage = (p: Placement, u: Pt): Pt => {
  const t = p.rot * Math.PI / 180, x = u[0] * p.width, y = u[1] * p.width;
  return [p.at[0] + x * Math.cos(t) - y * Math.sin(t), p.at[1] + x * Math.sin(t) + y * Math.cos(t)];
};

describe('underlay calibration', () => {
  const p: Placement = { at: [5, 4], width: 10, rot: 12 };

  test('two points and a distance set the scale; the first point stays put', () => {
    const a: Pt = [2, 3], b: Pt = [6, 6];                    // 5 m apart now
    const q = scaleByPoints(p, a, b, 8);
    expect(q.width).toBeCloseTo(16, 9);
    expect(q.rot).toBe(12);
    close(fromImage(q, onImage(p, a)), a);
    const b2 = fromImage(q, onImage(p, b));
    expect(Math.hypot(b2[0] - a[0], b2[1] - a[1])).toBeCloseTo(8, 9);
    expect(() => scaleByPoints(p, a, a, 1)).toThrow(/different/);
    expect(() => scaleByPoints(p, a, b, 0)).toThrow(/more than 0/);
  });

  for (const [to, a, b] of [['horizontal', [1, 1], [5, 1.4]], ['horizontal', [5, 1.4], [1, 1]], ['vertical', [2, 1], [1.8, 6]], ['vertical', [1.8, 6], [2, 1]]] as const) {
    test(`a picked line becomes ${to} by the smallest turn (${a} to ${b})`, () => {
      const q = alignLine(p, [...a], [...b], to);
      const a2 = fromImage(q, onImage(p, [...a])), b2 = fromImage(q, onImage(p, [...b]));
      close(a2, [...a]);
      expect(to === 'horizontal' ? b2[1] - a2[1] : b2[0] - a2[0]).toBeCloseTo(0, 9);
      expect(Math.abs(q.rot - p.rot)).toBeLessThan(10);
      expect(q.width).toBe(10);
    });
  }

  test('move and corners', () => {
    expect(moveBy(p, [1, 1], [2, 4]).at).toEqual([6, 7]);
    const c = corners({ at: [0, 0], width: 4, rot: 90 }, 0.5);
    close(c[0], [-1, -2]);                                   // top left turned a quarter counter-clockwise
    close(c[2], [1, 2]);
  });
});

describe('underlay commands and format', () => {
  test('set writes a small mapping, keeps comments, and later only what changes; remove deletes it', () => {
    let doc = run(TEXT, [SET]);
    expect(doc.toString().startsWith('# keep me\n')).toBe(true);
    expect(doc.raw().floors[0].underlay).toEqual({ image: 'references/plan.png', at: [3, 2], width: 12 });
    expect(validate(doc.raw())).toEqual([]);
    expect(doc.house().floors[0].underlay).toEqual({ image: 'references/plan.png', at: [3, 2], width: 12, rot: 0, opacity: 0.5, locked: false });
    doc = run(doc.toString(), [{ op: 'underlay.set', floor: floorId, rot: 361.5, opacity: 0.8, locked: true }]);
    expect(doc.raw().floors[0].underlay).toEqual({ image: 'references/plan.png', at: [3, 2], width: 12, rot: 1.5, opacity: 0.8, locked: true });
    doc = run(doc.toString(), [{ op: 'underlay.set', floor: floorId, rot: 0, opacity: 0.5, locked: false }]);
    expect(Object.keys(doc.raw().floors[0].underlay)).toEqual(['image', 'at', 'width']);
    doc = run(doc.toString(), [{ op: 'underlay.remove', floor: floorId }]);
    expect(doc.toString()).toBe(TEXT);
  });

  test('refusals', () => {
    expect(() => run(TEXT, [{ op: 'underlay.set', floor: floorId, width: 3 }])).toThrow(/image and width/);
    expect(() => run(TEXT, [{ ...SET, width: 0 }])).toThrow(/width/);
    expect(() => run(TEXT, [{ ...SET, opacity: 2 }])).toThrow(/opacity/);
    expect(() => run(TEXT, [{ ...SET, floor: 'nope' }])).toThrow(/no floor/);
    expect(() => run(TEXT, [{ op: 'underlay.remove', floor: floorId }])).toThrow(/no underlay/);
    expect(() => run(TEXT, [{ ...SET, colour: 'red' }])).toThrow(/unknown field/);
  });

  for (const bad of ['../plan.png', 'references/../../plan.png', '/etc/plan.png', 'C:/plan.png', 'a\\b.png', 'http://x/plan.png', 'data:image/png;base64,AAAA', 'references/plan.pdf', 'references/token.png']) {
    test(`a path outside the house folder or not an image is refused: ${bad}`, () => {
      expect(underlayPathProblem(bad)).toBeTruthy();
      expect(() => run(TEXT, [{ ...SET, image: bad }])).toThrow(/image/);
      const raw = run(TEXT, [SET]).raw();
      raw.floors[0].underlay.image = bad;
      expect(() => normalize(raw)).toThrow(/underlay/);
    });
  }

  test('archives carry the image, and the inventory does not count it as a texture', () => {
    const raw = run(TEXT, [SET]).raw();
    expect(dependencyPaths(raw)).toContain('references/plan.png');
    const inv = inventory(raw, new Map([['references/plan.png', PNG]]));
    expect(inv.assets.find((a) => a.path === 'references/plan.png')).toMatchObject({ kind: 'other', status: 'ok' });
    expect(inv.totals.textureBytes).toBe(0);
  });
});

test('the built model and exported drawings are byte-identical with and without an underlay', async () => {
  const hash = async (text: string) => {
    const house = HouseDocument.parse(text).house();
    const r = await build(house, { readFile: async (p) => { throw new Error(`build read ${p}`); }, now: new Date(0) });
    return [writeHouseGlb(r), JSON.stringify(r.twin), JSON.stringify(r.building), writeIfc(house, r, { name: 'u', now: new Date(0) }),
      drawingSvg(house).svg, planSvg(house.floors[0])].map((x) => createHash('sha1').update(x).digest('hex'));
  };
  const withIt = run(TEXT, [{ ...SET, rot: 3 }]).toString();
  expect(await hash(withIt)).toEqual(await hash(TEXT));
});

test('the plan markup never takes the pointer and keeps a missing image’s place', () => {
  const u = { image: 'references/a&b.png', at: [1, 2] as Pt, width: 4, rot: 5, opacity: 0.4, locked: true };
  const shown = underlaySvg(u, { url: 'blob:x', aspect: 0.5 });
  expect(shown).toContain('pointer-events="none"');
  expect(shown).toContain('width="4" height="2"');
  expect(shown).toContain('translate(1 2) rotate(5) scale(1 -1)');
  expect(underlaySvg(u, 'missing')).toContain('Image missing: references/a&amp;b.png');
});

const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpA2QAAAABJRU5ErkJggg==', 'base64'));

describe('storing the picked image', () => {
  const files = new Map<string, Uint8Array>();
  const source = (writeFile?: Source['writeFile']): Source => ({ name: 'house.yaml', label: 'x', writeFile,
    readFile: async (p) => { const b = files.get(p); if (!b) throw new Error('none'); return b; } });

  test('only PNG, JPEG and WebP; a safe name under references/', async () => {
    expect(imageKind(PNG)).toBe('png');
    expect(imageKind(new TextEncoder().encode('%PDF-1.7 nothing here at all'))).toBeNull();
    await expect(storeImage(source(), 'plan.pdf', new Uint8Array([1, 2, 3]))).rejects.toThrow(/PNG, JPEG or WebP/);
    expect(underlayName('../Ö Plan (1).PNG', 'png')).toBe('references/o-plan-1.png');
    expect(underlayName('secret.png', 'png')).toBe('references/plan.png');
  });

  test('written next to the house, never over a different file', async () => {
    files.clear();
    const s = source(async (p, b) => { files.set(p, b); });
    expect(await storeImage(s, 'plan.png', PNG)).toEqual({ path: 'references/plan.png', written: true });
    expect(await storeImage(s, 'plan.png', PNG)).toEqual({ path: 'references/plan.png', written: true });
    const other = new Uint8Array([...PNG, 0]);
    expect(await storeImage(s, 'plan.png', other)).toEqual({ path: 'references/plan-2.png', written: true });
    expect(files.get('references/plan.png')).toBe(PNG);
  });

  test('where nothing can be written it is held in memory and said so', async () => {
    files.clear();
    const s = source(async () => { throw new Error('no permission'); });
    expect(await storeImage(s, 'plan.png', PNG)).toEqual({ path: 'references/plan.png', written: false, why: 'no permission' });
    expect(await s.readFile('references/plan.png')).toBe(PNG);
    expect((await storeImage(s, 'plan.png', PNG)).written).toBe(false);      // still only in memory
    expect(files.size).toBe(0);
  });
});

// #377: no server route writes a house's files, and a browser asks a person before it writes a real folder, so
// the app's folder reader and writer run here over a real folder on disk, through a handle backed by node:fs.
function diskDir(path: string): FileSystemDirectoryHandle {
  const missing = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });
  const is = (p: string, kind: 'isFile' | 'isDirectory') => { try { return statSync(p)[kind](); } catch { return false; } };
  return {
    async getDirectoryHandle(name: string, o?: { create?: boolean }) {
      const p = join(path, name);
      if (o?.create) mkdirSync(p, { recursive: true });
      if (!is(p, 'isDirectory')) throw missing();
      return diskDir(p);
    },
    async getFileHandle(name: string, o?: { create?: boolean }) {
      const p = join(path, name);
      if (!is(p, 'isFile')) { if (!o?.create) throw missing(); writeFileSync(p, ''); }
      return {
        getFile: async () => new Blob([read(p)]),
        createWritable: async () => ({ write: async (b: Uint8Array) => writeFileSync(p, b), close: async () => {} }),
      };
    },
  } as unknown as FileSystemDirectoryHandle;
}

describe('underlay images in a folder on disk', () => {
  const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);

  test('each floor\'s image once, refused paths left out', () => {
    const u = (image: string) => ({ underlay: { image } });
    expect(underlayImages({ floors: [u('references/a.png'), {}, u('references/a.png'), u('../x.png'), u('b.jpg')] })).toEqual(['references/a.png', 'b.jpg']);
  });

  test('written, read back, copied to another folder; a different file there is never overwritten', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hs-under-disk-'));
    try {
      for (const d of ['from', 'to', 'taken/references']) mkdirSync(join(root, d), { recursive: true });
      writeFileSync(join(root, 'taken/references/plan.png'), 'mine');
      await dirWriter(diskDir(join(root, 'from')))('references/plan.png', bytes);
      expect(new Uint8Array(read(join(root, 'from/references/plan.png')))).toEqual(bytes);
      const from = dirReader(diskDir(join(root, 'from')));
      expect(await copyImages(['references/plan.png'], from, diskDir(join(root, 'to')))).toEqual({ copied: ['references/plan.png'], failed: [] });
      expect(new Uint8Array(read(join(root, 'to/references/plan.png')))).toEqual(bytes);
      const taken = await copyImages(['references/plan.png', 'gone.png'], from, diskDir(join(root, 'taken')));
      expect(taken.copied).toEqual([]);
      expect(taken.failed.map((f) => f.why)).toEqual(['a different file of that name is already there', 'the file cannot be read here']);
      expect(read(join(root, 'taken/references/plan.png'), 'utf8')).toBe('mine');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

// #225: crop, lining up with another floor, and the faint reference of another floor.
describe('cropping', () => {
  const p: Placement = { at: [5, 4], width: 10, rot: 30 };

  test('fractions and house points go both ways, and the kept corners are inside the whole', () => {
    for (const f of [[0, 0], [1, 1], [0.25, 0.8]] as Pt[]) close(toImage(p, 0.6, fromImage_(p, 0.6, f)), f);
    const flat = { at: [0, 0] as Pt, width: 10, rot: 0 };
    corners(flat, 0.5, [0.1, 0.2, 0.3, 0]).forEach((c, i) => close(c, ([[-4, 1.5], [2, 1.5], [2, -2.5], [-4, -2.5]] as Pt[])[i]));
  });

  test('a handle moves only its edges and stops short of the other side', () => {
    expect(cropDrag([0, 0, 0, 0], -1, -1, [0.2, 0.3])).toEqual([0.2, 0.3, 0, 0]);
    expect(cropDrag([0.2, 0, 0, 0], 1, 0, [0.9, 0.5])).toEqual([0.2, 0, 0.1, 0]);
    expect(cropDrag([0.2, 0, 0, 0], 1, 0, [0, 0])).toEqual([0.2, 0, 0.75, 0]);
    expect(cropDrag([0.2, 0.1, 0.1, 0], -1, 0, [-3, 0])).toEqual([0, 0.1, 0.1, 0]);
    expect(cropProblem(cropDrag([0, 0, 0, 0], 0, 1, [0, -5]))).toBeNull();
  });

  test('written to the house, dropped when the picture is whole again, refused when it cuts too much', () => {
    let doc = run(TEXT, [SET, { op: 'underlay.set', floor: floorId, crop: [0.1, 0, 0.25, 0.05] }]);
    expect(doc.toString().startsWith('# keep me\n')).toBe(true);
    expect(doc.raw().floors[0].underlay).toEqual({ image: 'references/plan.png', at: [3, 2], width: 12, crop: [0.1, 0, 0.25, 0.05] });
    expect(validate(doc.raw())).toEqual([]);
    expect(doc.house().floors[0].underlay).toMatchObject({ at: [3, 2], width: 12, crop: [0.1, 0, 0.25, 0.05] });
    expect(HouseDocument.parse(doc.toString()).toString()).toBe(doc.toString());
    doc = run(doc.toString(), [{ op: 'underlay.set', floor: floorId, crop: [0, 0, 0, 0] }]);
    expect(doc.toString()).toBe(run(TEXT, [SET]).toString());
    for (const bad of [[0.5, 0, 0.5, 0], [-0.1, 0, 0, 0], [0, 0, 0], 'left', [0, Number.NaN, 0, 0]]) {
      expect(cropProblem(bad)).toBeTruthy();
      expect(() => run(TEXT, [{ ...SET, crop: bad }])).toThrow(/crop/);
    }
    const raw = run(TEXT, [SET]).raw();
    raw.floors[0].underlay.crop = [0.9, 0, 0.9, 0];
    expect(() => normalize(raw)).toThrow(/crop/);
  });

  test('only the kept part is drawn, at the same place and size', () => {
    const u = { image: 'a.png', at: [1, 2] as Pt, width: 4, rot: 0, opacity: 0.4, locked: false, crop: [0.25, 0, 0, 0.5] as [number, number, number, number] };
    const svg = underlaySvg(u, { url: 'blob:x', aspect: 0.5 });
    expect(svg).toContain('<svg x="-1" y="-1" width="3" height="1" viewBox="-1 -1 3 1"');
    expect(svg).toContain('width="4" height="2"');
    expect(svg).not.toContain('underlay-cut');
    expect(underlaySvg(u, { url: 'blob:x', aspect: 0.5 }, true)).toContain('underlay-cut');
  });
});

describe('lining up with another floor', () => {
  const p: Placement = { at: [5, 4], width: 10, rot: 12 };
  // where the same two picture places really are: turned 40 degrees, 1.5 times larger, somewhere else
  const want: Placement = { at: [-2, 7], width: 15, rot: 52 };
  const marks: [Pt, Pt] = [[0.2, 0.3], [0.8, 0.7]];
  const on = (q: Placement) => marks.map((f) => fromImage_(q, 0.75, f)) as [Pt, Pt];

  test('two point pairs give position, rotation and scale', () => {
    const q = lineUp(p, on(p), on(want), false);
    close(q.at, want.at);
    expect(q.width).toBeCloseTo(15, 9);
    expect(q.rot).toBeCloseTo(52, 9);
    expect(q.factor).toBeCloseTo(1.5, 9);
  });

  test('with the scale kept only position and rotation change, the difference shared between both ends', () => {
    const q = lineUp(p, on(p), on(want), true);
    expect(q.width).toBe(10);
    expect(q.rot).toBeCloseTo(52, 9);
    const [a, b] = on(q), [c, d] = on(want);
    close([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2]);
    expect(Math.hypot(a[0] - c[0], a[1] - c[1])).toBeCloseTo(Math.hypot(b[0] - d[0], b[1] - d[1]), 9);
  });

  test('points in the same place are refused, saying which picture', () => {
    const two: [Pt, Pt] = [[0, 0], [3, 0]], one: [Pt, Pt] = [[1, 1], [1.01, 1]];
    expect(() => lineUp(p, one, two, false)).toThrow(/this picture are in the same place/);
    expect(() => lineUp(p, two, one, true)).toThrow(/other floor are in the same place/);
    expect(() => lineUp(p, [[0, 0], [Number.NaN, 0]], two, true)).toThrow(/same place/);
  });
});

test('a reference floor is a faint picture and walls of its own, never taking the pointer or the walls’ ids', () => {
  const house = HouseDocument.parse(TEXT).house();
  const u = { image: 'b.png', at: [1, 2] as Pt, width: 4, rot: 0, opacity: 0.9, locked: false };
  const svg = referenceSvg(house.floors[0], u, { url: 'blob:y', aspect: 1 }, false);
  expect(svg).toContain('class="plan-reference" pointer-events="none"');
  expect(svg).toContain('class="reference-image"');
  expect(svg).toContain('opacity="0.3"');
  expect(svg).toContain('class="reference-walls"');
  expect(svg).not.toContain('data-src');
  expect(svg).not.toContain('plan-walls');
  expect(referenceSvg(null, undefined, null, false)).toBe('');
});

test('no export or drawing holds a reference picture, cropped or not, on any floor', async () => {
  const floors = HouseDocument.parse(TEXT).raw().floors.map((f: any) => String(f.id));
  const text = run(TEXT, floors.map((floor: string, i: number) => ({ ...SET, floor, image: `references/level-${i}.png`, crop: [0.1, 0.1, 0.1, 0.1] }))).toString();
  const all = async (t: string) => {
    const house = HouseDocument.parse(t).house();
    const r = await build(house, { readFile: async (p) => { throw new Error(`build read ${p}`); }, now: new Date(0) });
    return [Buffer.from(writeHouseGlb(r)).toString('latin1'), JSON.stringify(r.twin), JSON.stringify(r.building), writeIfc(house, r, { name: 'u', now: new Date(0) }),
      drawingSvg(house).svg, ...house.floors.map((f) => planSvg(f))];
  };
  const out = await all(text);
  for (const o of out) expect(String(o)).not.toMatch(/references\/|level-\d\.png|<image|reference-/);
  expect(out).toEqual(await all(TEXT));
});

// #477: a PDF page as the underlay. The browser does the drawing (test/browser/underlay-pdf.ts).
describe('underlay from a PDF', () => {
  const source = 'references/plan.pdf#page=2';
  const of = (doc: HouseDocument) => doc.raw().floors[0].underlay;

  test('the source names a PDF beside the house, or only its name', () => {
    expect(parseSource(source)).toEqual({ file: 'references/plan.pdf', page: 2, stored: true });
    expect(parseSource('My plan.pdf')).toEqual({ file: 'My plan.pdf', page: 1, stored: false });
    for (const ok of [source, 'plan.PDF', 'assets/references/a b.pdf#page=200']) expect(sourceProblem(ok)).toBeNull();
    for (const bad of ['', 4, 'plan.png', '../plan.pdf#page=2', '/abs/plan.pdf', 'https://example.invalid/a.pdf', 'file:plan.pdf', 'secret.pdf', 'plan.pdf#page=0', 'plan.pdf#page=2&x=1'])
      expect(sourceProblem(bad)).not.toBeNull();
    expect(sourceName('Plan: ground #1.pdf')).toBe('Plan- ground -1.pdf');
    expect(sourceName('../../scan')).toBe('..-..-scan.pdf');
    expect(sourceProblem(sourceName('../../scan'))).toBeNull();
    expect(sourceName('password.pdf')).toBe('plan.pdf');
  });

  test('about 200 dpi with the longest side capped; a stated scale gives the width from the paper', () => {
    expect(pdfRasterScale(842, 595)).toBeCloseTo(200 / 72, 9);
    expect(pdfRasterScale(3370, 2384) * 3370).toBeCloseTo(4096, 6);      // A0
    expect(drawnWidth(842, 100)).toBeCloseTo(29.7039, 3);                // 297 mm of paper at 1:100
  });

  test('set with the image, checked, kept when only the placement changes, gone with another image', () => {
    const doc = run(TEXT, [{ ...SET, source }]);
    expect(of(doc).source).toBe(source);
    expect(normalize(doc.raw()).floors[0].underlay!.source).toBe(source);
    expect(validate(doc.raw())).toEqual([]);
    applyCommands(doc, [{ op: 'underlay.set', floor: floorId, width: 9 }] as unknown as EditCommand[]);
    expect(of(doc).source).toBe(source);
    applyCommands(doc, [{ op: 'underlay.set', floor: floorId, image: 'references/other.png' }] as unknown as EditCommand[]);
    expect(of(doc).source).toBeUndefined();
    applyCommands(doc, [{ op: 'underlay.set', floor: floorId, source }] as unknown as EditCommand[]);
    applyCommands(doc, [{ op: 'underlay.set', floor: floorId, source: null }] as unknown as EditCommand[]);
    expect(of(doc).source).toBeUndefined();
    expect(doc.toString().startsWith('# keep me')).toBe(true);
    expect(() => run(TEXT, [{ ...SET, source: '../x.pdf' }])).toThrow(/source/);
    const raw = run(TEXT, [SET]).raw();
    raw.floors[0].underlay.source = 'x.exe';
    expect(() => normalize(raw)).toThrow(/source/);
  });

  test('the PDF is not a file the house needs, and moves with a project\'s assets', () => {
    const doc = run(TEXT, [{ ...SET, source }]);
    expect(dependencyPaths(doc.raw())).not.toContain('references/plan.pdf');
    expect(underlayPdfs(doc.raw())).toEqual(['references/plan.pdf']);
    expect(underlayPdfs(run(TEXT, [{ ...SET, source: 'plan.pdf#page=2' }]).raw())).toEqual([]);
    const moved = relinkAssets(doc.toString(), 'in');
    expect(moved.text).toContain('assets/references/plan.pdf#page=2');
    expect(relinkAssets(moved.text, 'out').text).toBe(doc.toString());
  });

  test('pdf.js is served as its own files, without the sandbox that would run a PDF\'s scripts', () => {
    const served = pdfjsFiles();
    for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs', 'LICENSE', 'wasm/jbig2.wasm', 'wasm/LICENSE_JBIG2', 'standard_fonts/LiberationSans-Regular.ttf']) expect(served.has(f)).toBe(true);
    expect([...served.keys()].filter((f) => /sandbox|quickjs/i.test(f))).toEqual([]);
    for (const from of served.values()) expect(statSync(from).isFile()).toBe(true);
  });

  test('the native canvas package pdf.js lists as optional is not installed', () => {
    const require = createRequire(Bun.resolveSync('pdfjs-dist/package.json', import.meta.dir));
    const stub = require('@napi-rs/canvas/package.json');
    expect(stub.private).toBe(true);
    expect(stub.optionalDependencies).toBeUndefined();
  });
});
