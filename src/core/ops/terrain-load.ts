// terrain.import (#765): the ground from a heights file beside the house, so that a batch names the file instead of
// carrying its contours. The ground is made by the same function as `terrain import` (src/io/terrain-load.ts).
import type { CommandFiles } from '../../io/batch-files.ts';
import { heightsPathProblem } from '../../io/batch-files.ts';
import { placeHeights, placeHeightsByHand, type HeightSettings } from '../../io/terrain-load.ts';
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';

const fail = (message: string, field?: string): never => { throw new OpError(message, field); };

export function terrainImport(doc: HouseDocument, c: Record<string, unknown>, files: CommandFiles | undefined, len: (v: unknown, field: string, signed?: boolean) => number) {
  const path = heightsPathProblem(c.file);
  if (path) fail(path, 'file');
  if (!files) fail('terrain.import reads a file beside the house: it works with `home-studio edit` and the MCP dry_run and apply tools, not in proposals, alternatives or the editor', 'op');
  const num = (k: string) => (c[k] === undefined ? undefined : len(c[k], k, true));
  const text = (k: string) => (c[k] === undefined ? undefined : typeof c[k] === 'string' ? c[k] as string : fail(`${k} is a text`, k));
  if (c.replace !== undefined && typeof c.replace !== 'boolean') fail('replace is true or false', 'replace');
  const settings: HeightSettings = { zero: num('datum'), garden: num('garden_height'), interval: num('interval'), replace: c.replace as boolean | undefined, who: 'op',
    exclude: c.exclude === undefined ? undefined : outlines(c.exclude, len), keepClear: c.keep_clear === undefined ? undefined : names(c.keep_clear) };
  if (c.guess !== undefined && typeof c.guess !== 'boolean') fail('guess is true or false', 'guess');
  if (c.by !== undefined && c.by !== 'geo') fail('by is "geo" (place the file by site.geo); leave it out to use the survey points', 'by');
  let origin: [number, number] | undefined;
  if (c.origin !== undefined) {
    if (!Array.isArray(c.origin) || c.origin.length !== 2 || !c.origin.every((v) => typeof v === 'number' && Number.isFinite(v))) fail('origin is [E, N], where the house origin lies in the file', 'origin');
    origin = c.origin as [number, number];
    for (const k of ['units', 'crs', 'by', 'guess']) if (c[k] !== undefined) fail(`${k} goes with the survey points or site.geo, not with origin`, k);
  } else if (c.rotate !== undefined) fail('rotate goes with origin; the survey points give the rotation', 'rotate');
  if (c.rotate !== undefined && !(typeof c.rotate === 'number' && Number.isFinite(c.rotate))) fail('rotate is degrees', 'rotate');
  let file;
  try { file = files!.heights(c); } catch (e) { return fail((e as Error).message, 'file'); }
  try {
    if ('hand' in file) {
      const r = placeHeightsByHand(doc, file.hand, { ...settings, origin: origin!, rotate: c.rotate as number | undefined });
      return report(c.file as string, r.result, r.warnings);
    }
    const r = placeHeights(doc, file.placed, { ...settings, units: text('units'), crs: text('crs'), byGeo: c.by === 'geo', guessLevel: c.guess === true });
    return report(c.file as string, r.result, r.warnings);
  } catch (e) {
    return fail((e as Error).message, 'file');
  }
}

/** exclude: one outline [[x, y], ...] or a list of them, on the plan. */
function outlines(v: unknown, len: (v: unknown, field: string, signed?: boolean) => number): [number, number][][] {
  const bad = () => fail('exclude is a list of outlines, each three or more [x, y] on the plan ([] takes the stored ones away)', 'exclude');
  if (!Array.isArray(v)) return bad();
  const one = v.length > 0 && Array.isArray(v[0]) && !Array.isArray(v[0][0]);
  return (one ? [v] : v).map((o: unknown) => {
    if (!Array.isArray(o) || o.length < 3) return bad();
    return o.map((p: unknown) => (Array.isArray(p) && p.length === 2 ? [len(p[0], 'exclude', true), len(p[1], 'exclude', true)] as [number, number] : bad()));
  });
}
/** keep_clear: a garden feature's name or id, or a list of them. */
function names(v: unknown): string[] {
  const list = typeof v === 'string' ? [v] : v;
  if (!Array.isArray(list) || !list.every((n) => typeof n === 'string' && n.trim())) return fail('keep_clear is a list of garden features (their names or ids; [] takes the stored ones away)', 'keep_clear');
  return list as string[];
}

type Result = ReturnType<typeof placeHeights>['result'] | ReturnType<typeof placeHeightsByHand>['result'];

/** The change as the batch reports it, with a plain sentence of what came in. */
function report(file: string, r: Result, warnings: string[]) {
  const s = r.summary, many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
  const m = (v: number) => `${v.toFixed(2)} m`;
  const hand = s.kept, byHand = [hand.corners ? "the plot's corner heights" : '', hand.points ? many(hand.points, 'spot height', 'spot heights') : '',
    hand.lines ? many(hand.lines, 'contour line', 'contour lines') : '', hand.pads ? many(hand.pads, 'flat area', 'flat areas') : '', hand.sculpt ? 'the sculpting' : ''].filter(Boolean).join(', ');
  const from = { given: 'as given', 'survey points': 'from the survey points', 'site.datum': 'from site.datum', guessed: 'a guess: it is not known' }[r.zeroFrom as 'given'];
  const said = `From ${file}: ${many(s.lines, 'contour line', 'contour lines')} and ${many(s.points, 'spot height', 'spot heights')}, `
    + `ground from ${m(s.lowest)} to ${m(s.highest)} in the file's heights. The garden's level is taken as ${m(r.datum)}, so the house's zero is ${m(r.zero)} (${from}).`
    + (s.replaced ? ` Replaces ${many(s.replaced, 'height', 'heights')} of an earlier file.` : '')
    + (byHand ? ` Kept as made by hand: ${byHand}.` : '')
    + ('datumStored' in r ? ` site.datum is set to ${m(r.zero)}.` : '');
  const { extent: _e, ...counts } = s;
  return { file, said, garden_height: r.datum, datum: r.zero, datum_from: r.zeroFrom, ...counts, ...(warnings.length ? { warnings } : {}) };
}
