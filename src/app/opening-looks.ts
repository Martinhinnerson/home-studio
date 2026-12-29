// What a door's or window's look is made of, in its Properties (#883): glazing bars (how many across and up), the side
// light (left, right or both, how wide, and what is left to walk through), a folding door's panels, and under "More
// about the look" the panes, the sill board, the threshold and the casings as fields. And the Shape row of a window or
// passage (#884), for one or several at once. What a pick makes of the style is core/opening-look.ts.
import { lenText } from '../core/display-units.ts';
import { isAdded, lookOf, pickLook, withKey } from '../core/opening-look.ts';
import { doorFrame, freeWidth } from '../geom/door-forms.ts';
import { outlineOf } from '../geom/opening-shapes.ts';
import { FOLDS, lookupStyle, resolveStyles, SIDE_LIGHT_BAR, SIDE_LIGHT_WIDTH, type OpeningStyle, type StyleLib } from '../geom/opening-styles.ts';
import { askConfirm } from './ask-dialog.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { MIXED, numberField } from './controls.ts';
import { setDoorStyle } from './door-opens.ts';
import type { Editor, Selection } from './editor.ts';
import { msg, t } from './i18n.ts';
import { openingStyleOf } from './opening-style-picker.ts';
import { collapsible } from './panel-layout.ts';
import { docHouse } from './tool-roof.ts';

type Obj = Record<string, any>;
type Kind = 'door' | 'window';
/** A key's control as the panel draws it (panel-components.ts keyEditor; `shown`: the value the look itself gives). */
export type DrawKey = (key: string, value: unknown, shown: unknown, label: string, commit: (v: unknown) => void) => HTMLElement[];

