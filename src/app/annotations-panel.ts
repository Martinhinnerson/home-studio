// Instructions for agents (P5, #314): circles, arrows and notes drawn on the model with the task drawer's marking tools,
// saved beside the house (/api/annotations, development server). Each keeps its text, the camera, the objects it points
// at and the draft revision. Show frames its target again; a target that is gone is reported and never replaced by
// another object (the camera it was drawn from is shown instead). Agents read them with `home-studio annotations`.
import { dragEscape } from './drag-escape.ts';
import { askYes } from './ask-dialog.ts';
import { Vector3 } from 'three';
import { describeShape, describeTarget, pinTargets, resolveTargets, type Annotation, type AnnotationKind, type TargetState } from '../tasks/annotations.ts';
import type { P3, Surface } from '../tasks/sketch.ts';
import type { Editor } from './editor.ts';
import { revisionOf } from './proposal-review.ts';
import { planePoint, startAt } from './task-marks.ts';
import { cameraNow, moveCamera } from './views-camera.ts';
import { lang, msg, t } from './i18n.ts';

type Draft = { kind: AnnotationKind; floor: string; points: P3[]; surface: Surface; pointer: number };
const SVG = 'http://www.w3.org/2000/svg';
const COLOR = '#2457c5';
const KINDS = [['circle', msg('Circle'), msg('Draw a circle on the model')], ['arrow', msg('Arrow'), msg('Draw an arrow on the model')], ['note', msg('Note'), msg('Draw a note on the model')]] as const;
/** A number as the page writes it, to the centimetre. */
const num = (x: number) => (Math.round(x * 100) / 100 + 0).toLocaleString(lang, { maximumFractionDigits: 2, useGrouping: false });
/** describeShape and describeTarget (tasks/annotations.ts) in the page's language; agents read theirs in English. */
function shapeText(a: Annotation): string {
  if (lang === 'en') return describeShape(a);
  const [p, q] = a.points, at = { x: num(p[0]), y: num(p[1]), z: num(p[2]), floor: a.floor };
  if (a.kind === 'circle') return t('circle r {r} m at x {x}, y {y}, z {z} [{floor}]', { ...at, r: num(Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])) });
  if (a.kind === 'arrow') return t('arrow from x {x}, y {y}, z {z} to x {x2}, y {y2}, z {z2} [{floor}]', { ...at, x2: num(q[0]), y2: num(q[1]), z2: num(q[2]) });
  return t('note at x {x}, y {y}, z {z} [{floor}]', at);
}
function targetText(s: TargetState): string {
  if (lang === 'en') return describeTarget(s);
  if (!('now' in s)) return s.status === 'missing' ? t('{ref}: no longer there', { ref: s.ref }) : t('{ref}: more than one thing could be meant', { ref: s.ref });
  const name = s.now !== s.ref ? t('{now} (was {ref})', { now: s.now, ref: s.ref }) : s.now;
  return s.status === 'changed' ? t('{what}: changed since', { what: name }) : name;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'class') e.className = String(v); else (e as any)[k] = v;
  e.append(...kids);
  return e;
};

/** The points of a circle in its surface's plane, for drawing. */
export function circlePoints(centre: P3, rim: P3, normal: P3, n = 40): P3[] {
  const c = new Vector3(...centre), nn = new Vector3(...normal).normalize();
  const u = new Vector3(...rim).sub(c).projectOnPlane(nn);
  const r = u.length();
  if (r < 1e-6) return [centre];
  u.normalize();
  const v = new Vector3().crossVectors(nn, u);
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * 2 * Math.PI;
    const p = c.clone().addScaledVector(u, r * Math.cos(a)).addScaledVector(v, r * Math.sin(a));
    return [p.x, p.y, p.z] as P3;
  });
}

