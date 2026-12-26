// "Show on the plan" in "Earlier versions…" (#585): two versions of the house, or a version and the open draft, as
// marks on the newer plan, with the same changes as a list, each leading to the other. A modal view over the dialog
// it came from: it reads two texts and writes nothing, so closing it (Done, Escape) leaves everything as it was.

import { mainFloors } from '../core/outbuild.ts';
import type { SnapshotEntry } from '../core/snapshots.ts';
import type { Floor } from '../core/spec.ts';
import { buildingBounds } from '../export/drawing.ts';
import { lang, t, tn, msg } from './i18n.ts';
import { matches } from './keymap.ts';
import { h } from './panel.ts';
import { planDrawing } from './plan.ts';
import { roofOutlinesSvg } from './plan-roof.ts';
import { siteObjects, type P } from './selection-set.ts';
import { combosOf, tip } from './shortcuts.ts';
import { compareVersions, KINDS, type Compared, type Kind, type Level, type Mark } from './version-marks.ts';
import type { Version } from './versions-store.ts';

const KIND: Record<Kind, [label: string, symbol: string, style: string]> = {
  added: [msg('Added'), '+', msg('solid outline')],
  removed: [msg('Removed'), '−', msg('dashed, hatched')],
  moved: [msg('Moved'), '→', msg('dotted old place and an arrow')],
  changed: [msg('Changed'), '≠', msg('dash and dot outline')],
};

export interface VersionPlanInput {
  entries: SnapshotEntry[];
  /** the version the comparison starts from */
  from: string;
  /** the open house, with what it is called ("Unsaved draft") */
  now: { label: string; text: string };
  load(id: string): Promise<Version>;
  title(entry: SnapshotEntry): string;
}

const NS = 'http://www.w3.org/2000/svg';
const n = (v: number) => Math.round(v * 1000) / 1000;
const ring = (polys: P[][]) => polys.map((p) => 'M' + p.map(([x, y]) => `${n(x)} ${n(y)}`).join('L') + 'Z').join('');
const boundsOf = (polys: P[][]): [number, number, number, number] => {
  const all = polys.flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const middle = (polys: P[][]): P => { const [x0, y0, x1, y1] = boundsOf(polys); return [(x0 + x1) / 2, (y0 + y1) / 2]; };
const size = (m: Mark) => { const [x0, y0, x1, y1] = boundsOf(m.now.length ? m.now : m.was); return (x1 - x0) * (y1 - y0); };
const drawable = (m: Mark) => m.now.length + m.was.length > 0;

/** The outlines of one change; `key` null for the legend's sample. */
function shapes(m: Pick<Mark, 'kind' | 'was' | 'now' | 'list'>, key: string): string {
  const old = m.kind === 'removed' ? 'vp-gone' : 'vp-was';
  const hit = ring([...m.was, ...m.now]);
  return `<g class="vp-m vp-${m.kind}${m.list === 'rooms' ? ' vp-room' : ''}" data-mark="${key}">`
    + (m.was.length && m.kind !== 'added' ? `<path class="${old}" d="${ring(m.was)}"/>` : '')
    + (m.now.length ? `<path class="vp-now" d="${ring(m.now)}"/>` : '')
    + `<path class="vp-hit" d="${hit}"/></g>`;
}

/** What lies under the marks, and how far it reaches. */
function base(c: Compared, level: Level): { svg: string; box: [number, number, number, number] | null } {
  const house = c.house;
  const drawn = (f: Floor | undefined) => !!(f?.walls.length || f?.rooms.length);
  if (level.id !== 'site' && level.id !== 'roof') {
    const f = level.floor;
    return f ? { svg: `<g class="vp-base${level.gone ? ' vp-old' : ''}">${planDrawing(f, true)}</g>`, box: drawn(f) ? buildingBounds(f) : null } : { svg: '', box: null };
  }
  if (!house) return { svg: '', box: null };
  const floors = mainFloors(house.floors).filter(drawn), f = level.id === 'site' ? floors[0] : floors.at(-1);
  const garden = level.id === 'site' ? siteObjects(house).flatMap((o) => o.polys) : [];
  const boxes = [...(f ? [buildingBounds(f)] : []), ...(garden.length ? [boundsOf(garden)] : [])];
  return {
    svg: `<g class="vp-base vp-faint">${f ? planDrawing(f) : ''}</g>`
      + (garden.length ? `<g class="vp-garden" transform="scale(1 -1)"><path d="${ring(garden)}"/></g>` : '')
      + (level.id === 'roof' ? roofOutlinesSvg(house) : ''),
    box: boxes.length ? [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))] : null,
  };
}

