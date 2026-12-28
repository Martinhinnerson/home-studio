// Putting an edited piece of furniture (#856) back in the house: the change for one thing or for all alike, in one
// edit of the document. The piece editor (src/app/piece-editor.ts) calls it inside ed.edit, so it is one undo step.
import type { HouseDocument } from './document.ts';
import { HOUSE_MODEL, type ModelSpec, type P3 } from './model-spec.ts';
import { addModel, setModel } from './ops/model.ts';
import { things, unpaint, useModel, writeModel } from './piece-from-item.ts';
import { applyRule, type SizeRule } from './piece-size.ts';
import type { Item } from './spec.ts';

export interface PieceSave {
  /** the piece as it was opened, and as it is now (its size already follows its parts) */
  first: ModelSpec;
  spec: ModelSpec;
  /** which of the first parts each part was, or null for a new one */
  from: readonly (number | null)[];
  /** the house model it was drawn with; none: it was drawn by code */
  model?: string;
  /** a free id for a model of its own */
  id: string;
  /** the thing that was opened, if one was */
  item?: Item;
  /** the thing's own colours were shown over the model's */
  painted?: boolean;
  /** the size the thing has in the house was worked into the piece when it was opened */
  worked?: boolean;
  /** the things that get it: the one alone, or all alike (the one first) */
  things: readonly Item[];
  /** true: only `item`, so a model others use as well is left alone */
  alone: boolean;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether anything in `spec` would be written. */
export const changed = (first: ModelSpec, spec: ModelSpec): boolean => !same(first, spec);

/** Returns the id of the model the piece is kept as. */
export function savePiece(doc: HouseDocument, s: PieceSave): string {
  const grow: SizeRule = { grow: s.spec.size.map((v, k) => v / s.first.size[k]!) as P3 };
  if (!s.model) {
    addModel(doc, s.id, s.spec);
    for (const it of s.things) useModel(doc, it.uid, s.id, { to: s.spec.size }, String(it.type || 'box'));
    return s.id;
  }
  if (s.alone && s.item) {
    addModel(doc, s.id, s.spec);
    useModel(doc, s.item.uid, s.id, s.worked ? { to: s.spec.size } : sized(doc, s.item, grow), String(s.item.type || 'box'));
    unpaint(doc, doc.findItem(s.item.uid)!.path);
    return s.id;
  }
  const own = doc.raw().models?.[s.model] as ModelSpec | undefined, spec = structuredClone(s.spec);
  if (s.item && s.painted && own) {
    // its own colours stay its own while they are not touched; a changed one becomes the piece's, for everything that uses it
    if (same(s.first.materials, spec.materials)) spec.materials = structuredClone(own.materials);
    else unpaint(doc, doc.findItem(s.item.uid)!.path);
  }
  writeModel(doc, s.model, spec, s.from);
  setModel(doc, s.model, spec);                                   // checked by the format's own rules
  for (const it of s.things) {
    const rule: SizeRule = s.worked && it.uid === s.item?.uid ? { to: spec.size } : sized(doc, it, grow), hit = doc.findItem(it.uid);
    if (!hit) continue;
    const next = applyRule(hit.item, rule);
    if (next && !same(next, hit.item.size)) doc.set([...hit.path, 'size'], next);
  }
  return s.model;
}

/** A thing whose size comes from its component gets one of its own when the piece grows. */
function sized(doc: HouseDocument, it: Item, rule: SizeRule): SizeRule {
  const raw = doc.findItem(it.uid)?.item;
  if (!raw || raw.size || !raw.component || !it.size || !('grow' in rule) || rule.grow.every((v) => Math.abs(v - 1) < 1e-9)) return rule;
  const [w, d, h] = it.size;
  return { to: [w! * rule.grow[0], d! * rule.grow[1], (h ?? 1) * rule.grow[2]].map((v) => Math.round(v * 1000) / 1000) as P3 };
}

/** The things of the house drawn with house model `id`. */
export const usersOf = (house: Parameters<typeof things>[0], id: string): Item[] => things(house).filter((x) => x.model === HOUSE_MODEL + id);
