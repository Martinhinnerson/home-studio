import { dragEscape } from './drag-escape.ts';
import { Plane, Raycaster, Vector2, Vector3 } from 'three';
import { askText } from './ask-dialog.ts';
import { cleanAnchor, cleanSketch, MAX_POINTS, type Anchor, type P3, type Sketch, type Stroke, type Surface } from '../tasks/sketch.ts';
import type { Editor } from './editor.ts';
import { floorOf } from './three-scene.ts';
import { t } from './i18n.ts';

type Marks = { anchor?: Anchor; sketch?: Sketch };
type Saved = Marks & { id: number; title: string };
type Mode = Stroke['kind'] | 'pin';
const vector = (p: P3) => new Vector3(...p);
const xyz = (v: Vector3): P3 => [v.x,v.y,v.z];

// Keep the rectangle's horizontal edge level, even on an inclined roof.
export function rectangle(a: P3, b: P3, normal: P3): P3[] {
  const n = vector(normal).normalize();
  const axis = Math.abs(n.z) > .999999 ? new Vector3(1,0,0) : new Vector3(-n.y,n.x,0).normalize();
  axis.projectOnPlane(n).normalize();
  const delta = vector(b).sub(vector(a)).projectOnPlane(n);
  const u = axis.multiplyScalar(delta.dot(axis));
  return [a, xyz(vector(a).add(u)), xyz(vector(a).add(delta)), xyz(vector(a).add(delta).sub(u))];
}

/** What the pointer is on: its floor, the point and the surface (with the object's src or uid). Also used by the
 *  annotations (#314). */
export function startAt(ed: Editor, ev: PointerEvent) {
  const vp = ed.vp;
  const hit = vp.mode === 'plan' ? null : vp.pick(ev, undefined, true);
  const p = vp.floorPoint(ev);
  if (!hit && !p) return;
  const point: P3 = hit?.point ?? [p![0],p![1],vp.floorZ()];
  const floor = hit && floorOf(hit.obj) || ed.floorId;
  const x = hit?.extras;
  const selection = hit ? ed.selectionFrom(hit.extras, point) : vp.mode === 'plan' ? ed.pickSelection(ev) : null;
  const surface: Surface = { normal: hit?.normal ?? [0,0,1], role: x?.role ?? selection?.kind ?? 'floor' };
  const src = selection?.src ?? x?.src, uid = selection?.uid ?? x?.uid;
  if (src) surface.src = src;
  if (uid) surface.uid = uid;
  const wall = (x?.wallPart || selection?.kind === 'wall') && ed.wallAtPoint(floor,point)?.wall;
  if (wall) {
    surface.role = 'wall';
    surface.src = wall.src;
    surface.wall = { from: wall.from, to: wall.to, base: vp.floors.find(f => f.id === floor)?.z ?? vp.floorZ() };
    const [nx,ny,nz] = surface.normal;
    surface.face = Math.abs(nz) > .9 ? 'top' :
      (wall.to[0]-wall.from[0])*ny - (wall.to[1]-wall.from[1])*nx > 0 ? 'left' : 'right';
  }
  return { floor, point, surface };
}

/** Where the pointer meets the plane of the stroke's first point and surface. */
export function planePoint(ed: Editor, ev: PointerEvent, stroke: Pick<Stroke, 'surface' | 'points'>) {
  const vp = ed.vp, r = vp.renderer.domElement.getBoundingClientRect();
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2(2*(ev.clientX-r.left)/r.width-1, 1-2*(ev.clientY-r.top)/r.height),vp.camera);
  ray.ray.applyMatrix4(vp.root.matrixWorld.clone().invert());
  const plane = new Plane().setFromNormalAndCoplanarPoint(vector(stroke.surface.normal).normalize(),vector(stroke.points[0]));
  const hit = ray.ray.intersectPlane(plane,new Vector3());
  return hit ? xyz(hit) : null;
}

