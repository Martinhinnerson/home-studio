// What the Paint tool tells the person (#723): the plan draws no floor or wall colours, so a message names what was
// painted, with Undo; furniture shows its own colour in the plan on the screen (plan-items.ts).
import type { House, Item } from '../core/spec.ts';
import { Materials } from '../geom/materials.ts';
import { CATALOGUE } from './catalogue.ts';
import type { Editor } from './editor.ts';
import { msg, t } from './i18n.ts';

// Short (#1010): the room is on the screen and the colour in the panel, and the line holds two buttons too.
/** "Painted the wall": `whole` is the wall's whole line, through every room. */
export const wallWords = (whole: boolean, outer = false): string => (whole ? t('Painted the wall’s whole face') : outer ? t('Painted the outside of the wall') : t('Painted the wall'));
export const floorWords = (): string => t('Painted the floor');
export const ceilingWords = (): string => t('Painted the ceiling');
/** What a piece is called: its own name, else what kind of thing it is. */
export function pieceName(item: { type?: unknown; name?: unknown; model?: unknown }): string {
  if (item.name) return String(item.name);
  const kind = CATALOGUE.find((e) => e.type === item.type)?.name, type = String(item.type ?? '').replace(/_/g, ' ');
  return kind ? t(kind) : type ? type[0]!.toUpperCase() + type.slice(1) : t('Item');
}
export const itemWords = (item: { type?: unknown; name?: unknown }): string => { const name = pieceName(item); return t('Painted {name}', { name: name.length > 30 ? `${name.slice(0, 29).trimEnd()}…` : name }); };
export const noColourWords = (item: { type?: unknown; name?: unknown }): string => t('{name} has no colour to change.', { name: pieceName(item) });

/** "Undo" for the step just made. It takes back that step only: once something newer is on top it says so. */
export function undoStep(ed: Editor): { label: string; run: () => void } {
  const step = ed.history.top;
  return { label: t('Undo'), run: () => { if (ed.history.top === step) ed.undo(); else ed.toast(t('Something else has changed since. Use Undo at the top.')); } };
}

// The keys that colour one part of a piece. Which of them is the main part's is in core/paint-parts.ts, too large for the
// first visit: it is fetched once a piece in the plan has one of these.
const PART_KEYS = ['fabric', 'frame', 'soft', 'bedding', 'metal', 'legs', 'dark', 'soft_metal', 'glass', 'plant'];
let core: typeof import('../core/paint-parts.ts') | null = null, asked: Promise<unknown> | null = null;
export const loadTints = (): Promise<unknown> => asked ??= import('../core/paint-parts.ts').then((m) => { core = m; }, () => { asked = null; });
const mains = new WeakMap<object, string | null>();        // ed.raw's pieces are new objects after each change

/** The piece as the file has it, without what its component gives it. */
function ownPiece(raw: any, src: string): Record<string, unknown> | null {
  const m = /^(.+)\.furniture\[(\d+)\]$/.exec(src), f = m && raw?.floors?.find?.((x: any) => String(x?.id) === m[1]);
  const it = f?.furniture?.[Number(m![2])];
  return it && typeof it === 'object' ? it : null;
}
/** The colour the piece itself names for its main part under a key of that part (a sofa's `fabric`), if it does. */
function mainColour(raw: any, house: House, it: Item, later?: () => void): string | undefined {
  const own = ownPiece(raw, it.src);
  if (!own || !PART_KEYS.some((k) => typeof own[k] === 'string')) return undefined;
  if (!core) { if (later) void loadTints().then(() => { if (core) later(); }); return undefined; }
  let key = mains.get(own);
  if (key === undefined) mains.set(own, key = core.paintParts(core.wholePiece(own, raw), { models: house.models, style: raw.defaults?.furniture })[0]?.key ?? null);
  return key && typeof own[key] === 'string' ? own[key] as string : undefined;
}

/** The colour the screen's plan tints a piece of furniture with: what it names itself for its main part, else its
 *  `material`; undefined when it has neither. `raw` is the house file; `later` draws again once the parts are known. */
export function itemTint(house: House, raw?: any, later?: () => void): (it: Item) => string | undefined {
  const materials = new Materials(house.materials, true);
  let told = false;
  const once = later && (() => { if (!told) later(); told = true; });      // one more drawing, however many pieces wait
  return (it) => {
    const m = mainColour(raw, house, it, once) ?? it.material;
    return typeof m === 'string' && m && materials.has(m) ? materials.get(m).color : undefined;
  };
}
