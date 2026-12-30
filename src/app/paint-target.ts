// What a click with Paint colours on the thing under the pointer (#994): its name, the material it has now and how the new
// one is written. Walls, floors and ceilings are the tool's own (tool-paint.ts). Which key colours a piece is in
// core/paint-parts.ts. A click paints the thing itself, never the component it shares with others.
import { paint } from '#paint';
import type { HouseDocument } from '../core/document.ts';
import { CHIMNEY_DEFAULTS } from '../core/chimneys.ts';
import { ownModelData, paintParts, wholePiece, type ModelData } from '../core/paint-parts.ts';
import type { Item } from '../core/spec.ts';
import { kitchenPartAt } from '../geom/furniture-built-in.ts';
import { load } from '../geom/furniture-library.ts';
import type { Editor, Selection } from './editor.ts';
import { msg, t } from './i18n.ts';
import { isChimneySrc } from './plan-chimney.ts';
import { itemWords, noColourWords } from './paint-shown.ts';

/** Nothing is written, and this is why. */
export interface NotPainted { why: string }
/** What the `paint` command is told to paint (core/ops/paint.ts). */
export interface PaintAt { target: string | string[]; part?: string; side?: string; at?: number; /** the room it is seen from */ room?: string }
export interface PaintTarget {
  at: PaintAt;
  /** the material it is drawn with, when known */
  now: string | undefined;
  /** writes the new one on this thing only; null: back to the original */
  write: (d: HouseDocument, material: string | null) => void;
  /** what to say when it is done */
  done: () => string;
}

const to = (at: PaintAt, now: string | undefined, done: PaintTarget['done']): PaintTarget => ({ at, now, done, write: (d, material) => { paint(d, { op: 'paint', ...at, material }); } });

/** The part of a kitchen in one piece that is there, by its key: the wall units, the worktop or the fronts (#1000). */
export function kitchenPart(raw: any, house: any, at: Hit['at']): string | undefined {
  const whole = at && wholePiece(raw, house);
  return whole && (whole.type === 'kitchen' || whole.type === 'island') ? kitchenPartAt(whole as Item, at) : undefined;
}

function piece(ed: Editor, sel: Selection, raw: any, model?: ModelData, at?: Hit['at']): PaintTarget | NotPainted {
  const whole = wholePiece(raw, ed.raw), parts = paintParts(whole, { model, models: ed.house?.models, style: ed.raw?.defaults?.furniture, feature: sel.path[1] === 'features' });
  const key = kitchenPart(raw, ed.raw, at), p = key && parts.find((x) => x.key === key);
  if (p && p !== parts[0]) return to({ target: sel.uid!, part: p.part }, p.now, () => (key === 'worktop' ? t('Painted the worktop') : t('Painted the wall units')));
  const main = parts[0];
  return main ? to({ target: sel.uid!, part: main.part }, main.now, () => itemWords(raw)) : { why: noColourWords(raw) };
}

/** What the 3D view says was hit, besides the thing: which of its objects. Nothing in the plan. */
export interface Hit { role?: string; name?: string; wallPart?: boolean; /** a joined worktop: the cabinets under it (#944) */ over?: string[]; /** where, with the height from the floor it stands on */ at?: [number, number, number] }

const DONE = {
  door: msg('Painted the door'), stair: msg('Painted the stairs'), rail: msg('Painted the railing'), roof: msg('Painted the roof'),
  gable: msg('Painted the gable'), chimney: msg('Painted the chimney'), balcony: msg('Painted the balcony'),
  ramp: msg('Painted the ramp'), cover: msg('Painted the blind or curtain'), dormer: msg('Painted the dormer'),
};
const command = (what: keyof typeof DONE, now: string | undefined, target: string, part: string): PaintTarget => to({ target, part }, now, () => t(DONE[what]));
const cannot = (): NotPainted => ({ why: t('This cannot be painted here.') });

/** Window frames, skirting and door frames: one material for the whole house, `frame` or `trim` (paint-house-colour.ts). */
export interface WholeHouse { house: 'frame' | 'trim'; /** what they are called together */ what: string }
const wholeHouse = (id: WholeHouse['house']): WholeHouse => ({ house: id, what: id === 'frame' ? t('Window frames') : t('Skirting and door frames') });

