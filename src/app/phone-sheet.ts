// On a narrow screen the side panel (or the chat) is a sheet under the view (#219): a handle gives it three
// heights, by drag or by button, remembered per browser. Its small height is its place in the layout; taller,
// it grows up over the view (touch.css, --sheet-cover), and the view moves just enough to keep the selected
// thing above it. Never while a pointer is down, and never for a thing that was panned out of sight.

import { Vector3 } from 'three';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { PHONE } from './panel-layout.ts';
import { footprints } from './selection-draw.ts';
import { refOf } from './selection-set.ts';
import { nearestSize, nextSize, panToShow, readSizes, SHEET_KEY, SHEET_SIZES, sheetHeight, type SheetSize, type Span } from './sheet-logic.ts';
import type { Viewport } from './viewport.ts';

const SVG = '<svg viewBox="0 0 40 16" aria-hidden="true"><path d="M8 4h24"/><path d="M15 13l5-4 5 4"/></svg>';
/** What floats over the foot of the view. */
const OVER = ['#context-bar', '#floor-chip', '#nav', '#display-options'];

export function installPhoneSheet(main: HTMLElement, ed: Editor, vp: Viewport): void {
  const phone = matchMedia(PHONE);
  let raw: string | null = null;
  try { raw = localStorage.getItem(SHEET_KEY); } catch { /* storage unavailable */ }
  const sizes = readSizes(raw);
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.id = 'sheet-handle';
  handle.innerHTML = SVG;
  handle.hidden = true;
  main.append(handle);

  const sheet = () => main.querySelector<HTMLElement>(main.classList.contains('chat-open') ? ':scope > #chat' : ':scope > #panel');
  const which = () => (main.classList.contains('chat-open') ? 'chat' : 'panel');
  let cover = 0, dragged: number | null = null;
  // (the handle's upper half stays over the view, so a full sheet never covers the top bar)
  const room = () => main.clientHeight - (document.getElementById('tools')?.offsetHeight ?? 0) - 20;
  const names = (): Record<SheetSize, string> => ({ small: t('small'), half: t('half'), full: t('full') });

  const setCover = (px: number) => {
    if (px === cover) return;
    cover = px;
    main.style.setProperty('--sheet-cover', `${px}px`);
    vp.requestRender();                      // the floating controls moved: labels keep clear of them
  };
  const apply = () => {
    const el = sheet();
    const shown = phone.matches && !!el && el.offsetHeight > 0;
    handle.hidden = !shown;
    if (!shown) { setCover(0); return schedule(); }
    const base = el.offsetHeight - cover, size = sizes[which()];
    setCover(Math.max(0, Math.round((dragged ?? sheetHeight(size, base, room())) - base)));
    handle.dataset.size = size;
    const label = t('Panel height: {size}. Drag, or press to change.', { size: names()[size] });
    handle.setAttribute('aria-label', label);
    handle.title = label;
    schedule();
  };
  const choose = (size: SheetSize) => {
    sizes[which()] = size;
    try { localStorage.setItem(SHEET_KEY, JSON.stringify(sizes)); } catch { /* for this page only */ }
    apply();
  };

  // --- the handle: drag to any height, which settles on the nearest of the three; a press steps through them
  let grab: { id: number; y: number; height: number; moved: boolean } | null = null, justDragged = false;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    grab = { id: e.pointerId, y: e.clientY, height: sheet()!.offsetHeight, moved: false };
    justDragged = false;
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', (e) => {
    if (!grab || e.pointerId !== grab.id) return;
    if (!grab.moved && Math.abs(e.clientY - grab.y) < 8) return;
    grab.moved = true;
    dragged = Math.min(room(), Math.max(sheet()!.offsetHeight - cover, grab.height + grab.y - e.clientY));
    apply();
  });
  const release = (e: PointerEvent) => {
    if (!grab || e.pointerId !== grab.id) return;
    const g = grab;
    grab = null;
    if (!g.moved) return;                    // a press: the click steps
    justDragged = true;
    const base = sheet()!.offsetHeight - cover, h = dragged ?? g.height;
    dragged = null;
    choose(nearestSize(h, base, room()));
  };
  handle.addEventListener('pointerup', release);
  handle.addEventListener('pointercancel', release);
  handle.addEventListener('click', (e) => {
    if (justDragged && e.detail) { justDragged = false; return; }
    choose(nextSize(sizes[which()]));
  });
  handle.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    choose(SHEET_SIZES[Math.max(0, Math.min(2, SHEET_SIZES.indexOf(sizes[which()]) + step))]!);
  });

  // --- the selected thing stays above the sheet and what floats over the view's foot
  const down = new Set<number>();
  let queued = false, seen = '', before: Span | null = null;
  const thing = (): { left: number; right: number; top: number; bottom: number } | null => {
    const polys = [...footprints(ed, ed.selected).values()].flat();
    if (!polys.length) return null;
    const r = vp.el.getBoundingClientRect(), z = vp.floorZ(), pts: [number, number][] = [];
    for (const poly of polys) for (const [x, y] of poly) {
      pts.push(vp.toScreen([x, y, z]));
      if (vp.mode !== 'plan') pts.push(vp.toScreen([x, y, z + 1]));      // in 3D it has some height
    }
    const xs = pts.map((p) => p[0] + r.left), ys = pts.map((p) => p[1] + r.top);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  /** The part of the view over the thing's column that nothing covers. */
  const free = (left: number, right: number): Span => {
    const r = vp.el.getBoundingClientRect(), views = document.getElementById('views')?.getBoundingClientRect();
    let bottom = r.bottom;
    for (const el of [sheet(), handle, ...OVER.map((s) => document.querySelector<HTMLElement>(s))]) {
      const b = el?.getBoundingClientRect();
      if (!el || !b || !b.width || !b.height || getComputedStyle(el).visibility === 'hidden') continue;
      if (b.left < right && b.right > left) bottom = Math.min(bottom, b.top);
    }
    return { top: Math.max(r.top, views?.height ? views.bottom : r.top), bottom };
  };
  const check = () => {
    queued = false;
    if (down.size) return;                   // checked again when the last one lifts
    if (!phone.matches || !ed.house) { before = null; seen = ''; return; }
    const refs = ed.selected.map(refOf).join(' ');
    const box = refs ? thing() : null;
    if (!box) { seen = refs; before = null; return; }
    const fresh = refs !== seen;
    seen = refs;
    const r = vp.el.getBoundingClientRect(), now = free(box.left, box.right);
    const onView = box.left < r.right && box.right > r.left && (box.top + box.bottom) / 2 > r.top && (box.top + box.bottom) / 2 < r.bottom;
    const up = fresh ? (onView ? panToShow(box, now, null) : 0) : before ? panToShow(box, now, before) : 0;
    before = now;
    if (up > 0.5) pan(vp, up);
  };
  function schedule(): void {
    if (queued) return;
    queued = true;
    requestAnimationFrame(check);
  }
  window.addEventListener('pointerdown', (e) => { if (e.target === vp.renderer.domElement || e.target === handle) down.add(e.pointerId); }, true);
  for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, (e) => { if (down.delete(e.pointerId) && !down.size) setTimeout(schedule); }, true);
  window.addEventListener('blur', () => down.clear());

  ed.on((what) => { if (what === 'selection') schedule(); });
  // the sheet shown, hidden or swapped for the chat, and the option bar growing, all change what is free
  const resized = new ResizeObserver(apply);
  resized.observe(main);
  for (const s of ['#panel', '#chat', '#context-bar']) { const el = document.querySelector(s); if (el) resized.observe(el); }
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.id === 'chat') resized.observe(n);
    apply();
  }).observe(main, { childList: true, attributes: true, attributeFilter: ['class'] });
  phone.addEventListener('change', apply);
  apply();
}

/** Move the view's content up by `px` screen pixels, keeping the camera's angle and zoom. */
function pan(vp: Viewport, px: number): void {
  const up = new Vector3(0, 1, 0).applyQuaternion(vp.camera.quaternion).multiplyScalar(-px * vp.metresPerPixel());
  vp.controls.target.add(up);
  vp.camera.position.add(up);
  vp.controls.update();
  vp.camera.updateMatrixWorld();
  vp.requestRender();
}
