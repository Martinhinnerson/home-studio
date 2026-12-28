// The "In the walls" layer over a wall's front view (#268): the runs in that wall, drawing one up to a socket, dragging
// its points, and "What is behind here?" for a spot.
import { dragEscape } from './drag-escape.ts';
import { wallHits, type HiddenRun } from '../core/hidden.ts';
import type { ElevationDrawing } from '../export/elevation.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { button, el, runFields } from './hidden-bar.ts';
import { legendMarkup, shapesMarkup, type P2, type Shape } from './hidden-draw.ts';
import { hiddenLayer, marksFor } from './hidden-layer.ts';
import { faceRun, faceSnap, fromFace, toAlong, type FaceMap, type FaceRun } from './hidden-shape.ts';
import { answer } from './hidden-words.ts';
import { t } from './i18n.ts';
import { ACCENT } from './overlay.ts';

type Mode = 'select' | 'draw' | 'ask';
export interface FrontInfo { drawing: ElevationDrawing; wall: string; floor: number }

export function frontWalls(ed: Editor, root: HTMLElement, head: HTMLElement, before: HTMLElement, paper: HTMLElement, image: HTMLImageElement) {
  const layer = hiddenLayer(ed)!;
  let info: FrontInfo | null = null, mode: Mode = 'select';
  let draft: P2[] = [], next: P2 | null = null, ask: P2 | null = null;
  let vertex: number | null = null;
  let press: { id: number; x: number; y: number; drag: { id: string; points: P2[]; i: number; inserted: boolean } | null; moved: boolean } | null = null;

  const toggle = el('input', { type: 'checkbox', id: 'walls-front' });
  toggle.onchange = () => layer.set(toggle.checked);
  head.insertBefore(el('label', { class: 'walls-toggle' }, toggle, el('span', {}, t('In the walls'))), before);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.id = 'front-walls';
  paper.append(svg);
  const bar = el('div', { id: 'front-walls-bar' });
  root.append(bar);

  // --- the face's own coordinates: x from its left end, height above the floor ---------------------------------
  const map = (): FaceMap => ({ start: info!.drawing.wallStart, dir: info!.drawing.wallDir });
  const sheet = (p: P2): P2 => info!.drawing.toSheet(p[0], p[1]);
  /** Sheet units per screen pixel, and metres per screen pixel. */
  const unit = () => 1 / (svg.getScreenCTM()?.a || 1);
  const metres = () => unit() / (info!.drawing.toSheet(1, 0)[0] - info!.drawing.toSheet(0, 0)[0]);
  const facePoint = (ev: { clientX: number; clientY: number }): P2 => {
    const m = svg.getScreenCTM()!.inverse(), x = m.a * ev.clientX + m.c * ev.clientY + m.e, y = m.b * ev.clientX + m.d * ev.clientY + m.f;
    const o = info!.drawing.toSheet(0, 0), k = info!.drawing.toSheet(1, 0)[0] - o[0];
    return [(x - o[0]) / k, (o[1] - y) / k];
  };
  const px = (p: P2, ev: { clientX: number; clientY: number }) => Math.hypot(...sub(p, facePoint(ev))) / metres();

  function runs(): FaceRun[] {
    const house = layer.house();
    if (!house || !info) return [];
    try {
      return wallHits(house, ed.raw, info.wall).hits.map((h) => faceRun(h, map()));
    } catch { return []; }
  }
  const selected = () => runs().find((r) => r.run.id === layer.selected) ?? null;

  /** What a point snaps to: electrical points, things against the face, openings' corners, other runs, floor, top, ends. */
  function marks(except?: string): P2[] {
    const d = info!.drawing;
    return [
      ...d.points.map((p): P2 => [p.x, p.z]),
      ...d.items.flatMap((i): P2[] => [[(i.x0 + i.x1) / 2, i.z1], [(i.x0 + i.x1) / 2, i.z0]]),
      ...d.openings.flatMap((o): P2[] => [[o.x0, o.z0], [o.x1, o.z0], [o.x0, o.z1], [o.x1, o.z1]]),
      ...runs().filter((r) => r.run.id !== except).flatMap((r) => r.lines.flat()),
      [0, 0], [d.length, 0], [0, d.top], [d.length, d.top],
    ];
  }
  function snap(ev: PointerEvent, previous: P2 | null, except?: string): P2 {
    let p = facePoint(ev);
    const d = info!.drawing;
    p = [Math.max(0, Math.min(d.length, p[0])), Math.max(0, Math.min(d.top, p[1]))];
    return ev.altKey ? [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000] : faceSnap(p, marks(except), previous, (ev.pointerType === 'touch' ? 14 : 8) * metres());
  }

  // --- changes ----------------------------------------------------------------------------------------------

  function finish(): void {
    const s = layer.settings, house = layer.house();
    if (!info || !house) return;
    if (draft.length < 2) return ed.toast(t('This kind of run needs at least two points.'));
    const points = fromFace(draft, map());
    const cmd = {
      op: 'hidden.add', kind: s.kind,
      in_wall: { wall: info.wall, points, side: info.drawing.faceSide, ...(s.depth !== null ? { depth: s.depth } : {}) },
      ...(s.size !== null ? { size: s.size } : {}), ...marksFor(s.sure, { depth: s.depth !== null, size: s.size !== null }),
    } as EditCommand;
    const changes = layer.commit([cmd]);
    if (!changes) return;
    draft = [];
    next = null;
    mode = 'select';
    layer.select(String(changes[0]!.id));
    draw();
  }
  /** A run's new points: a run bent in the wall from now on. */
  function save(id: string, points: P2[]): void {
    layer.commit([{ op: 'hidden.set', id, in_wall: { points: fromFace(points, map()) }, z: null } as EditCommand], id);
  }
  function removePoint(): void {
    const sel = selected();
    if (!sel?.points || vertex === null) return;
    if (sel.points.length <= 2) return ed.toast(t('A run keeps at least two points. Delete the run instead.'));
    const i = vertex;
    vertex = null;
    save(sel.run.id, sel.points.filter((_, k) => k !== i));
    draw();
  }
  const reset = () => { draft = []; next = null; draw(); };
  const setMode = (m: Mode) => { mode = m; draft = []; next = ask = null; vertex = null; if (m !== 'select') layer.select(null); draw(); };

  // --- drawing ----------------------------------------------------------------------------------------------

  function place(): void {
    if (!info) return;
    const d = info.drawing;
    Object.assign(svg.style, { left: `${image.offsetLeft}px`, top: `${image.offsetTop}px`, width: `${image.offsetWidth}px`, height: `${image.offsetHeight}px` });
    svg.setAttribute('viewBox', `0 0 ${d.width} ${d.height}`);
    const o = d.toSheet(0, 0);                    // where the face's origin is, and sheet units per metre
    svg.dataset.face = `${o[0]} ${o[1]} ${d.toSheet(1, 0)[0] - o[0]}`;
  }
  function overlay(): void {
    if (!info || !layer.on) return void (svg.innerHTML = '');
    const k = unit(), list = runs(), drag = press?.drag;
    const shapes: Shape<P2>[] = list.map((r) => ({ id: r.run.id, kind: r.run.kind, sure: r.run.confirmed?.includes('position') ?? false, lines: drag?.id === r.run.id ? [drag.points] : r.lines }));
    let out = shapesMarkup(shapes, sheet, { selected: layer.selected, k });
    const dot = (p: P2, r: number, fill: string, data: string) => { const [x, y] = sheet(p); return `<circle ${data} cx="${x}" cy="${y}" r="${r * k}" fill="${fill}" stroke="${ACCENT}" stroke-width="${2 * k}"/>`; };
    if (draft.length) {
      const line = next ? [...draft, next] : draft;
      out += shapesMarkup([{ id: 'draft', kind: layer.settings.kind, sure: layer.settings.sure === 'measured', lines: [line] }], sheet, { k });
      out += draft.map((p) => dot(p, 4, '#fff', 'data-draft=""')).join('');
    }
    const points = drag?.points ?? selected()?.points;
    if (points && mode === 'select') {
      if (!drag) out += points.slice(1).map((q, i) => dot(mid(points[i]!, q), 5, '#fff', `data-mid="${i + 1}"`)).join('');
      out += points.map((p, i) => dot(p, 6.5, vertex === i ? ACCENT : '#fff', `data-vertex="${i}"`)).join('');
    }
    if (ask) {
      const [x, y] = sheet(ask);
      out += `<g data-ask=""><circle cx="${x}" cy="${y}" r="${9 * k}" fill="none" stroke="#14201b" stroke-width="${2.5 * k}"/><path d="M${x - 14 * k} ${y}h${28 * k}M${x} ${y - 14 * k}v${28 * k}" stroke="#14201b" stroke-width="${1.2 * k}"/></g>`;
    }
    svg.innerHTML = out;
  }

  function fill(): void {
    const on = layer.on;
    toggle.checked = on;
    root.classList.toggle('walls', on);
    svg.style.display = on ? '' : 'none';
    bar.hidden = !on;
    if (!on || !info) return void bar.replaceChildren();
    const sel = selected();
    const modes = el('div', { class: 'modes', role: 'group', 'aria-label': t('In the walls') }, ...([['select', t('Select')], ['draw', t('Draw a run')], ['ask', t('What is behind here?')]] as [Mode, string][]).map(([m, name]) => {
      const b = button(name, `mode-${m}`, () => setMode(m));
      b.setAttribute('aria-pressed', String(mode === m));
      b.classList.toggle('on', mode === m);
      return b;
    }));
    const body: HTMLElement[] = [];
    if (mode === 'ask') {
      if (!ask) body.push(el('p', { class: 'muted' }, t('Click the spot on the wall.')));
      else {
        const house = layer.house()!;
        const a = answer(house, ed.raw, info.wall, toAlong(map(), ask[0]), ask[1], info.drawing.faceSide);
        body.push(el('div', { id: 'walls-answer', role: 'status' }, el('strong', {}, a.title), ...a.at.map((x) => el('p', { class: 'hit' }, x)),
          ...(a.around.length ? [el('p', { class: 'muted' }, t('Also entered nearby:')), ...a.around.map((x) => el('p', {}, x))] : []), el('p', { class: 'caution' }, a.caution)));
      }
    } else if (mode === 'draw' || sel) {
      const acts: HTMLElement[] = [];
      if (mode === 'draw') {
        body.push(el('p', { class: 'muted' }, t('Click the next point; Enter or Finish ends the run.')));
        const done = button(t('Finish'), 'finish', finish), stop = button(t('Cancel'), 'cancel', reset);
        done.disabled = draft.length < 2;
        stop.disabled = !draft.length;
        acts.push(done, stop);
      } else {
        if (sel!.points && vertex !== null) acts.push(button(t('Remove point'), 'remove-point', removePoint));
        acts.push(button(t('Delete run'), 'delete', () => { vertex = null; layer.remove(sel!.run.id); }), button(t('Done'), 'done', () => layer.select(null)));
        body.push(el('strong', {}, sel!.run.id));
        if (!sel!.points) body.push(el('p', { class: 'muted' }, sel!.run.path ? t('This run is drawn on the plan: change its points there.') : t('This run covers an area: it has no points to drag.')));
      }
      body.push(el('div', { class: 'fields' }, ...runFields(layer, { id: 'front-walls', wall: true, height: false, redraw: draw })), el('div', { class: 'acts' }, ...acts));
    } else body.push(el('p', { class: 'muted' }, runs().length ? t('Click a run to select it.') : t('Nothing entered in this wall.')));
    const legend = el('div', { class: 'walls-legend-row' });
    legend.innerHTML = legendMarkup(runs().map((r) => r.run.kind));
    if (!runs().length) legend.replaceChildren();
    bar.replaceChildren(modes, ...body, legend);
  }
  function draw(): void { fill(); place(); overlay(); }

  // --- the pointer ------------------------------------------------------------------------------------------

  svg.addEventListener('pointerdown', (ev) => {
    if (!info || !layer.on || ev.button !== 0 || !ev.isPrimary) return;
    press = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, drag: null, moved: false };
    const sel = mode === 'select' ? selected() : null;
    if (sel?.points) {
      const reach = ev.pointerType === 'touch' ? 18 : 10, pts = sel.points;
      let i = pts.findIndex((p) => px(p, ev) <= reach), inserted = false, points = pts.map((p): P2 => [p[0], p[1]]);
      if (i < 0) {
        const k = pts.slice(1).findIndex((q, j) => px(mid(pts[j]!, q), ev) <= reach);
        if (k >= 0) { i = k + 1; points.splice(i, 0, mid(pts[k]!, pts[k + 1]!)); inserted = true; }
      }
      if (i >= 0) press.drag = { id: sel.run.id, points, i, inserted };
    }
    (document.activeElement as HTMLElement | null)?.closest?.<HTMLElement>('input, select')?.blur();      // what was typed counts
    svg.setPointerCapture(ev.pointerId);
    ev.preventDefault();
    const off = dragEscape(() => { off(); if (!press) return false; press = null; overlay(); return true; });
    svg.addEventListener('lostpointercapture', off, { once: true });
  });
  svg.addEventListener('pointermove', (ev) => {
    if (!info || !layer.on) return;
    if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > (ev.pointerType === 'touch' ? 9 : 4)) press.moved = true;
    if (press?.drag && press.moved) { press.drag.points[press.drag.i] = snap(ev, press.drag.points[press.drag.i - 1] ?? press.drag.points[press.drag.i + 1] ?? null, press.drag.id); overlay(); }
    else if (mode === 'draw' && draft.length && ev.pointerType === 'mouse') { next = snap(ev, draft[draft.length - 1]!); overlay(); }
  });
  svg.addEventListener('pointercancel', () => { press = null; overlay(); });
  svg.addEventListener('pointerup', (ev) => {
    const p = press;
    press = null;
    if (!p || p.id !== ev.pointerId || !info) return;
    if (p.drag) {
      vertex = p.drag.i;
      if (p.moved || p.drag.inserted) save(p.drag.id, p.drag.points);
      return draw();
    }
    if (p.moved) return;
    if (mode === 'ask') { ask = facePoint(ev); return draw(); }
    if (mode === 'draw') {
      const last = draft[draft.length - 1] ?? null, q = snap(ev, last);
      if (last && px(last, ev) <= (ev.pointerType === 'touch' ? 14 : 6)) return finish();
      draft.push(q);
      next = null;
      return draw();
    }
    let best: HiddenRun | null = null, near = ev.pointerType === 'touch' ? 18 : 9;
    for (const r of runs()) for (const line of r.lines) for (let i = 0; i < line.length; i++) {
      const d = segment(facePoint(ev), line[i]!, line[i + 1] ?? line[i]!) / metres();
      if (d <= near) { best = r.run; near = d; }
    }
    vertex = null;
    layer.select(best?.id ?? null);
    draw();
  });

  const sizes = new ResizeObserver(() => { place(); overlay(); });
  sizes.observe(image);
  sizes.observe(paper);
  image.addEventListener('load', draw);
  const off = layer.onChange(draw);

  return {
    update(now: FrontInfo) { info = now; draw(); },
    /** Keys that are this layer's before they close the view or reach the house. */
    key(e: KeyboardEvent): boolean {
      if (!layer.on || e.ctrlKey || e.metaKey || e.altKey) return false;
      if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return false;
      const del = e.key === 'Delete' || e.key === 'Backspace';
      if (mode === 'draw' && draft.length) {
        if (e.key === 'Enter') finish();
        else if (e.key === 'Escape') reset();
        else if (del) { draft.pop(); draw(); }
        else return false;
        return true;
      }
      if (mode !== 'select' && e.key === 'Escape') { setMode('select'); return true; }
      const sel = selected();
      if (!sel) return del && mode !== 'select';          // while drawing or asking, Delete never reaches the wall
      if (e.key === 'Escape') { vertex = null; layer.select(null); return true; }
      if (!del) return false;
      if (vertex !== null && (sel.points?.length ?? 0) > 2) removePoint();
      else { vertex = null; layer.remove(sel.run.id); }
      return true;
    },
    close() {
      off();
      sizes.disconnect();
      layer.select(null);
      ed.vp.requestRender();
    },
  };
}
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const mid = (a: P2, b: P2): P2 => [Math.round((a[0] + b[0]) * 500) / 1000, Math.round((a[1] + b[1]) * 500) / 1000];
function segment(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const k = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
}