function roofPart(ed: Editor, sel: Selection, raw: any, hit: Hit): PaintTarget | NotPainted | WholeHouse {
  const src = sel.src!, wall = hit.role === 'facade' || /^Facade (gable|parapet)| walls$/.test(hit.name ?? '');
  const fallback = raw?.material ?? 'roof_tiles';
  if (hit.role === 'window') return wholeHouse('frame');
  if (/\.dormers\[\d+\]$/.test(src)) return wall ? command('dormer', raw?.walls, src, 'walls')
    : command('dormer', raw?.material ?? (ed.doc!.get(sel.path.slice(0, -2)) as any)?.material ?? 'roof_tiles', src, 'material');
  if (!/(roofs\[\d+\]|^site\.roof)$/.test(src)) return cannot();              // solar panels, roof windows
  if (/(^C| c)himney$/.test(hit.name ?? '') && raw?.chimney) return command('chimney', raw.chimney.material ?? 'chimney', src, 'chimney');
  return wall ? command('gable', raw?.gables, src, 'gables') : command('roof', fallback, src, 'material');
}

function opening(ed: Editor, sel: Selection, raw: any, hit: Hit): PaintTarget | NotPainted | WholeHouse {
  const at = `${sel.wall}.openings[${sel.index}]`;
  if (raw?.type === 'door') {
    const outer = raw.door?.outer ?? (ed.doc!.get(sel.path.slice(0, -2)) as any)?.outer;
    return command('door', raw.door?.material ?? (outer ? 'door' : 'door_inner'), at, 'leaf');
  }
  if (raw?.type === 'open') return cannot();
  // a blind, curtain or shutter is an object of its own, on the window's wall
  if (hit.role === 'window' && !hit.wallPart && raw?.covering) return command('cover', raw.covering.material, at, 'covering');
  return wholeHouse('frame');
}

/** What a click with Paint does to a thing. A promise only for a .glb file of the house's own, which is read to find its
 *  parts. */
export function paintTarget(ed: Editor, sel: Selection, hit: Hit = {}): PaintTarget | NotPainted | WholeHouse | Promise<PaintTarget | NotPainted | WholeHouse> {
  const raw = ed.doc?.get(sel.path) as any, src = sel.src ?? '';
  if (hit.over?.length) {                                      // one top over several cabinets: it stays one, so all of them get it (#998)
    const first = wholePiece(ed.doc!.findItem(hit.over[0]!)?.item ?? {}, ed.raw);
    return to({ target: hit.over, part: 'worktop' }, typeof first.worktop === 'string' ? first.worktop : 'worktop', () => t('Painted the worktop'));
  }
  if (hit.wallPart && hit.role === 'trim') return wholeHouse('trim');
  if (hit.wallPart && hit.role === 'window') return wholeHouse('frame');
  if (sel.kind === 'opening') return opening(ed, sel, raw, hit);
  if (sel.kind === 'roof') return roofPart(ed, sel, raw, hit);
  if (sel.kind === 'stair') {
    const whole = wholePiece({ type: 'stair', ...raw }, ed.raw);
    return /railing/i.test(hit.name ?? '') ? command('rail', whole.railing_material ?? 'steel', src, 'railing')
      : command('stair', whole.material ?? 'oak', src, 'steps');
  }
  if (/\.balconies\[\d+\]$/.test(src)) return /railing/i.test(hit.name ?? '') ? cannot() : command('balcony', raw?.material ?? 'concrete', src, 'slab');
  if (/^site\.ramps\[\d+\]$/.test(src)) return command('ramp', raw?.material ?? 'pavers', src, 'material');
  if (isChimneySrc(src)) return command('chimney', raw?.material ?? CHIMNEY_DEFAULTS.material, src, 'material');
  if (/^site\.plantings\[\d+\]$/.test(src)) return { why: t('The colours of {name} come from its plants.', { name: sel.label }) };
  if (sel.kind !== 'item' || !sel.uid || !raw) return cannot();
  if (sel.path[2] === 'lamps') return { why: t('A lamp’s light colour is in Properties.') };
  const model = wholePiece(raw, ed.raw).model, read = ed.source?.readFile;
  if (typeof model !== 'string' || model.startsWith('lib:') || !/\.(glb|gltf)$/i.test(model) || !read) return piece(ed, sel, raw, undefined, hit.at);
  return load(model, read).then((l) => piece(ed, sel, raw, ownModelData(l)), () => piece(ed, sel, raw));
}