const el = (tag: string, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElement => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
let fid = 0;
function row(label: string, ...controls: (Node | string)[]): HTMLElement {
  const vals = el('div', { class: 'vals' }, ...controls), input = vals.querySelector('input');
  if (!input) return el('div', { class: 'f' }, el('span', {}, label), vals);
  input.id ||= `look-field-${++fid}`;
  return el('div', { class: 'f' }, el('label', { for: input.id }, label), vals);
}
const refOf = (s: Selection) => `${s.wall}.openings[${s.index}]`;
const libOf = (ed: Editor): StyleLib => resolveStyles((ed.raw as Obj)?.opening_styles).styles;

// ---- the words of a style's keys, for its fields here and in the House tab's styles
const KEY_WORDS: Record<string, string> = {
  cols: msg('Panes across'), rows: msg('Panes up'), bars: msg('Glazing bars'), sill_board: msg('Sill board'), casing: msg('Casing'),
  threshold: msg('Threshold'), side_light: msg('Side light'), fold: msg('Folding panels'), 'bars.cols': msg('Across'), 'bars.rows': msg('Up|count'),
  width: msg('Width'), depth: msg('Depth'), height: msg('Height'), overhang: msg('Past the sides'), material: msg('Material'),
  inside: msg('Inside'), outside: msg('Outside'), 'side_light.side': msg('Side|door'), bar: msg('Post'),
};
/** A style key as people say it; a key without words as the file has it. */
export const keyWord = (key: string, group = ''): string => { const w = KEY_WORDS[`${group}.${key}`] ?? KEY_WORDS[key]; return w ? t(w) : key; };
/** Where a side light is, as a style says it: it knows no left or right. */
export const sideWord = (side: string): string => (side === 'hinge' ? t('By the hinges') : side === 'handle' ? t('By the handle') : side === 'both' ? t('Both sides') : side);
/** The keys a style's fields always show, whether the style has them or not. */
export const FIELD_KEYS: Record<Kind, readonly string[]> = {
  window: ['cols', 'rows', 'bars', 'sill_board', 'casing'], door: ['side_light', 'fold', 'threshold', 'casing'],
};
/** What the builder uses where a style says nothing (geom/floor.ts, windowBoxes). */
const BUILT: Record<string, Obj> = {
  casing: { width: 0.06, inside: true, outside: true }, sill_board: { depth: 0.35, overhang: 0.03 }, threshold: { height: 0.02 },
  bars: { width: 0.025 }, side_light: { width: SIDE_LIGHT_WIDTH, bar: SIDE_LIGHT_BAR },
};
/** The value that counts for `key` in a style: its own, or the builder's. */
export const shownKey = (st: OpeningStyle | undefined, key: string): unknown => {
  const v = (st as unknown as Obj | undefined)?.[key];
  if (v === undefined && (key === 'cols' || key === 'rows')) return 1;
  if (!(key in BUILT) || v === false) return v;
  return v !== undefined || key === 'casing' || key === 'sill_board' ? { ...BUILT[key], ...v } : undefined;
};

/** The built-in frosted glass: white, light passes, nothing can be seen through it (#916). */
export const FROSTED = 'frosted_glass';
/** Does an opening of this style have panes of glass? A window always; a door when its leaf, strip, transom, side lights or lites have some. */
const hasGlass = (st: OpeningStyle | undefined, kind: Kind): boolean => {
  if (kind === 'window') return true;
  const d = st as Obj | undefined;
  return !!d && (!!d.bands?.some((b: Obj) => b.fill === 'glass') || !!d.strip || !!d.transom || !!d.side_light || d.slide === 'patio' || (d.overhead?.windows ?? 0) > 0);
};

/** Between panes of a window that had one: as the two-pane window's. */
const MULLION = 0.06;

/** Give an opening this style in one step; a door is turned or its opening widened as setDoorStyle asks. */
function setStyle(ed: Editor, s: Selection, kind: Kind, style: unknown): void {
  if (kind === 'door') return setDoorStyle(ed, s, style);
  if (ed.edit((d) => { applyCommands(d, [{ op: 'opening.set', opening: refOf(s), style } as unknown as EditCommand]); })) ed.select(ed.openingSel(s.wall!, s.index!));
}
/** A picture's click: another look keeps what was added to this one, glazing bars and side lights go on and off. */
export const chooseLook = (ed: Editor, s: Selection, kind: Kind, current: unknown, id: string): void =>
  setStyle(ed, s, kind, pickLook(current, id, kind, libOf(ed)));

/** Which pictures are pressed: the look, and what is added to it. */
export function pressedLooks(style: unknown, local: StyleLib): Set<string> {
  if (style === undefined || style === null) return new Set(['']);
  const { look, added } = lookOf(style, local), out = new Set<string>(added && !local[added] ? [added] : []);
  if (look && (typeof style === 'string' || onlyAdded(style as Obj))) out.add(look);
  return out;
}
/** A style that is a look with something added or trimmed, and not a leaf or sash of its own. */
const onlyAdded = (style: Obj): boolean => Object.keys(style).every((k) => ['like', 'bars', 'side_light', 'casing', 'sill_board', 'threshold', 'frame_material', 'glass'].includes(k) || (k === 'fold' && style.like === 'folding'));
/** The look the Style list shows for a style of the opening's own; '' when the list has none for it. */
export const listedLook = (style: unknown, local: StyleLib): string =>
  style && typeof style === 'object' && onlyAdded(style as Obj) ? isAdded(String((style as Obj).like), local) ? String((style as Obj).like) : lookOf(style, local).look : '';

const buttons = (label: string, attr: string, choices: [string, string][], now: string | null, pick: (id: string) => void): HTMLElement => {
  const g = el('span', { class: 'seg', role: 'group', 'aria-label': label });
  for (const [id, text] of choices) {
    const b = el('button', { type: 'button', [attr]: id, 'aria-pressed': String(id === now) }, text) as HTMLButtonElement;
    b.classList.toggle('on', id === now);
    b.onclick = () => { if (id !== now) pick(id); };
    g.append(b);
  }
  return el('div', { class: 'f' }, el('span', {}, label), el('div', { class: 'vals' }, g));
};

/** The fields of what the look has: glazing bars, a side light, folding panels, and the rest under a heading. */
export function lookRows(ed: Editor, s: Selection, v: Obj, kind: Kind, draw: DrawKey): HTMLElement[] {
  const local = libOf(ed), st = openingStyleOf(ed.raw, v), out: HTMLElement[] = [], now = (st ?? {}) as Obj;
  const base = lookOf(v.style, local);
  /** the opening's own style with `key` changed; null takes it off, also when its look has it */
  const put = (key: string, value: unknown) => {
    const plain = v.style === undefined || v.style === null;
    if (plain && value === null) return;
    // a plain door or window has no look: the one that builds the same is written under the key
    let from: unknown = plain ? (kind === 'door' ? { like: 'flush', handle: false } : { like: 'fixed', frame: 0.06 }) : v.style;
    if ((key === 'cols' || key === 'rows') && typeof value === 'number' && value > 1 && !now.mullion) from = withKey(from, 'mullion', MULLION, kind, local);
    let next = withKey(from, key, value, kind, local);
    if (value === null && (lookupStyle(typeof (from as Obj)?.like === 'string' ? (from as Obj).like : String(from), local) as Obj | undefined)?.[key] !== undefined && ['bars', 'side_light', 'fold', 'threshold'].includes(key)) {
      next = { ...(typeof from === 'string' ? { like: from } : from as Obj), [key]: null };
    }
    setStyle(ed, s, kind, next);
  };
  const own = (key: string): Obj => ({ ...(base.keys[key] ?? now[key] ?? {}) });

  if (kind === 'window' && now.bars) {
    const n = (k: 'cols' | 'rows', label: string) => {
      const f = numberField({ label, value: now.bars[k], min: 1, max: 8, required: true, commit: (x) => {
        if (x === null || x === now.bars[k]) return;
        if (!Number.isInteger(x)) return t('A whole number');
        put('bars', { ...own('bars'), [k]: x });
      } });
      f.input.dataset.bars = k;
      f.input.size = 2;
      return el('span', { class: 'comp-num' }, ...f.nodes);
    };
    const r = row(t('Glazing bars'), n('cols', t('Squares across in each pane')), '×', n('rows', t('Squares up in each pane')));
    r.dataset.look = 'bars';
    out.push(r, el('small', { class: 'sub' }, t('Squares across × up in each pane.')));
  }
  if (kind === 'door' && now.side_light) {
    const door = docHouse(ed)?.floors.flatMap((f) => f.doors).find((d) => d.src === refOf(s));
    // seen from the side the door opens to: its hinge is on the right there when `opens` is to the left of hinge → handle
    const hingeRight = door ? doorFrame(door).side === 1 : true;
    const at = (side: string) => (side === 'both' ? 'both' : (side === 'hinge') === hingeRight ? 'right' : 'left');
    const from = (where: string) => (where === 'both' ? 'both' : (where === 'right') === hingeRight ? 'hinge' : 'handle');
    const sides = buttons(t('Side light'), 'data-side-light', [['left', t('Left|side')], ['right', t('Right|side')], ['both', t('Both sides')]], at(now.side_light.side),
      (where) => put('side_light', { ...own('side_light'), side: from(where) }));
    out.push(sides, el('small', { class: 'sub' }, t('As seen from the side the door opens to.')));
    const w = numberField({ label: t('Side light width'), unit: 'm', value: now.side_light.width ?? '', placeholder: String(SIDE_LIGHT_WIDTH), min: 0.15, max: 1.2,
      commit: (x) => { const o = own('side_light'); if (x === null) delete o.width; else o.width = x; put('side_light', o); } });
    w.input.dataset.sideLightWidth = '';
    out.push(row(t('Side light width'), el('span', { class: 'unit comp-len' }, ...w.nodes)));
  }
  if (kind === 'door' && now.fold) {
    out.push(buttons(t('Folding panels'), 'data-fold', FOLDS.map((n) => [String(n), String(n)]), String(now.fold), (n) => put('fold', Number(n))));
  }
  if (kind === 'door' && (now.side_light || now.fold)) {
    const door = docHouse(ed)?.floors.flatMap((f) => f.doors).find((d) => d.src === refOf(s));
    if (door) out.push(el('div', { class: 'f', 'data-free-width': '' }, el('span', {}, t('Free width')), el('div', { class: 'vals' }, el('span', { class: 'ro' }, lenText(freeWidth(door), 2)))));
  }
  if (hasGlass(st, kind)) {                       // the panes' glass (#916): the house's, frosted, or a material
    const g = typeof now.glass === 'string' ? now.glass : '', id = !g ? 'clear' : g === FROSTED ? 'frosted' : 'other';
    const seg = buttons(t('Glass'), 'data-glass', [['clear', t('Clear|glass')], ['frosted', t('Frosted|glass')], ['other', t('Other|glass')]], id,
      (pick) => { if (pick === 'other') (document.querySelector('#panel-body [data-glass-material] input') as HTMLElement | null)?.focus(); else put('glass', pick === 'frosted' ? FROSTED : null); });
    seg.dataset.glassRow = '';
    out.push(seg);
    const mat = row(t('Glass material'), ...draw('glass', g || undefined, undefined, t('Glass material'), (x) => put('glass', x)));
    mat.dataset.glassMaterial = '';
    out.push(mat);
  }
  if (st?.kind === 'door' && st.overhead) return out;
  const more = collapsible(el('details', { class: 'look-more', 'data-look-more': '' }) as HTMLDetailsElement, `opening-look:${kind}`);
  more.append(el('summary', {}, t('More about the look')));
  for (const key of kind === 'window' ? ['cols', 'rows', 'sill_board', 'casing'] : ['threshold', 'casing']) {
    const r = row(keyWord(key), ...draw(key, base.keys[key], shownKey(st, key), keyWord(key), (x) => put(key, x)));
    r.dataset.lookKey = key;
    more.append(r);
  }
  out.push(more);
  return out;
}

// ---- the Shape row (#884)
export const SHAPES = ['rect', 'arch', 'round', 'hex'] as const;
export type ShapeName = (typeof SHAPES)[number] | 'polygon';
const SHAPE_WORDS: Record<ShapeName, string> = { rect: msg('Rectangular'), arch: msg('Arched'), round: msg('Round|shape'), hex: msg('Six-sided'), polygon: msg('Own shape') };
const shapeOf = (v: Obj): ShapeName => (v.shape && v.shape !== 'rect' ? v.shape : 'rect');

function shapePicture(shape: ShapeName): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  const W = 1, H = shape === 'round' || shape === 'hex' ? 1 : 1.2;
  const pts = shape === 'rect' ? [[0, 0], [W, 0], [W, H], [0, H]] : shape === 'polygon' ? [[0, 0], [W, 0], [W, 0.7], [0.5, H], [0, 0.7]] : outlineOf(shape, 0, W, 0, H);
  svg.setAttribute('viewBox', '-0.1 -0.1 1.2 1.4');
  svg.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', `M${pts.map(([x, y]) => `${x} ${(1.2 + H) / 2 - y}`).join(' L')} Z`);
  p.setAttribute('class', 'sp-shape');
  svg.append(p);
  return svg;
}

