// The Railing section of a deck or terrace in Properties (#847): on or off, its look, and a row per side (the side
// lights up in the view while the pointer or the keyboard is on its row) with its openings. Another style on one side:
// the sides made railings of their own (railing.free), listed here afterwards. The logic is deck-railing-logic.ts.

import { fieldUnit, showLength } from '../core/display-units.ts';
import type { House, Side, SiteFeature } from '../core/spec.ts';
import { deckTop, type RailEdge } from '../geom/site-features.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { numberField } from './controls.ts';
import { fromLeft, gapAt, newGap, railKeys, railSides, withGap, withSide, type Gap } from './deck-railing-logic.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { fmt } from './inspector.ts';
import { DRAW, selectionPrism } from './overlay.ts';
import { h } from './panel.ts';
import type { SiteUi } from './panel-site.ts';
import { makeRailingEditable } from './railing-actions.ts';

const SIDE: Record<Side, string> = { n: t('North'), e: t('East'), s: t('South'), w: t('West') };
const STYLES: [string, string][] = [['picket', t('Picket')], ['board', t('Board')], ['panel', t('Panel|fence')], ['mesh', t('Mesh')], ['glass', t('Glass')], ['bars', t('Bars')]];
const LAYER = 'rail-side';

/** The feature as the file has it now (the built house may be a step behind a change just made). */
export function featureNow(ed: Editor, i: number): { house: House; f: SiteFeature } | null {
  let house = ed.house;
  try { house = ed.doc?.house() ?? house; } catch { /* a refused file: the built one */ }
  const f = house?.site.features?.[i];
  return house && f ? { house, f } : null;
}

/** Light up a side of the deck: its railing's outline, or null for none. */
function light(ed: Editor, house: House, f: SiteFeature, edge: RailEdge | null): void {
  if (!edge) return ed.overlay.set(LAYER, null);
  const { a, b, length } = edge, n = [(-(b[1] - a[1]) / length) * 0.06, ((b[0] - a[0]) / length) * 0.06];
  const top = deckTop(house, f), ring = [[a, 1], [b, 1], [b, -1], [a, -1]].map(([p, s]) => [(p as number[])[0]! + n[0]! * (s as number), (p as number[])[1]! + n[1]! * (s as number)] as [number, number]);
  ed.overlay.set(LAYER, selectionPrism(ring, top, top + (f.railing?.height ?? 1), DRAW));
}
const watched = new WeakSet<Editor>();