async function api<T>(house: string, path = '', init?: { method: string; body?: unknown }): Promise<T> {
  const r = await fetch('/api/annotations' + path + '?house=' + encodeURIComponent(house), {
    method: init?.method ?? 'GET', headers: init ? { 'content-type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : init ? '{}' : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as any).error ?? `HTTP ${r.status}`);
  return data as T;
}

export function mountAnnotations(ed: Editor, drawer: HTMLElement, house: () => string) {
  const vp = ed.vp, studio = () => (window as any).studio ?? {};
  const layer = el('div', { class: 'annotation-marks' });
  vp.el.append(layer);
  const text = el('textarea', { id: 'annotation-text', rows: 2, maxLength: 1000, placeholder: t('Instruction for an agent, then draw where (optional for circles and arrows)') }) as HTMLTextAreaElement;
  const buttons = KINDS.map(([, label, title]) => el('button', { type: 'button', textContent: t(label), title: t(title) }) as HTMLButtonElement);
  const message = el('div', { class: 'task-message', role: 'status' });
  const list = el('div', { class: 'annotation-list' });
  const section = el('section', { class: 'annotations' }, el('h4', { textContent: t('Instructions for agents') }), text,
    el('div', { class: 'task-mark-controls' }, ...buttons), message, list);
  const cancel = el('button', { type: 'button', class: 'task-mark-cancel', hidden: true }) as HTMLButtonElement;
  vp.el.append(cancel);

  let items: Annotation[] = [], states = new Map<string, TargetState[]>(), key = '', generation = 0;
  let mode: AnnotationKind | null = null, draft: Draft | null = null;
  const say = (text: string, bad = false) => { message.textContent = text; message.classList.toggle('bad', bad); };
  const revision = () => { try { return ed.doc ? revisionOf(ed.doc.toString()) : ''; } catch { return ''; } };

  // ---- drawing on the view ----------------------------------------------------------------------------------
  function paint(kind: AnnotationKind, points: P3[], normal: P3, color: string, label?: { text: string; onclick?: () => void }) {
    const pts = (kind === 'circle' ? circlePoints(points[0], points[1], normal) : points).map((p) => vp.toScreen(p));
    if (kind !== 'note') {
      const svg = document.createElementNS(SVG, 'svg');
      const line = document.createElementNS(SVG, 'polyline');
      let all = pts;
      if (kind === 'arrow' && pts.length === 2) {
        const [[x0, y0], [x1, y1]] = pts, L = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / L, uy = (y1 - y0) / L, h = Math.min(14, L / 2);
        all = [pts[0], pts[1], [x1 - h * ux + h * .5 * uy, y1 - h * uy - h * .5 * ux], pts[1], [x1 - h * ux - h * .5 * uy, y1 - h * uy + h * .5 * ux]];
      }
      line.setAttribute('points', all.map((p) => p.join(',')).join(' '));
      line.setAttribute('stroke', color); line.setAttribute('fill', 'none'); line.setAttribute('stroke-width', '3');
      svg.append(line);
      layer.append(svg);
    }
    if (!label) return;
    const [x, y] = kind === 'circle' ? vp.toScreen(points[0]) : pts[0];   // a circle's centre, an arrow's tail
    const b = el('button', { type: 'button', textContent: label.text, title: t('Show this instruction') }) as HTMLButtonElement;
    Object.assign(b.style, { left: x + 'px', top: y + 'px', background: color });
    if (label.onclick) b.onclick = label.onclick; else b.disabled = true;
    layer.append(b);
  }
  function draw() {
    layer.replaceChildren();
    if (!ed.doc || (!mode && drawer.classList.contains('hidden'))) return;
    const floor = vp.floors[vp.floor]?.id;
    for (const a of items) if (a.status === 'open' && (vp.site || a.floor === floor)) {
      paint(a.kind, a.points, a.normal, a.color, { text: a.id + (a.kind === 'note' ? ' ' + a.text.slice(0, 40) : ''), onclick: () => show(a) });
    }
    if (draft) paint(draft.kind, draft.points, draft.surface.normal, COLOR, draft.kind === 'note' ? { text: '●' } : undefined);
  }
  const prev = vp.onRender;
  vp.onRender = () => { prev?.(); draw(); };

  function stop() {
    if (draft && layer.hasPointerCapture?.(draft.pointer)) layer.releasePointerCapture(draft.pointer);
    draft = null; mode = null;
    layer.classList.remove('drawing');
    drawer.classList.remove('hidden');
    cancel.hidden = true;
    draw();
  }
  cancel.onclick = stop;
  buttons.forEach((b, i) => b.onclick = () => {
    if (!ed.ready) return ed.toast(t('Open a house and wait for it to load.'));
    if (!house()) return ed.toast(t('Instructions are saved beside a served house: open one with ?example=.'));
    const kind = KINDS[i]![0];
    if (kind === 'note' && !text.value.trim()) { say(t('Write the note first.'), true); text.focus(); return; }
    mode = kind;
    drawer.classList.add('hidden');
    layer.classList.add('drawing');
    cancel.hidden = false;
    cancel.textContent = kind === 'note' ? t('Click where · Cancel (Esc)') : kind === 'circle' ? t('Drag from the centre · Cancel (Esc)') : t('Drag from tail to head · Cancel (Esc)');
  });
  document.addEventListener('keydown', (ev) => {
    if (!mode) return;
    ev.stopPropagation();
    if (ev.key === 'Escape') { ev.preventDefault(); stop(); }
  }, true);
  layer.addEventListener('pointerdown', (ev) => {
    if (!mode || ev.button !== 0 || draft) return;
    const hit = startAt(ed, ev);
    if (!hit) return;
    ev.stopImmediatePropagation();
    layer.setPointerCapture(ev.pointerId);
    const off = dragEscape(() => {                      // the mark goes, its kind stays ready (#866)
      off();
      if (!draft) return false;
      const id = draft.pointer;
      draft = null;
      layer.releasePointerCapture(id);
      draw();
      return true;
    });
    layer.addEventListener('lostpointercapture', off, { once: true });
    draft = { kind: mode, floor: hit.floor, points: mode === 'note' ? [hit.point] : [hit.point, hit.point], surface: hit.surface, pointer: ev.pointerId };
    draw();
  }, true);
  layer.addEventListener('pointermove', (ev) => {
    if (!draft || ev.pointerId !== draft.pointer || draft.kind === 'note') return;
    ev.stopImmediatePropagation();
    const p = planePoint(ed, ev, { surface: draft.surface, points: [draft.points[0]] });
    if (p) { draft.points[1] = p; draw(); }
  }, true);
  layer.addEventListener('pointercancel', (ev) => { if (draft) { ev.stopImmediatePropagation(); stop(); } }, true);
  layer.addEventListener('pointerup', (ev) => {
    if (!draft || ev.pointerId !== draft.pointer) return;
    ev.stopImmediatePropagation();
    const d = draft;
    // an arrow is about what its head points at; a circle and a note about what they are on
    const head = d.kind === 'arrow' ? startAt(ed, ev) : null;
    const ref = (s?: Surface | null) => s?.uid ?? s?.src;
    const refs = [ref(head?.surface), ref(d.surface)].filter((r): r is string => !!r).slice(0, 1);
    stop();
    void save(d, refs);
  }, true);

  async function save(d: Draft, refs: string[]) {
    let pinned: ReturnType<typeof pinTargets> = { targets: [], pins: {} };
    try { pinned = pinTargets(ed.raw, refs); } catch { /* drawn on something the file does not name (the ground): no target */ }
    try {
      const a = await api<Annotation>(house(), '', { method: 'POST', body: {
        kind: d.kind, text: text.value, color: COLOR, floor: d.floor, points: d.points, normal: d.surface.normal,
        camera: cameraNow(vp), view: vp.mode === 'plan' ? 'plan' : 'floor', revision: revision(), ...pinned,
      } });
      text.value = '';
      say(a.targets.length ? t('Saved {id} on {targets}.', { id: a.id, targets: a.targets.map((x) => x.label).join(', ') }) : t('Saved {id}.', { id: a.id }));
      await refresh();
    } catch (e) { say((e as Error).message, true); }
  }

  // ---- reopening ------------------------------------------------------------------------------------------
  function goTo(a: Annotation) {
    const s = studio();
    if (a.view !== (vp.mode === 'plan' ? 'plan' : 'floor')) s.setView?.(a.view);
    if (a.floor === 'site') { if (!vp.site) s.setSite?.(); }
    else {
      const i = vp.floors.findIndex((f) => f.id === a.floor);
      if (i >= 0 && (vp.site || i !== vp.floor)) s.setFloor?.(i);
    }
  }
  /** Frames the target, else (none, or gone) the camera it was drawn from. Returns what it said. */
  function show(a: Annotation, camera = false): string {
    goTo(a);
    const st = resolveTargets(ed.raw, a);
    states.set(a.id, st);
    const found = st.find((x): x is Extract<TargetState, { now: string }> => x.status === 'ok' || x.status === 'changed');
    const gone = st.filter((x) => x.status === 'missing' || x.status === 'ambiguous');
    let said = '';
    if (!camera && found) {
      const sel = ed.selectionFrom({ uid: found.now }) ?? ed.selectionFrom({ src: found.now });
      if (sel) { ed.select(sel); if (studio().fitSelection?.()) said = t('{id}: framed {target}.', { id: a.id, target: found.now }); }
    }
    if (!said) {
      moveCamera(vp, a.camera, null);
      said = t('{id}: the camera it was drawn from.', { id: a.id });
    }
    if (gone.length) said += ' ' + gone.map(targetText).join('; ') + ' ' + t('Not retargeted.');
    say(said, gone.length > 0);
    renderList();
    return said;
  }

  async function setStatus(a: Annotation, status: 'open' | 'done' | 'delete') {
    try {
      await api(house(), '/' + a.id, status === 'delete' ? { method: 'DELETE' } : { method: 'PATCH', body: { status } });
      await refresh();
    } catch (e) { say((e as Error).message, true); }
  }

  function renderList() {
    const rev = revision();
    list.replaceChildren(...(items.length ? items.map((a) => {
      const st = states.get(a.id) ?? [];
      const bad = st.filter((x) => x.status === 'missing' || x.status === 'ambiguous');
      const where = st.length ? st.map(targetText).join('; ') : t('no target');
      const showB = el('button', { type: 'button', textContent: t('Show'), title: t('Frame its target') }) as HTMLButtonElement;
      showB.onclick = () => show(a);
      const camB = el('button', { type: 'button', textContent: t('View'), title: t('The camera it was drawn from') }) as HTMLButtonElement;
      camB.onclick = () => show(a, true);
      const doneB = el('button', { type: 'button', textContent: a.status === 'done' ? t('Reopen') : t('Done') }) as HTMLButtonElement;
      doneB.onclick = () => setStatus(a, a.status === 'done' ? 'open' : 'done');
      const delB = el('button', { type: 'button', textContent: '✕', title: t('Remove'), ariaLabel: t('Remove {name}', { name: a.id }) }) as HTMLButtonElement;
      delB.onclick = () => { void askYes(t('Remove {name}?', { name: a.id }), t('Remove'), true).then((ok) => { if (ok) void setStatus(a, 'delete'); }); };
      return el('div', { class: 'annotation-row' + (a.status === 'done' ? ' done' : '') + (bad.length ? ' gone' : '')},
        el('div', {}, el('strong', { textContent: a.id + ' ' }), a.text || t('(no text)')),
        el('small', { textContent: `${shapeText(a)} · ${where}${a.revision !== rev ? ' · ' + t('drawn on an earlier revision') : ''}` }),
        el('div', { class: 'task-mark-controls' }, showB, camB, doneB, delB));
    }) : [el('p', { class: 'muted', textContent: house() ? t('No instructions for this house.') : t('Instructions are saved beside a served house: open one with ?example=.') })]));
  }

  function resolveAll() {
    states = new Map();
    try { for (const a of items) states.set(a.id, resolveTargets(ed.raw, a)); } catch { /* no house */ }
  }

  async function refresh() {
    const current = ++generation, name = house();
    if (name !== key) { key = name; items = []; }
    if (!name) { say(''); renderList(); draw(); return; }
    try {
      const f = await api<{ annotations: Annotation[] }>(name);
      if (current !== generation) return;
      items = f.annotations;
      resolveAll(); renderList(); draw();
    } catch (e) { if (current === generation) say((e as Error).message, true); }
  }
  let pending = 0;
  ed.on((what) => {
    if (what !== 'doc') return;
    if (house() !== key) return void refresh();
    if (drawer.classList.contains('hidden') || pending) return;
    pending = window.setTimeout(() => { pending = 0; resolveAll(); renderList(); }, 300);
  });
  void refresh();
  return { section, refresh, draw, show: (id: string) => { const a = items.find((x) => x.id === id); return a ? show(a) : `no ${id}`; } };
}
