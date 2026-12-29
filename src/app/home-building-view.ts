// The two pictures of "The building your home is in" (#917): the storeys seen from the side, to choose the home's floor
// on, and one storey from above, the home laid in the building's outline, to drag, nudge and turn it. No geometry of
// their own: home-building-logic.ts. The building is drawn square to the page, whichever way it stands on the map.
import { ringToSite } from '../core/frame.ts';
import { lenText } from '../core/display-units.ts';
import { cleanRing, inOutline } from '../core/map-fit.ts';
import { mainFloors } from '../core/outbuild.ts';
import type { WithinStorey } from '../core/within.ts';
import type { House, P2, Wall } from '../core/spec.ts';
import { footprint } from '../geom/house-outline.ts';
import { dragEscape } from './drag-escape.ts';
import { held, homeAt, moved, slant, turnPoint, upWords, type Placing } from './home-building-logic.ts';
import { t } from './i18n.ts';
import { button, pathIn } from './map-view.ts';
import { h } from './panel.ts';
import { fitView, scaleBar, toGround, toScreen, zoomAt, type View } from './place-map-logic.ts';

// ---- from the side ---------------------------------------------------------------------------------------------

export interface FloorPicture { el: HTMLElement; draw(storeys: readonly WithinStorey[], onFloor: number, roof: string): void; focus(): void }
/** The storeys as radio buttons, the highest first: a click or the arrow keys choose the home's (lowest) one. */
export function floorPicture(choose: (i: number) => void): FloorPicture {
  const roof = h('div', { class: 'hb-roof', 'aria-hidden': 'true' }), stack = h('div', { class: 'hb-stack' });
  const el = h('div', { class: 'hb-side', role: 'radiogroup', 'aria-label': t('On which floor is your home?') }, h('div', { class: 'hb-house' }, roof, stack, h('div', { class: 'hb-ground', 'aria-hidden': 'true' })));
  let made = 0, scrolled = false;
  const input = (i: number) => stack.querySelector<HTMLInputElement>(`input[value="${i}"]`);
  return {
    el,
    focus: () => stack.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true }),
    draw(storeys, onFloor, type) {
      const list = storeys.filter((s) => !s.attic);
      if (made !== list.length) {
        made = list.length;
        const had = stack.contains(document.activeElement);
        stack.replaceChildren(...[...list].reverse().map((s) => {
          const radio = h('input', { type: 'radio', name: 'hb-floor', value: String(s.index) }) as HTMLInputElement;
          radio.onchange = () => choose(s.index);
          return h('label', { class: 'hb-storey', 'data-storey': String(s.index) }, radio, h('span', { class: 'hb-windows', 'aria-hidden': 'true' }), h('span', { class: 'hb-name' }, upWords(s.index)));
        }));
        if (had) queueMicrotask(() => input(onFloor)?.focus({ preventScroll: true }));
      }
      roof.dataset.roof = type;
      for (const s of list) {
        const row = stack.querySelector<HTMLElement>(`[data-storey="${s.index}"]`)!;
        row.style.height = `${Math.round(Math.max(30, Math.min(64, s.height * 12)))}px`;
        row.classList.toggle('home', s.home.length > 0);
      }
      const now = input(onFloor);
      if (now) now.checked = true;
      if (now && el.clientHeight && !scrolled) { scrolled = true; now.closest('label')!.scrollIntoView({ block: 'nearest' }); }
    },
  };
}

// ---- from above ------------------------------------------------------------------------------------------------

/** What of the home is drawn: its outline, walls, windows, doors and balconies, in its own metres on the site. */
export interface HomeDrawing { outline: P2[]; walls: P2[][]; windows: [P2, P2][]; doors: [P2, P2][]; balconies: P2[][] }
export function homeDrawing(house: House, outline: P2[]): HomeDrawing {
  const own = mainFloors(house.floors).filter((f) => f.walls.length).sort((a, b) => a.z - b.z)[0];
  if (!own) return { outline, walls: [], windows: [], doors: [], balconies: [] };
  const site = (r: P2[]) => ringToSite(own.frame, r) as P2[];
  /** An opening of a straight wall as a line along its middle. */
  const line = (w: Wall, a: number, b: number): [P2, P2] | null => {
    if (w.arc) return null;
    if (w.angle != null && w.origin) {
      const c = Math.cos(w.angle * Math.PI / 180), s = Math.sin(w.angle * Math.PI / 180), at = (u: number): P2 => [w.origin![0] + u * c, w.origin![1] + u * s];
      return site([at(a), at(b)]) as [P2, P2];
    }
    const [x0, y0, x1, y1] = w.rect;
    return site(w.horiz ? [[a, (y0 + y1) / 2], [b, (y0 + y1) / 2]] : [[(x0 + x1) / 2, a], [(x0 + x1) / 2, b]]) as [P2, P2];
  };
  const of = (kind: string) => own.walls.filter((w) => w.outer).flatMap((w) => w.ops.filter((o) => o.kind === kind).flatMap((o): [P2, P2][] => { const l = line(w, o.a, o.b); return l ? [l] : []; }));
  return { outline, walls: own.walls.map((w) => site(footprint(w))), windows: of('window'), doors: of('door'),
    balconies: (own.balconies ?? []).map((b) => { const [x0, y0, x1, y1] = b.rect; return site([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]); }) };
}

