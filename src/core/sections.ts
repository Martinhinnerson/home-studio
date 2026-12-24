// Section cuts (A8, #221): `sections:` in the house file. Each is a vertical cut along a line in plan,
// seen to one side; src/export/section.ts draws it. Parsed here so the house carries them (House.sections).

import type { P2 } from './spec.ts';

export interface SectionCut {
  id: string;
  name: string;
  from: P2;
  to: P2;
  /** The side seen, standing at `from` and looking towards `to`. */
  look: 'left' | 'right';
  /** How far past the cut walls are drawn in view, metres. */
  depth: number;
  src: string;             // "sections[0]"
}

export const SECTION_DEPTH = 4;

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const xy = (v: unknown, at: string): P2 => {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) throw new Error(`${at} must be [x, y] in metres`);
  return [v[0], v[1]];
};

/** One cut from its raw mapping (also for a cut given on the command line). */
export function sectionOf(v: unknown, at: string): SectionCut {
  if (!isObj(v)) throw new Error(`${at} must be a mapping {id, from, to, look, depth}`);
  if (typeof v.id !== 'string' || !v.id.trim()) throw new Error(`${at}.id is required`);
  const from = xy(v.from, `${at}.from`), to = xy(v.to, `${at}.to`);
  if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 0.1) throw new Error(`${at}: from and to are less than 0.1 m apart`);
  const look = v.look ?? 'left';
  if (look !== 'left' && look !== 'right') throw new Error(`${at}.look is left or right (seen from 'from' towards 'to')`);
  const depth = v.depth ?? SECTION_DEPTH;
  if (typeof depth !== 'number' || !(depth > 0)) throw new Error(`${at}.depth must be a positive number of metres`);
  const id = v.id.trim();
  return { id, name: v.name != null ? String(v.name) : id, from, to, look, depth, src: at };
}

export function sectionsOf(raw: unknown): SectionCut[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error('sections must be a list');
  const out = raw.map((v, i) => sectionOf(v, `sections[${i}]`)), seen = new Set<string>();
  for (const s of out) { if (seen.has(s.id)) throw new Error(`sections: id '${s.id}' is used twice`); seen.add(s.id); }
  return out;
}
