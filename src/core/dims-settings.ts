// A floor's `dimensions:` block (#229): manual changes to the automatic plan dimensions
// (src/core/auto-dims.ts). Checked here, without geometry, so the loader can read it.
import type { Side } from './spec.ts';
import { linkedRaw, type LinkedDim, type LinkedDimDef } from './linked-dims.ts';

export interface ManualChain { key: string; points: [number, number][]; side?: Side; offset?: number }
export interface DimAdjust { tier?: number; offset?: number; at?: number }
export interface DimSettings {
  hide: string[]; adjust: Record<string, DimAdjust>; chains: ManualChain[];
  /** Saved associative dimensions (#227), measured on the floor by normalize (src/core/linked-dims.ts). */
  linked?: LinkedDim[];
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const KEY_RE = /^[\w:.\-]{1,80}$/;
const SIDE_SET = new Set(['n', 's', 'e', 'w']);

/** Check a floor's `dimensions:` block as written in the file and return it cleaned (lengths as
 *  numbers). `fail` throws. Used by the loader and by floor.set. */
export function dimensionsRaw(v: unknown, fail: (m: string) => never): { hide?: string[]; adjust?: Record<string, DimAdjust>; chains?: ManualChain[]; linked?: LinkedDimDef[] } {
  if (!isObj(v)) fail('dimensions is a mapping: hide, adjust, chains, linked');
  const out: ReturnType<typeof dimensionsRaw> = {};
  for (const k of Object.keys(v)) if (!['hide', 'adjust', 'chains', 'linked'].includes(k)) fail(`dimensions.${k}: use hide, adjust, chains or linked`);
  if (v.linked !== undefined && v.linked !== null) out.linked = linkedRaw(v.linked, fail);   // #227
  const key = (k: unknown, where: string) => {
    if (typeof k !== 'string' || !KEY_RE.test(k)) fail(`${where}: a chain key like ext:s, open:walls.2 or room:hall:w`);
    return k as string;
  };
  const num = (x: unknown, where: string) => {
    if (typeof x !== 'number' || !Number.isFinite(x)) fail(`${where} is a number`);
    return x as number;
  };
  if (v.hide !== undefined && v.hide !== null) {
    if (!Array.isArray(v.hide)) fail('dimensions.hide is a list of chain keys');
    out.hide = v.hide.map((k: unknown, i: number) => key(k, `dimensions.hide[${i}]`));
  }
  if (v.adjust !== undefined && v.adjust !== null) {
    if (!isObj(v.adjust)) fail('dimensions.adjust maps a chain key to {tier, offset, at}');
    out.adjust = {};
    for (const [k, a] of Object.entries(v.adjust)) {
      key(k, `dimensions.adjust.${k}`);
      if (!isObj(a)) fail(`dimensions.adjust.${k} is {tier, offset, at}`);
      const o: DimAdjust = {};
      for (const [f, x] of Object.entries(a)) {
        if (f === 'tier') { const t = num(x, `dimensions.adjust.${k}.tier`); if (t < 0 || t > 9 || t !== Math.round(t)) fail(`dimensions.adjust.${k}.tier is 0 to 9`); o.tier = t; }
        else if (f === 'offset' || f === 'at') o[f] = num(x, `dimensions.adjust.${k}.${f}`);
        else fail(`dimensions.adjust.${k}.${f}: use tier, offset or at`);
      }
      out.adjust[k] = o;
    }
  }
  if (v.chains !== undefined && v.chains !== null) {
    if (!Array.isArray(v.chains)) fail('dimensions.chains is a list of {key, points, side, offset}');
    const seen = new Set<string>();
    out.chains = v.chains.map((c: unknown, i: number) => {
      const where = `dimensions.chains[${i}]`;
      if (!isObj(c)) fail(`${where} is {key, points, side, offset}`);
      for (const f of Object.keys(c)) if (!['key', 'points', 'side', 'offset'].includes(f)) fail(`${where}.${f}: use key, points, side or offset`);
      const k = c.key === undefined ? `manual:${i + 1}` : key(c.key, `${where}.key`);
      if (seen.has(k)) fail(`${where}: the key '${k}' is used twice`);
      seen.add(k);
      if (!Array.isArray(c.points) || c.points.length < 2) fail(`${where}.points: at least two [x, y]`);
      const points = c.points.map((p: unknown, j: number) => {
        if (!Array.isArray(p) || p.length !== 2) fail(`${where}.points[${j}] is [x, y]`);
        return [num(p[0], `${where}.points[${j}]`), num(p[1], `${where}.points[${j}]`)] as [number, number];
      });
      const m: ManualChain = { key: k, points };
      if (c.side !== undefined && c.side !== null) { if (!SIDE_SET.has(c.side)) fail(`${where}.side is n, s, e or w`); m.side = c.side; }
      if (c.offset !== undefined) m.offset = num(c.offset, `${where}.offset`);
      return m;
    });
  }
  return out;
}

/** The loader's form: wall ids in keys (open:<id>) turned into the wall's position (open:walls.i). */
export function dimsSettings(v: unknown, wallIds: (string | undefined)[], fail: (m: string) => never): DimSettings {
  const r = dimensionsRaw(v, fail);
  const pos = new Map<string, string>();
  wallIds.forEach((id, i) => { if (id) pos.set(id, `walls.${i}`); });
  const fix = (k: string) => {
    const m = /^open:(.+)$/.exec(k);
    return m && pos.has(m[1]) ? `open:${pos.get(m[1])}` : k;
  };
  const adjust: Record<string, DimAdjust> = {};
  for (const [k, a] of Object.entries(r.adjust ?? {})) adjust[fix(k)] = a;
  return { hide: (r.hide ?? []).map(fix), adjust, chains: r.chains ?? [], ...(r.linked?.length ? { linked: r.linked.map((d) => ({ ...d, value: null, walls: [] })) } : {}) };
}