/** The commands that give openings a shape. `bare`: take off the look and the covering a shaped window cannot have. */
export function shapeCommands(raw: any, sels: { wall: string; index: number; value: Obj }[], shape: ShapeName, bare = false): EditCommand[] {
  return sels.filter((x) => shapeOf(x.value) !== shape).flatMap(({ wall, index, value }) => {
    const opening = `${wall}.openings[${index}]`, off = { ...(value.style != null ? { style: null } : {}), ...(value.covering != null ? { covering: null } : {}) };
    return [...(bare && shape !== 'rect' && Object.keys(off).length ? [{ op: 'opening.set', opening, ...off }] : []),
      { op: 'opening.set', opening, shape: shape === 'rect' ? null : shape }] as unknown as EditCommand[];
  });
}

/** The Shape row of the selected windows and passages; null when a door or something else is among them. */
export function openingShapeRow(ed: Editor, sels: readonly Selection[]): HTMLElement | null {
  const all = sels.map((s) => ({ wall: s.wall!, index: s.index!, value: (ed.doc?.get(s.path) ?? {}) as Obj, sel: s }));
  if (!all.length || !all.every((x) => x.sel.kind === 'opening' && x.sel.wall && x.sel.index !== undefined && x.value.type !== 'door')) return null;
  const shapes = new Set(all.map((x) => shapeOf(x.value))), now = shapes.size === 1 ? [...shapes][0]! : null;
  // a command gives an opening its id: they are selected again as the ones they are
  const keep = () => { const [first, ...rest] = all.map((x) => ed.openingSel(x.wall, x.index)); ed.select(first!, rest); };
  const change = (shape: ShapeName, bare: boolean) => {
    const ok = ed.edit((d) => { applyCommands(d, shapeCommands(ed.raw, all, shape, bare)); });
    if (ok) keep();
  };
  const pick = (shape: ShapeName) => {
    const looks = shape !== 'rect' && all.some((x) => x.value.style != null), covers = shape !== 'rect' && all.some((x) => x.value.covering != null);
    if (!looks && !covers) return change(shape, false);
    const why = looks && covers ? t('The looks and the blinds, curtains and shutters fit only a rectangular window.')
      : looks ? t('The looks with panes, sashes and glazing bars fit only a rectangular window.') : t('Blinds, curtains and shutters fit only a rectangular window.');
    void askConfirm(t('Take off what does not fit?'), why, t('Take off and change shape')).then((yes) => { if (yes) change(shape, true); });
  };
  const box = el('div', { class: 'style-pictures shape-pictures', role: 'group', 'aria-label': t('Shape') });
  for (const shape of [...SHAPES, ...(shapes.has('polygon') ? ['polygon' as const] : [])]) {
    const b = el('button', { type: 'button', 'data-shape': shape, 'aria-pressed': String(shape === now) }, shapePicture(shape), el('span', {}, t(SHAPE_WORDS[shape]))) as HTMLButtonElement;
    if (shape === 'polygon') b.disabled = true;     // its corners are written in the file
    b.onclick = () => { if (shape !== now) pick(shape); };
    box.append(b);
  }
  const out = el('div', { class: 'opening-shape' }, el('div', { class: 'f' }, el('span', {}, t('Shape'))), box);
  if (now === 'arch') {
    const rises = new Set(all.map((x) => x.value.rise)), one = rises.size === 1 ? [...rises][0] : undefined;
    const f = numberField({ label: t('Height of the arch'), unit: 'm', value: rises.size > 1 ? MIXED : one ?? '', placeholder: t('half the width'), min: 0.02,
      commit: (n) => { if (n !== (one ?? null) && ed.edit((d) => { applyCommands(d, all.map((x) => ({ op: 'opening.set', opening: `${x.wall}.openings[${x.index}]`, rise: n }) as unknown as EditCommand)); })) keep(); } });
    f.input.dataset.rise = '';
    out.append(row(t('Height of the arch'), el('span', { class: 'unit comp-len' }, ...f.nodes)));
  }
  if (now === 'round') out.append(el('small', { class: 'sub' }, t('Round fills the width and height: the same of both makes a circle.')));
  return out;
}