export function mountMarks(ed: Editor, drawer: HTMLElement, open: (id:number) => void,
    house: () => string, fetchMarks: (name:string) => Promise<Saved[]>, changed: () => void) {
  const vp = ed.vp;
  const layer = document.createElement('div');
  layer.className = 'task-marks';
  vp.el.append(layer);
  const controls = document.createElement('div');
  controls.className = 'task-mark-controls';
  controls.innerHTML = `<button type="button" data-kind="pin">${t('Pin|mark')}</button><button type="button" data-kind="rect">${t('Rectangle')}</button><button type="button" data-kind="line">${t('Freehand')}</button><button type="button" data-kind="text">${t('Text')}</button><input type="color" aria-label="${t('Sketch colour')}" value="#ca391e"><button type="button" class="undo-mark">${t('Undo mark')}</button><span></span>`;
  const color = controls.querySelector('input')!;
  const undo = controls.querySelector<HTMLButtonElement>('.undo-mark')!;
  const hint = controls.querySelector('span')!;
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'task-mark-cancel';
  cancel.hidden = true;
  vp.el.append(cancel);
  let mode: Mode | null = null, pointer = -1, draft: Stroke | null = null;
  let records: Saved[] = [], activeHouse = '', generation = 0;
  let pending: Marks = {}, draftHouse = '';
  const history: Marks[] = [];
  function draw() {
    layer.replaceChildren();
    if (!ed.doc || (!mode && drawer.classList.contains('hidden'))) return;
    const floor = vp.floors[vp.floor]?.id;
    const show = (f: string) => vp.site || f === floor;
    function paint(stroke: Stroke) {
      if (!show(stroke.floor)) return;
      const pts = stroke.points.map(p => vp.toScreen(p));
      if (stroke.kind === 'text') {
        const label = document.createElement('span');
        label.textContent = stroke.text ?? '';
        Object.assign(label.style,{ left: pts[0][0]+'px', top: pts[0][1]+'px', color: stroke.color });
        layer.append(label);
      } else {
        const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
        const line = document.createElementNS(svg.namespaceURI,stroke.kind === 'rect' ? 'polygon' : 'polyline');
        line.setAttribute('points',pts.map(p=>p.join(',')).join(' '));
        line.setAttribute('stroke',stroke.color);
        line.setAttribute('fill',stroke.kind === 'rect' ? stroke.color : 'none');
        line.setAttribute('fill-opacity','.12');
        line.setAttribute('stroke-width','3');
        svg.append(line);
        layer.append(svg);
      }
    }
    function render(m: Marks, task?: Saved) {
      m.sketch?.strokes.forEach(paint);
      const a = m.anchor;
      if (!a || !show(a.floor)) return;
      const [x,y] = vp.toScreen(a.point);
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.style.left = x+'px'; pin.style.top = y+'px';
      pin.textContent = task ? '#' + task.id : '●';
      pin.title = task?.title ?? t('Draft pin');
      if (task) pin.onclick = () => open(task.id);
      else pin.disabled = true;
      layer.append(pin);
    }
    for (const task of records) render(task,task);
    if (draftHouse === activeHouse) render(pending);
    if (draft) paint(draft);
  }
  const prev = vp.onRender;
  vp.onRender = () => { prev?.(); draw(); };
  async function refresh() {
    const current = ++generation, key = house();
    if (key !== activeHouse) { activeHouse = key; records = []; draw(); }
    if (!key) return;
    try {
      const result = await fetchMarks(key);
      if (current === generation) { records = result; draw(); }
    } catch (e) { if (current === generation) ed.toast(String(e)); }
  }
  ed.on(what => { if (what === 'doc' && house() !== activeHouse) void refresh(); });
  void refresh();
  function update() {
    undo.disabled = !pending.anchor && !pending.sketch?.strokes.length;
    hint.textContent = undo.disabled ? '' : (pending.anchor ? t('Pinned|mark') + ' · ' : '') + t('{n} strokes', { n: pending.sketch?.strokes.length ?? 0 });
    draw();
  }
  function stop() {
    draft = null; pointer = -1; mode = null;
    layer.classList.remove('drawing');
    drawer.classList.remove('hidden');
    cancel.hidden = true;
    update();
  }
  cancel.onclick = stop;
  for (const b of controls.querySelectorAll<HTMLButtonElement>('[data-kind]')) b.onclick = () => {
    if (!ed.ready) return ed.toast(t('Open a house and wait for it to load.'));
    if (draftHouse && draftHouse !== house()) return ed.toast(t('Return to the original house or undo the draft marks.'));
    mode = b.dataset.kind as Mode;
    drawer.classList.add('hidden');
    layer.classList.add('drawing');
    cancel.hidden = false;
    cancel.textContent = mode === 'rect' || mode === 'line' ? t('Drag on a surface · Cancel (Esc)') : t('Click a surface · Cancel (Esc)');
  };
  document.addEventListener('keydown', ev => {
    if (!mode) return;
    ev.stopPropagation();
    if (ev.key === 'Escape') { ev.preventDefault(); stop(); }
  },true);
  function accept(m: Marks) {
    history.push(pending);
    pending = m; draftHouse = house();
    stop(); changed();
  }
  undo.onclick = () => {
    pending = history.pop() ?? {};
    if (!pending.sketch && !pending.anchor) draftHouse = '';
    update(); changed();
  };
  // #89: Ctrl/⌘+Z takes back the last mark while the task is being written (not in a text field, which
  // keeps its own undo); with no mark to take back it is the editor's undo as always.
  document.addEventListener('keydown', ev => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.shiftKey || ev.altKey || ev.key.toLowerCase() !== 'z') return;
    if (undo.disabled || (mode === null && drawer.classList.contains('hidden'))) return;
    if ((ev.target as HTMLElement | null)?.closest?.('input:not([type=color]), textarea, select, [contenteditable]')) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (mode) stop();
    undo.click();
  },true);
  layer.onpointerdown = ev => {
    if (!mode || ev.button !== 0 || pointer !== -1) return;
    const hit = startAt(ed,ev);
    if (!hit) return;
    pointer = ev.pointerId;
    layer.setPointerCapture(pointer);
    const off = dragEscape(() => {                      // the stroke goes, the tool stays ready (#866)
      off();
      if (!draft || pointer === -1) return false;
      const id = pointer;
      draft = null; pointer = -1;
      layer.releasePointerCapture(id);
      draw();
      return true;
    });
    layer.addEventListener('lostpointercapture', off, { once: true });
    draft = { id: 's'+((pending.sketch?.strokes.length ?? 0)+1), kind: mode === 'pin' ? 'text' : mode,
      floor: hit.floor, points: [hit.point], surface: hit.surface, color: color.value };
  };
  function extend(ev: PointerEvent) {
    if (!draft || ev.pointerId !== pointer || (mode !== 'rect' && mode !== 'line')) return;
    const point = planePoint(ed,ev,draft);
    if (!point) return;
    if (mode === 'rect') draft.points = rectangle(draft.points[0],point,draft.surface.normal);
    else if (draft.points.length < MAX_POINTS && vector(point).distanceTo(vector(draft.points.at(-1)!)) > .002) draft.points.push(point);
    draw();
  }
  layer.onpointermove = extend;
  layer.onpointercancel = stop;
  layer.onlostpointercapture = ev => { if (ev.pointerId === pointer) stop(); };
  layer.onpointerup = async ev => {
    if (!draft || ev.pointerId !== pointer) return;
    extend(ev);
    const stroke = draft;
    try {
      const { floor, points, surface } = stroke;
      const anchor = cleanAnchor({ floor, point: points[0], target: surface.uid ?? surface.src });
      if (mode === 'pin') return accept({ ...pending, anchor });
      if (mode === 'text') {
        const text = await askText(t('Label'), t('Label (up to 80 characters)'));
        if (!text) return stop();
        stroke.text = text;
      }
      if (mode === 'rect' && (points.length !== 4 || [1,3].some(i=>vector(points[i]).distanceTo(vector(points[0])) < .002)))
        throw new Error(t('Drag to draw a larger rectangle.'));
      const sketch = cleanSketch({ strokes: [...(pending.sketch?.strokes ?? []),stroke] });
      accept({ anchor: pending.anchor ?? anchor, sketch });
    } catch (e) { stop(); ed.toast((e as Error).message); }
  };
  update();
  return {
    controls, refresh, draw,
    snapshot: () => ({ pending, draftHouse }),
    payload() {
      if (draftHouse && draftHouse !== house()) throw new Error(t('Draft marks belong to another house.'));
      return pending;
    },
    restore(value?: { pending: Marks; draftHouse: string }) {
      history.length = 0;
      pending = value ? { anchor: cleanAnchor(value.pending.anchor), sketch: value.pending.sketch && cleanSketch(value.pending.sketch) } : {};
      draftHouse = value?.draftHouse ?? '';
      update();
    },
  };
}