export function deckRailingRows(ui: SiteUi, i: number, v: any): (HTMLElement | null | false)[] {
  const ed = ui.ed, now = featureNow(ed, i);
  if (!now) return [];
  const { house, f } = now, raw = v.railing, rail = railKeys(raw);
  if (!watched.has(ed)) { watched.add(ed); ed.on((what) => { if (what === 'selection' || what === 'doc') ed.overlay.set(LAYER, null); }); }
  const put = (railing: unknown) => void ed.edit((d) => { applyCommands(d, [{ op: 'feature.set', feature: `site.features[${i}]`, railing } as EditCommand]); });
  const key = (k: string, val: unknown) => { const o = { ...rail }; if (val === null) delete o[k]; else o[k] = val; put(Object.keys(o).length ? o : true); };

  // railings of their own that stand on it
  const own = (house.site.features ?? []).filter((x) => x.type === 'railing' && x.on === f.uid);
  if (own.length && !f.railing) {
    const list = h('div', { class: 'oplist', 'data-deck-railings': '' });
    for (const r of own) {
      const length = r.points.reduce((s, p, k) => { const q = r.points[k + 1] ?? (r.closed ? r.points[0] : undefined); return q ? s + Math.hypot(q[0] - p[0], q[1] - p[1]) : s; }, 0);
      const b = h('button', { type: 'button' }, h('span', {}, r.name), h('small', {}, showLength(length, (m) => fmt(Math.round(m * 100) / 100) + ' m'))) as HTMLButtonElement;
      b.onclick = () => ed.select(ed.selectionFrom({ uid: r.uid }));
      list.append(b);
    }
    return [h('div', { class: 'sub' }, t('These railings stand on it. Choose one to change its style, height and length, or to put an opening in it.')), list];
  }

  const whole = ui.row(t('Railing'), ui.seg([['', t('None')], ['on', t('On')]], f.railing ? 'on' : '', (k) => put(k ? raw || true : null)));
  whole.dataset.deckRailing = '';
  const rows: (HTMLElement | null | false)[] = [whole];
  if (!f.railing) return rows;
  const styles = ui.seg(STYLES, f.railing.style, (k) => key('style', k));
  styles.style.flexWrap = 'wrap';
  rows.push(ui.row(t('Style'), styles));
  const height = numberField({ unit: 'm', id: 'feature-railing-height', label: t('Railing height'), value: typeof rail.height === 'number' ? fmt(rail.height) : '', placeholder: fmt(f.railing.height),
    commit: (n) => { if (n !== (rail.height ?? null)) key('height', n); return undefined; } });
  rows.push(ui.row(t('Railing height'), h('span', { class: 'unit' }, height.input, h('i', {}, fieldUnit())), height.nodes.at(-1)!));

  const box = h('div', { 'data-railing-sides': '', role: 'group', 'aria-label': t('Railing sides') });
  for (const s of railSides(house, f)) {
    const about = s.faces === 'house' ? t('towards the house') : s.faces === 'away' ? t('away from the house') : '';
    const side = h('div', { class: 'rail-side', 'data-rail-side': s.side });
    const seg = ui.seg([['', t('None')], ['on', t('Railing')]], s.railed ? 'on' : '', (k) => put(withSide(house, f, raw, s.side, !!k)));
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', t('Railing on the side: {side}', { side: SIDE[s.side] }));
    side.append(ui.row(SIDE[s.side], seg, ...(about ? [h('small', {}, about)] : [])));
    if (s.railed) {
      for (const o of s.edge.openings) if (o.by !== 'gap') {
        side.append(h('div', { class: 'sub', 'data-auto-opening': o.by }, o.by === 'steps' ? t('Open where the steps go down. It follows the steps.') : t('Open where the stair arrives. It follows the stair.')));
      }
      s.edge.openings.filter((o) => o.by === 'gap').forEach((o, k) => side.append(openingRow(ui, s.side, k, s.edge, o, (g) => put(withGap(raw, g, o.gap)))));
      const fresh = newGap(s.edge), add = h('button', { type: 'button', 'data-add-opening': s.side }, t('Add an opening')) as HTMLButtonElement;
      add.disabled = !fresh;
      add.onclick = () => { if (fresh) put(withGap(raw, fresh)); };
      side.append(add);
    }
    const on = () => light(ed, house, f, s.edge), off = () => light(ed, house, f, null);
    side.addEventListener('pointerenter', on);
    side.addEventListener('pointerleave', off);
    side.addEventListener('focusin', on);
    side.addEventListener('focusout', off);
    box.append(side);
  }
  const free = h('button', { type: 'button', 'data-free-sides': '', title: t('Along the free sides: not against the house, not where the steps go down') }, t('Free sides')) as HTMLButtonElement;
  free.disabled = !rail.sides;
  free.onclick = () => key('sides', null);
  box.append(free);
  rows.push(box);
  if (raw && typeof raw === 'object') rows.push(ui.row(t('Railing material'), ...ui.mat(['site', 'features', i, 'railing', 'material'], rail.material, f.railing.material)));
  const each = h('button', { type: 'button', 'data-make-editable': '', title: t('Turn this railing into one railing for each side, at the same place and height, to drag, split and change like walls (one undo step)') }, t('Make each side its own railing')) as HTMLButtonElement;
  each.onclick = () => makeRailingEditable(ed, `site.features[${i}]`, true);
  rows.push(h('div', { class: 'sub' }, t('For another style on one side, make each side its own railing and choose the style there.')), each);
  return rows;
}

/** One opening: its place from the left (looking out) and its width, and × to close it. */
function openingRow(ui: SiteUi, side: Side, k: number, edge: RailEdge, o: { from: number; to: number }, put: (g: Gap | null) => void): HTMLElement {
  const left = fromLeft(edge, o), width = Math.round((o.to - o.from) * 1000) / 1000;
  const field = (id: string, label: string, value: number, title: string, commit: (n: number) => void) => {
    const x = numberField({ unit: 'm', id: `railing-gap-${side}${k}-${id}`, label: `${title}: ${SIDE[side]} ${k + 1}`, value: fmt(value), required: true, min: id === 'width' ? 0.1 : 0, max: edge.length,
      commit: (n) => { if (n !== null && n !== value) commit(n); return undefined; } });
    x.input.title = title;
    x.input.style.width = '3.6em';
    return h('span', { style: 'display:inline-flex;align-items:center;gap:3px;margin-right:4px' }, h('small', {}, label), h('span', { class: 'unit' }, x.input, h('i', {}, fieldUnit())), x.nodes.at(-1)!);
  };
  const close = h('button', { type: 'button', title: t('Close this opening'), 'aria-label': t('Close opening {n}', { n: k + 1 }) }, '×') as HTMLButtonElement;
  close.onclick = () => put(null);
  const row = ui.row(t('Opening {n}', { n: k + 1 }),
    field('left', t('from the left|opening'), left, t('Metres from the left, standing on the deck and looking out'), (n) => put(gapAt(edge, n, width))),
    field('width', t('wide|opening'), width, t('Width of the opening'), (n) => put(gapAt(edge, left, n))), close);
  row.dataset.railingGap = `${side}${k}`;
  return row;
}
