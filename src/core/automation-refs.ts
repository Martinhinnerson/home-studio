// What a draft (automation-draft.ts) names in the model. A file of its own: "Related" reads it as soon as a house is open,
// the rest comes with Live (#985).
import type { Draft } from './automation-draft.ts';

export const TRIGGERS = ['motion', 'occupied', 'vacant', 'opened', 'closed', 'pressed', 'sun', 'time'] as const;
export const ACTIONS = ['turn_on', 'turn_off', 'toggle'] as const;

export const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
/** The one key of a spec that names its kind, e.g. `motion` in {motion: ground/hall}. */
export const kindOf = (spec: Record<string, any>, kinds: readonly string[]) => Object.keys(spec).find((k) => kinds.includes(k));
export const list = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

/** Every model reference in a draft, with where. */
export function draftRefs(d: Draft): { at: string; ref: string; set: (id: string) => void }[] {
  const out: { at: string; ref: string; set: (id: string) => void }[] = [];
  d.trigger.forEach((s, i) => { const k = isObj(s) && kindOf(s, TRIGGERS); if (k && k !== 'sun' && k !== 'time' && typeof s[k] === 'string') out.push({ at: `trigger[${i}]`, ref: s[k], set: (id) => { s[k] = id; } }); });
  d.conditions.forEach((s, i) => {
    if (!isObj(s)) return;
    if (typeof s.dark === 'string') out.push({ at: `conditions[${i}]`, ref: s.dark, set: (id) => { s.dark = id; } });
    if (typeof s.sensor === 'string') out.push({ at: `conditions[${i}]`, ref: s.sensor, set: (id) => { s.sensor = id; } });
  });
  d.actions.forEach((s, i) => {
    const k = isObj(s) && kindOf(s, ACTIONS);
    if (!k) return;
    const many = Array.isArray(s[k]);
    list(s[k]).forEach((r, j) => { if (typeof r === 'string') out.push({ at: `actions[${i}]`, ref: r, set: (id) => { if (many) s[k][j] = id; else s[k] = id; } }); });
  });
  return out;
}