export interface PlaceView {
  el: HTMLElement;
  show(p: Placing, fresh?: boolean): void;
  close(): void;
}
/** One storey from above. `change`: the home was moved, `done` when it was let go or a key was pressed. */
export function placeView(home: HomeDrawing, change: ((p: Placing, done: boolean) => void) | null): PlaceView {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'pm-draw');
  const bar = h('div', { class: 'pm-scale' }), compass = h('div', { class: 'pm-north', 'aria-hidden': 'true', hidden: '' }, h('span', {}, '↑'), ' N');
  const el = h('div', { class: 'pm-map hb-plan', tabindex: '0', role: 'group', 'aria-label': change ? t('The home in the building, from above. Drag the home, or move it with the arrow keys: Shift for longer steps, Alt for 1 cm.') : t('The building from above') });
  let view: View = { centre: [0, 0], scale: 6, w: 600, h: 400 }, place: Placing | null = null, back = 0, waiting = true;
  const page = (p: P2): P2 => turnPoint(p, back), own = (r: readonly P2[]) => r.map((p) => page(homeAt(p, place!.move)));
  const path = (cls: string, ring: readonly P2[]) => `<path class="${cls}" d="${pathIn(view, ring)}"/>`;
  function draw(): void {
    if (!place) return;
    const lines = (cls: string, l: [P2, P2][]) => l.map((s) => `<path class="${cls}" d="${pathIn(view, own(s)).slice(0, -1)}"/>`).join('');
    svg.innerHTML = path('hb-building', place.base.map(page)) + home.balconies.map((b) => path('hb-balcony', own(b))).join('')
      + `<g class="hb-home">${path('pm-house', own(home.outline))}${home.walls.map((w) => path('hb-wall', own(w))).join('')}${lines('hb-window', home.windows)}${lines('hb-door', home.doors)}</g>`;
    const m = scaleBar(view.scale);
    bar.style.width = `${m * view.scale}px`;
    bar.textContent = m < 1 ? lenText(m, 1) : lenText(m, 0);
    compass.hidden = !place.geo;
    if (place.geo) (compass.firstElementChild as HTMLElement).style.transform = `rotate(${-place.geo.north - back}deg)`;
  }
  const fit = () => {
    if (!place) return;
    waiting = false;
    view = fitView([...place.base.map(page), ...own(home.outline)], view.w, view.h, 2.5);
  };
  const zoom = (f: number) => { const c = own(cleanRing(home.outline)), mid = toScreen(view, [c.reduce((s, p) => s + p[0], 0) / c.length, c.reduce((s, p) => s + p[1], 0) / c.length]); view = zoomAt(view, f, mid[0], mid[1]); draw(); };
  el.append(svg, compass, bar, h('div', { class: 'pm-tools' },
    button('+', () => zoom(1.5), { 'aria-label': t('Zoom in'), title: t('Zoom in') }),
    button('−', () => zoom(1 / 1.5), { 'aria-label': t('Zoom out'), title: t('Zoom out') }),
    button(t('Whole building'), () => { fit(); draw(); }, { 'data-hb': 'fit' })));

  const local = (e: { clientX: number; clientY: number }): P2 => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  /** The nearest a wall is drawn to: some 10 px, never over half a metre. */
  const reach = () => Math.min(0.5, 10 / view.scale);
  let drag: { id: number; at: P2; from: Placing; view: View; home: boolean; moved: boolean } | null = null, off = () => {};
  el.addEventListener('pointerdown', (e) => {
    if (drag || !place || (e.target as Element).closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    try { el.setPointerCapture(e.pointerId); } catch { /* the pointer is gone */ }
    const p = local(e);
    drag = { id: e.pointerId, at: p, from: place, view, home: !!change && inOutline(toGround(view, p[0], p[1]), own(home.outline)), moved: false };
    off = dragEscape(() => {
      if (!drag) return false;
      const { from, view: was } = drag;
      drag = null; off(); view = was;
      place = from; draw(); change?.(from, false);
      return true;
    });
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const p = local(e), dx = (p[0] - drag.at[0]) / view.scale, dy = (drag.at[1] - p[1]) / view.scale;
    if (!drag.moved && Math.hypot(p[0] - drag.at[0], p[1] - drag.at[1]) < (e.pointerType === 'touch' ? 8 : 3)) return;
    drag.moved = true;
    if (!drag.home) { view = { ...drag.view, centre: [drag.view.centre[0] - dx, drag.view.centre[1] - dy] }; return draw(); }
    const free = moved(drag.from, turnPoint([dx, dy], -back));
    place = e.altKey ? free : held(free, home.outline, reach());
    draw();
    change!(place, false);
  });
  const release = (e: PointerEvent) => {
    if (!drag || drag.id !== e.pointerId) return;
    const was = drag;
    drag = null; off();
    if (was.home && was.moved) change!(place!, true);
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('wheel', (e) => { e.preventDefault(); const p = local(e); view = zoomAt(view, Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.003), p[0], p[1]); draw(); }, { passive: false });
  el.addEventListener('keydown', (e) => {
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, P2>)[e.key];
    if (!way || !place || !change || e.target !== el || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const by = e.altKey ? 0.01 : e.shiftKey ? 1 : 0.1;
    place = moved(place, turnPoint([way[0] * by, way[1] * by], -back));
    draw();
    change(place, true);
  });
  const size = new ResizeObserver(() => {
    if (!el.clientWidth || !el.clientHeight) return;
    const other = view.w !== el.clientWidth || view.h !== el.clientHeight;
    view = { ...view, w: el.clientWidth, h: el.clientHeight };
    if (waiting || other) fit();
    draw();
    el.dataset.ready = '1';
  });
  size.observe(el);
  return {
    el,
    show(p, fresh = false) {
      const other = !place || place.base !== p.base;
      place = p;
      if (other) back = -slant(p.base);
      if (fresh || other) { waiting = true; if (el.clientWidth) { view = { ...view, w: el.clientWidth, h: el.clientHeight }; fit(); } }
      draw();
    },
    close() { size.disconnect(); },
  };
}