let open = false;

export function versionPlan(input: VersionPlanInput): void {
  if (open) return;
  open = true;
  const done = h('button', { type: 'button', class: 'on' }, t('Done'));
  const when = (at: string) => new Date(at).toLocaleString(lang === 'sv' ? 'sv' : [], { dateStyle: 'medium', timeStyle: 'short' });
  const picker = (label: string, value: string) => {
    const select = h('select', { 'aria-label': label }, h('option', { value: '' }, input.now.label),
      ...input.entries.map((e) => h('option', { value: e.id }, `${input.title(e)} · ${when(e.at)}`))) as HTMLSelectElement;
    select.value = value;
    return { select, row: h('label', {}, h('span', {}, label), select) };
  };
  const from = picker(t('From'), input.from), to = picker(t('To'), '');
  const alert = h('p', { role: 'alert' });
  const legend = h('div', { class: 'vp-legend', role: 'group', 'aria-label': t('Kinds of change shown') });
  const floors = h('div', { class: 'vp-floors', role: 'group', 'aria-label': t('Floor') });
  const stage = h('div', { class: 'vp-stage' });
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('Plan with the changes marked. The list says the same in words.'));
  const zoomOut = h('button', { type: 'button', 'aria-label': t('Zoom out') }, '−');
  const zoomIn = h('button', { type: 'button', 'aria-label': t('Zoom in') }, '+');
  const fit = h('button', { type: 'button' }, t('Fit'));
  stage.append(svg, h('div', { class: 'vp-zoom' }, zoomOut, zoomIn, fit));
  const prev = h('button', { type: 'button', title: tip(t('Previous change'), 'diff:prev') }, `‹ ${t('Previous')}`);
  const next = h('button', { type: 'button', title: tip(t('Next change'), 'diff:next') }, `${t('Next')} ›`);
  const position = h('span', { class: 'vp-position' });
  const elsewhere = h('button', { type: 'button', class: 'vp-elsewhere' }, t('Next floor'));
  const current = h('p', { class: 'vp-current-text', 'aria-live': 'polite' });
  const list = h('div', { class: 'vp-side', 'aria-label': t('Changes') });
  const dialog = h('dialog', { class: 'sheet-dialog version-plan', 'aria-labelledby': 'vp-title' },
    h('header', {}, h('div', {}, h('h2', { id: 'vp-title' }, t('Compare on the plan')), h('p', { class: 'vp-viewonly' }, t('View only: nothing is changed.'))), done),
    h('div', { class: 'vp-pick' }, from.row, to.row), alert, legend,
    h('div', { class: 'vp-main' },
      h('div', { class: 'vp-left' }, floors, stage, h('div', { class: 'vp-steps' }, prev, position, next, elsewhere), current),
      list)) as HTMLDialogElement;

  let compared: Compared | null = null, level = '', chosen = '', asked = 0;
  const hidden = new Set<Kind>();
  let view = { x: 0, y: 0, w: 10, h: 10 };
  let whole = view;

  const visible = () => compared?.marks.filter((m) => !hidden.has(m.kind)) ?? [];
  const levelName = (id: string) => compared?.levels.find((l) => l.id === id)?.name ?? id;
  const said = (m: Mark) => [t(KIND[m.kind][0]), ...m.detail, ...(drawable(m) ? [] : [t('Not drawn on the plan')])].join(' · ');

  // --- the view box: fit, zoom, pan ------------------------------------------------------------
  /** View-box units per screen pixel. */
  const unit = () => { const r = svg.getBoundingClientRect(); return Math.max(view.w / (r.width || 600), view.h / (r.height || 400)); };
  function apply(): void {
    svg.setAttribute('viewBox', `${n(view.x)} ${n(view.y)} ${n(view.w)} ${n(view.h)}`);
    const u = unit(), placed: P[] = [];
    // badges and arrow heads keep their size on screen; badges on one spot stand beside each other
    for (const b of svg.querySelectorAll<SVGGElement>('.vp-badge')) {
      const x = Number(b.dataset.x), y = Number(b.dataset.y);
      let at = x;
      while (placed.some(([px, py]) => Math.abs(px - at) < 18 * u && Math.abs(py - y) < 18 * u)) at += 20 * u;
      placed.push([at, y]);
      b.setAttribute('transform', `translate(${n(at)} ${n(y)}) scale(${u} ${-u})`);
    }
    for (const a of svg.querySelectorAll<SVGGElement>('.vp-head-at')) {
      a.style.display = Number(a.dataset.length) / u < 30 ? 'none' : '';
      a.setAttribute('transform', `translate(${a.dataset.x} ${a.dataset.y}) scale(${u}) rotate(${a.dataset.angle})`);
    }
  }
  function zoom(by: number, cx = view.x + view.w / 2, cy = view.y + view.h / 2): void {
    const w = Math.min(whole.w * 2, Math.max(1.5, view.w * by)), k = w / view.w;
    view = { x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k, w, h: view.h * k };
    apply();
  }
  /** The point of the drawing at a screen position. */
  function at(px: number, py: number): P {
    const r = svg.getBoundingClientRect(), u = unit();
    return [view.x + view.w / 2 + (px - r.left - r.width / 2) * u, view.y + view.h / 2 + (py - r.top - r.height / 2) * u];
  }

  // --- drawing ---------------------------------------------------------------------------------
  function draw(refit: boolean): void {
    const c = compared;
    if (!c) return;
    const l = c.levels.find((x) => x.id === level);
    stage.hidden = !l;
    if (!l) { svg.replaceChildren(); return; }
    const here = visible().filter((m) => m.level === l.id && drawable(m)).sort((a, b) => size(b) - size(a));
    const under = base(c, l);
    const arrows: string[] = [], heads: string[] = [], badges: string[] = [];
    for (const m of here) {
      const now = m.now.length ? middle(m.now) : null, was = m.was.length ? middle(m.was) : null, p = (now ?? was)!;
      if (m.kind === 'moved' && now && was && Math.hypot(now[0] - was[0], now[1] - was[1]) > 0.01) {
        const dx = now[0] - was[0], dy = now[1] - was[1];
        arrows.push(`<path class="vp-arrow" data-mark="${m.key}" d="M${n(was[0])} ${n(was[1])}L${n(now[0])} ${n(now[1])}"/>`);
        heads.push(`<g class="vp-head-at" data-mark="${m.key}" data-x="${n(now[0])}" data-y="${n(now[1])}" data-length="${n(Math.hypot(dx, dy))}" data-angle="${n(Math.atan2(dy, dx) * 180 / Math.PI)}"><path class="vp-head" d="M-10 0L-20 6V-6Z"/></g>`);
      }
      badges.push(`<g class="vp-badge vp-${m.kind}" data-mark="${m.key}" data-x="${n(p[0])}" data-y="${n(p[1])}"><circle class="vp-reach" r="16"/><circle class="vp-dot" r="9"/><text y="4.5" text-anchor="middle">${KIND[m.kind][1]}</text></g>`);
    }
    svg.innerHTML = `<defs><pattern id="vp-hatch" patternUnits="userSpaceOnUse" width=".16" height=".16" patternTransform="rotate(45)"><path d="M0 0V.16M0 0H.16" class="vp-hatch"/></pattern></defs>`
      + under.svg + `<g transform="scale(1 -1)">${here.map((m) => shapes(m, m.key)).join('')}${arrows.join('')}${heads.join('')}${badges.join('')}</g>`;
    if (refit) {
      const marked = here.flatMap((m) => [...m.was, ...m.now]);
      const boxes = [...(under.box ? [under.box] : []), ...(marked.length ? [boundsOf(marked)] : [])];
      const [x0, y0, x1, y1] = boxes.length ? [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))] : [-5, -5, 5, 5];
      view = whole = { x: x0 - 0.8, y: -y1 - 0.8, w: x1 - x0 + 1.6, h: y1 - y0 + 1.6 };
    }
    apply();
    for (const e of svg.querySelectorAll(`[data-mark="${chosen}"]`)) e.classList.add('vp-current');
  }

  function chrome(): void {
    const c = compared;
    if (!c) return;
    legend.replaceChildren(...KINDS.map((kind) => {
      const count = c.marks.filter((m) => m.kind === kind).length;
      const b = h('button', { type: 'button', 'data-kind': kind, 'aria-pressed': String(!hidden.has(kind)), title: t(KIND[kind][2]) });
      const sample = document.createElementNS(NS, 'svg');
      sample.setAttribute('viewBox', '0 0 30 18');
      sample.setAttribute('aria-hidden', 'true');
      const square: P[] = [[2, 3], [16, 3], [16, 15], [2, 15]], moved: P[] = square.map(([x, y]) => [x + 12, y]);
      sample.innerHTML = shapes({ kind, list: '', was: kind === 'removed' || kind === 'moved' ? [square] : [], now: kind === 'removed' ? [] : [kind === 'moved' ? moved : square] }, '')
        + `<text class="vp-sym vp-${kind}" x="${kind === 'moved' ? 15 : 9}" y="13" text-anchor="middle">${KIND[kind][1]}</text>`;
      b.append(sample, h('span', {}, `${t(KIND[kind][0])} (${count})`));
      b.onclick = () => {
        if (hidden.has(kind)) hidden.delete(kind); else hidden.add(kind);
        if (!visible().some((m) => m.key === chosen)) chosen = '';
        chrome();
        draw(false);
        legend.querySelector<HTMLElement>(`[data-kind=${kind}]`)?.focus();
      };
      return b;
    }));

    const marks = visible();
    floors.replaceChildren(...(c.levels.length > 1 ? c.levels.map((l) => {
      const count = marks.filter((m) => m.level === l.id).length;
      const b = h('button', { type: 'button', 'data-level': l.id, 'aria-pressed': String(l.id === level) }, `${l.name} (${count})`);
      b.onclick = () => { level = l.id; chrome(); draw(true); floors.querySelector<HTMLElement>(`[data-level="${CSS.escape(l.id)}"]`)?.focus(); };
      return b;
    }) : []));

    const rows: HTMLElement[] = [];
    for (const l of c.levels) {
      const here = marks.filter((m) => m.level === l.id);
      if (!here.length) continue;
      rows.push(h('h3', {}, l.name), h('ul', {}, ...here.map((m) => {
        const b = h('button', { type: 'button', 'data-mark': m.key, 'data-kind': m.kind },
          h('span', { class: `vp-sym vp-${m.kind}`, 'aria-hidden': 'true' }, KIND[m.kind][1]), h('span', {}, h('strong', {}, m.name), h('small', {}, said(m))));
        b.onclick = () => select(m.key, true);
        return h('li', {}, b);
      })));
    }
    if (!c.marks.length) rows.push(h('p', { class: 'vp-none' }, c.other.length ? t('No differences on the plan.') : t('No differences.')));
    if (c.other.length) rows.push(h('h3', {}, t('Also different, not drawn on the plan')), h('ul', { class: 'vp-other' }, ...c.other.map((w) => h('li', {}, w))));
    list.replaceChildren(...rows);
    for (const b of [prev, next]) b.toggleAttribute('disabled', !marks.length);
    elsewhere.hidden = new Set(marks.map((m) => m.level)).size < 2;
    mark();
  }

  /** The chosen change in the list, the plan and the line under the plan. */
  function mark(): void {
    const marks = visible(), i = marks.findIndex((m) => m.key === chosen), m = marks[i];
    position.textContent = m ? t('{i} of {n}', { i: i + 1, n: marks.length }) : tn(marks.length, '{n} change', '{n} changes');
    current.textContent = m ? `${m.name}: ${said(m)} · ${levelName(m.level)}` : '';
    for (const b of list.querySelectorAll<HTMLElement>('button[data-mark]')) b.toggleAttribute('aria-current', b.dataset.mark === chosen);
    for (const e of svg.querySelectorAll('[data-mark]')) e.classList.toggle('vp-current', e.getAttribute('data-mark') === chosen);
  }

  /** `go`: show its floor and bring it into view (from the list and Previous/Next; a click on the plan is there). */
  function select(key: string, go: boolean): void {
    const m = compared?.marks.find((x) => x.key === key);
    if (!m) return;
    chosen = key;
    if (go && m.level !== level) { level = m.level; chrome(); draw(true); }
    mark();
    if (go && drawable(m)) {
      const [x0, y0, x1, y1] = boundsOf([...m.was, ...m.now]);
      const w = Math.min(whole.w, Math.max(6, (x1 - x0) * 2)), hi = Math.min(whole.h, Math.max(6, (y1 - y0) * 2));
      view = { x: (x0 + x1) / 2 - w / 2, y: -(y0 + y1) / 2 - hi / 2, w, h: hi };
      apply();
    }
    // the list scrolls to the row by itself; nothing else moves
    const row = list.querySelector<HTMLElement>(`button[data-mark="${key}"]`);
    if (row) {
      const r = row.getBoundingClientRect(), box = list.getBoundingClientRect();
      if (r.top < box.top || r.bottom > box.bottom) list.scrollTop += r.top - box.top - (box.height - r.height) / 2;
    }
  }

  function step(by: 1 | -1): void {
    const marks = visible();
    if (!marks.length) return;
    const i = marks.findIndex((m) => m.key === chosen);
    const from = i >= 0 ? i : by > 0 ? -1 : 0;
    select(marks[(from + by + marks.length) % marks.length]!.key, true);
  }
  prev.onclick = () => step(-1);
  next.onclick = () => step(1);
  elsewhere.onclick = () => {
    const marks = visible(), order = compared!.levels.map((l) => l.id), here = order.indexOf(level);
    for (let k = 1; k <= order.length; k++) {
      const found = marks.find((m) => m.level === order[(here + k) % order.length]);
      if (found) return select(found.key, true);
    }
  };
  zoomIn.onclick = () => zoom(1 / 1.5);
  zoomOut.onclick = () => zoom(1.5);
  fit.onclick = () => { view = whole; apply(); };

  // drag pans, two fingers or the wheel zoom, a press that stays in place picks a mark
  const held = new Map<number, [number, number]>();
  let travelled = 0, pressed: Element | null = null;
  svg.addEventListener('pointerdown', (e) => {
    held.set(e.pointerId, [e.clientX, e.clientY]);
    if (held.size === 1) { travelled = 0; pressed = (e.target as Element).closest('[data-mark]'); } else pressed = null;
    svg.setPointerCapture(e.pointerId);
  });
  svg.addEventListener('pointermove', (e) => {
    const was = held.get(e.pointerId);
    if (!was) return;
    const before = [...held.values()];
    held.set(e.pointerId, [e.clientX, e.clientY]);
    const after = [...held.values()];
    travelled += Math.hypot(e.clientX - was[0], e.clientY - was[1]);
    if (held.size === 1) {
      if (travelled < 5) return;
      const u = unit();
      view = { ...view, x: view.x - (e.clientX - was[0]) * u, y: view.y - (e.clientY - was[1]) * u };
      apply();
    } else {
      const spread = (l: [number, number][]) => Math.hypot(l[0]![0] - l[1]![0], l[0]![1] - l[1]![1]);
      const s = spread(after);
      if (s > 1) zoom(spread(before) / s, ...at((after[0]![0] + after[1]![0]) / 2, (after[0]![1] + after[1]![1]) / 2));
    }
  });
  const lift = (e: PointerEvent) => {
    if (!held.delete(e.pointerId) || e.type !== 'pointerup' || held.size || travelled >= 5) return;
    const key = pressed?.getAttribute('data-mark');
    if (key) select(key, false);
  };
  svg.addEventListener('pointerup', lift);
  svg.addEventListener('pointercancel', lift);
  svg.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0015), ...at(e.clientX, e.clientY)); }, { passive: false });
  const watch = new ResizeObserver(() => apply());
  watch.observe(svg);

  // the editor's keys stay out, also when the focus has fallen back to the page
  const keys = (e: KeyboardEvent) => {
    const by = combosOf('diff:next').some((c) => matches(c, e)) ? 1 : combosOf('diff:prev').some((c) => matches(c, e)) ? -1 : 0;
    if (by) { e.preventDefault(); e.stopImmediatePropagation(); step(by); return; }
    if (!dialog.contains(e.target as Node) && e.key !== 'Escape' && e.key !== 'Tab') e.stopImmediatePropagation();
  };
  window.addEventListener('keydown', keys, true);
  dialog.onkeydown = (e) => { e.stopPropagation(); if ((e.ctrlKey || e.metaKey) && ['s', 'o', 'k'].includes(e.key.toLowerCase())) e.preventDefault(); };
  dialog.onclose = () => { open = false; asked++; watch.disconnect(); window.removeEventListener('keydown', keys, true); dialog.remove(); };
  done.onclick = () => dialog.close();
  document.body.append(dialog);
  dialog.showModal();

  const read = new Map<string, Promise<Version>>();
  const version = (id: string) => {
    if (!read.has(id)) read.set(id, input.load(id));
    return read.get(id)!;
  };
  async function show(): Promise<void> {
    const mine = ++asked, ids = [from.select.value, to.select.value];
    alert.textContent = '';
    current.textContent = t('Reading…');
    let sides: (Version | null)[];
    try { sides = await Promise.all(ids.map((id) => (id ? version(id) : null))); } catch (e) {
      for (const id of ids) read.delete(id);
      if (mine === asked) { alert.textContent = t('Could not read the versions: {n}', { n: (e as Error).message }); current.textContent = ''; }
      return;
    }
    if (mine !== asked) return;
    const start = performance.now();
    const files = sides.find((v) => v)?.now ?? { alts: {}, assets: {} };
    const [a, b] = sides.map((v) => (v ? { text: v.text, manifest: v.manifest } : { text: input.now.text, manifest: files }));
    try { compared = compareVersions(a!, b!); } catch (e) {
      compared = null;
      for (const el of [legend, floors, list, svg]) el.replaceChildren();
      alert.textContent = t('The versions cannot be compared: {n}', { n: (e as Error).message });
      current.textContent = '';
      return;
    }
    const first = compared.marks.find((m) => !hidden.has(m.kind));
    level = compared.levels.some((l) => l.id === level) && compared.marks.some((m) => m.level === level) ? level : first?.level ?? compared.levels[0]?.id ?? '';
    chosen = '';
    chrome();
    draw(true);
    dialog.dataset.ms = String(Math.round(performance.now() - start));
  }
  from.select.onchange = to.select.onchange = () => void show();
  void show();
}
