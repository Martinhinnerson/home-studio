// home-studio's editor in the browser: the toolbar, the viewport, the panel and the keys.

import { planDrawing } from './plan.ts';
import { PLAN_LAYERS, planScene, type PlanLayer } from './plan-pick.ts';
import { alongWall, lengthLabel, scaleBar, wallDims } from './plan-dims.ts';
import { floorWalls } from './edits.ts';
import { polyline } from './overlay.ts';
import { PlaceTool } from './place.ts';
import { CATALOGUE } from './catalogue.ts';
import { spacingLabel } from './grid.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { LIBRARY } from '../geom/materials.ts';
import { Editor } from './editor.ts';
import { applyCommands } from './commands.ts';
import { removeAt } from './edits.ts';
import * as files from './files.ts';
import { Panel, h } from './panel.ts';
import { makeTools, type Tool } from './tools.ts';
import { Viewport, type ViewMode } from './viewport.ts';
import { Gesture } from './gesture.ts';
import * as THREE from 'three';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

const vpEl = $('#viewport');
const vp = new Viewport(vpEl);
const ed = new Editor(vp);
const tools = makeTools(ed);
const place = new PlaceTool(ed, () => setTool('select'));
tools.place = place;
let tool: Tool = tools.select;
const panel = new Panel($('#properties'), ed, {
  remove: removeSelection,
  place: type => {
    if (vp.drafting && vp.hiddenLayers.has('items')) setLayer('items', true);
    place.choose(type);
    setTool('place');
  },
});
(window as any).studio = { ed, vp, tools };     // for debugging and headless checks

// --- the material list (library ids and the house's own) and item types ----------------------
const matList = h('datalist', { id: 'material-list' });
const typeList = h('datalist', { id: 'type-list' });
document.body.append(matList, typeList);
for (const { type } of CATALOGUE) typeList.append(h('option', { value: type }));
function updateMaterialList(): void {
  matList.innerHTML = '';
  for (const id of [...new Set([...Object.keys(ed.raw?.materials ?? {}), ...Object.keys(LIBRARY)])]) matList.append(h('option', { value: id }));
}

let labelsOn = true;
const labelToggle = $('#room-labels');
const gridToggle = $('#grid-visible');
vp.onGrid = step => {
  gridToggle.textContent = step ? 'Grid · ' + spacingLabel(step) : 'Grid off';
  gridToggle.classList.toggle('on', !!step);
  gridToggle.setAttribute('aria-pressed', String(!!step));
};
gridToggle.onclick = () => {
  vp.gridOverride = gridToggle.getAttribute('aria-pressed') !== 'true';
  vp.requestRender();
};
labelToggle.onclick = () => {
  labelsOn = !labelsOn;
  labelToggle.classList.toggle('on', labelsOn);
  labelToggle.setAttribute('aria-pressed', String(labelsOn));
  showRooms();
};
const items = $('#plan-items');
const LAYER_NAMES: Record<PlanLayer, string> = { walls: 'Walls', openings: 'Openings', rooms: 'Rooms', items: 'Furniture', stairs: 'Stairs' };
const layerMenu = $('#plan-layers .layer-menu');
function setLayer(layer: PlanLayer, on: boolean): void {
  vp.setLayerVisible(layer, on);
  if (layer === 'items') {
    items.setAttribute('aria-pressed', String(on));
    items.classList.toggle('on', on);
  }
  // Never keep a target the user can't see.
  const s = ed.selection;
  if (!on && vp.drafting && s && (layer === 'items' ? s.kind === 'item' : layer === 'openings' ? s.kind === 'opening'
    : layer === 'walls' ? s.kind === 'wall' : layer === 'rooms' ? s.kind === 'room' : s.kind === 'stair')) ed.select(null);
  renderLayers();
  showRooms();
}
function renderLayers(): void {
  layerMenu.replaceChildren(h('span', { class: 'head' }, 'Layer'), h('span', { class: 'head' }, 'Shown'), h('span', { class: 'head' }, 'Pick first'));
  const auto = h('input', { type: 'radio', name: 'active-layer', 'aria-label': 'Pick first: by tool' }) as HTMLInputElement;
  auto.checked = vp.activeLayer === null;
  auto.onchange = () => { vp.activeLayer = null; };
  layerMenu.append(h('span', {}, 'By tool'), h('span', {}), auto);
  for (const layer of PLAN_LAYERS) {
    const shown = h('input', { type: 'checkbox', 'data-layer': layer, 'aria-label': 'Show ' + LAYER_NAMES[layer] }) as HTMLInputElement;
    shown.checked = !vp.hiddenLayers.has(layer);
    shown.onchange = () => setLayer(layer, shown.checked);
    const first = h('input', { type: 'radio', name: 'active-layer', 'data-active': layer, 'aria-label': 'Pick ' + LAYER_NAMES[layer] + ' first' }) as HTMLInputElement;
    first.checked = vp.activeLayer === layer;
    first.onchange = () => { vp.activeLayer = layer; };
    layerMenu.append(h('span', {}, LAYER_NAMES[layer]), shown, first);
  }
}
renderLayers();
items.onclick = () => setLayer('items', vp.hiddenLayers.has('items'));
const drawing = $('#drawing');
drawing.onclick = () => {
  cancelPointer();
  vp.drawing = !vp.drawing;
  drawing.setAttribute('aria-pressed', String(vp.drawing));
  drawing.classList.toggle('on', vp.drawing);
  ed.select(null);
  vp.updateVisibility();
  showRooms();
};
function showRooms(): void {
  drawing.hidden = vp.mode !== 'plan';
  items.hidden = !vp.drafting;
  $('#plan-layers').hidden = !vp.drafting;
  $('#site').hidden = vp.mode === 'outside' || vp.drafting;
  const floor = ed.house?.floors[vp.floor];
  vp.setDrawing(floor && vp.drafting ? planDrawing(floor) : '');
  labelToggle.hidden = vp.mode !== 'plan';
  ed.overlay.clearRoomLabels();
  if (!labelsOn || vp.mode !== 'plan' || !ed.doc || (vp.drafting && vp.hiddenLayers.has('rooms'))) return;
  const rooms = ed.house?.floors[vp.floor]?.rooms ?? [];
  for (const room of rooms) {
    try {
      const { label, area } = roomGeometry(room);
      ed.overlay.label('room:' + room.src, (room.name || room.key) + '\n' + area.toFixed(2) + ' m²', [label[0], label[1], vp.floorZ()]);
    } catch { /* Invalid drafts have a repair message in the inspector. */ }
  }
}

// --- dimensions of the selected wall and the scale bar (P07): display only, never an edit ----------
let dimsScale = 0;
function showDims(): void {
  ed.overlay.set('dims', null);
  ed.overlay.clearLabels('dim:');
  dimsScale = 0;
  const s = ed.selection;
  const src = s?.kind === 'wall' ? s.src : s?.kind === 'opening' ? s.wall : undefined;
  if (vp.mode !== 'plan' || !src || !ed.doc || ed.floorOfSrc(src) !== vp.floor) return;
  const walls = floorWalls(ed.raw, vp.floor), w = walls.find(x => x.src === src);
  if (!w) return;
  const d = wallDims(w, walls, planScene(ed.raw, null, vp.floor).openings);
  const mpp = dimsScale = vp.metresPerPixel(), z = vp.floorZ() + 0.03, tick = 5 * mpp;
  const g = new THREE.Group();
  let n = 0;
  const dim = (a: [number, number], b: [number, number], text: string, color: string, cls = 'dim', side = 0) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * tick, ny = dx / L * tick;
    g.add(polyline([[a[0], a[1], z], [b[0], b[1], z]], color));
    for (const p of [a, b]) g.add(polyline([[p[0] - nx, p[1] - ny, z], [p[0] + nx, p[1] + ny, z]], color));
    const mid: [number, number, number] = [(a[0] + b[0]) / 2 + Math.sign(side) * nx * 2, (a[1] + b[1]) / 2 + Math.sign(side) * ny * 2, z];
    ed.overlay.label('dim:' + n++, text, mid, { className: cls, span: [[a[0], a[1], z], [b[0], b[1], z]] });
  };
  const near = w.thickness / 2 + 16 * mpp, far = w.thickness / 2 + 38 * mpp;
  dim(alongWall(w, 0, -near), alongWall(w, d.centre, -near), 'centre ' + lengthLabel(d.centre), '#4f5f59', 'dim', -1);
  dim(alongWall(w, d.start, far), alongWall(w, d.end, far), 'clear ' + lengthLabel(d.clear), '#a0561a', 'dim clear', 1);
  if (d.chain.length > 1) for (const c of d.chain) dim(alongWall(w, c.a, near), alongWall(w, c.b, near), lengthLabel(c.b - c.a), c.opening === undefined ? '#4f5f59' : '#2c6f80', 'dim', 1);
  for (const o of d.offsets) dim(o.a, o.b, lengthLabel(o.length), '#4f5f59');
  ed.overlay.set('dims', g);
}
const scaleEl = h('div', { class: 'scale-bar', 'aria-label': 'Scale' });
scaleEl.append(h('span'), h('div', { class: 'bar' }));
vpEl.append(scaleEl);
const afterRender = vp.onRender;
vp.onRender = () => {
  afterRender?.();
  scaleEl.hidden = vp.mode !== 'plan';
  if (scaleEl.hidden) return;
  const mpp = vp.metresPerPixel(), bar = scaleBar(mpp, 90);
  scaleEl.firstElementChild!.textContent = lengthLabel(bar.metres).replace(/\.00 m$/, ' m');
  (scaleEl.lastElementChild as HTMLElement).style.width = bar.px.toFixed(1) + 'px';
  // Keep the dimension lines a fixed number of pixels from the wall as the plan zooms.
  if (dimsScale && Math.abs(mpp / dimsScale - 1) > 0.04) queueMicrotask(showDims);
};
ed.on(what => { if (what === 'selection' || what === 'model') showDims(); });

// --- tools ----------------------------------------------------------------------------------
function setTool(name: string): void {
  const next = tools[name];
  if (!next) return;
  cancelPointer();
  tool.deactivate();
  tool = next;
  tool.activate();
  for (const b of document.querySelectorAll<HTMLButtonElement>('#tools [data-tool]')) b.classList.toggle('on', b.dataset.tool === name);
  const opts = $('#tool-options');
  opts.innerHTML = '';
  const paint = $('#paint-options');
  paint.replaceChildren();
  tool.options(name === 'paint' ? paint : opts);
  if (name === 'paint') $('#panel').scrollTop = 0;
  vp.showGrid = ['walls', 'rooms', 'measure', 'openings'].includes(name);
  vp.autoLayer = ({ walls: 'walls', openings: 'openings', rooms: 'rooms', move: 'items' } as Record<string, PlanLayer>)[name] ?? null;
  vp.updateVisibility();
  status();
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#tools [data-tool]')) b.onclick = () => setTool(b.dataset.tool!);
$('#delete').onclick = removeSelection;

function removeSelection(): void {
  const s = ed.selection;
  if (!s || !ed.doc) return;
  if (ed.edit((d) => removeAt(d, s.path))) ed.select(null);
}

// --- views and floors ---------------------------------------------------------------------------
function setView(mode: ViewMode): void {
  if (!['floor', 'outside', 'plan'].includes(mode)) return;
  cancelPointer();
  if (vp.mode !== mode) {
    tool.deactivate();
    tool.activate();
    if (mode === 'outside' || vp.mode === 'outside') ed.select(null);
  }
  vp.setMode(mode);
  status();
  showRooms();
  $('#whole').hidden = mode !== 'floor';

  for (const b of document.querySelectorAll<HTMLButtonElement>('#views [data-view]')) b.classList.toggle('on', b.dataset.view === mode);
  ed.drawSelection();
  showDims();
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#views [data-view]')) b.onclick = () => setView(b.dataset.view as ViewMode);
$('#whole').onclick = () => { vp.wholeWalls = !vp.wholeWalls; $('#whole').classList.toggle('on', vp.wholeWalls); vp.updateVisibility(); ed.drawSelection(); };
$('#site').onclick = () => {
  cancelPointer();
  vp.showContext = !vp.showContext;
  if (!vp.showContext) ed.select(null);
  $('#site').classList.toggle('on', vp.showContext);
  $('#site').setAttribute('aria-pressed', String(vp.showContext));
  vp.updateVisibility();
};
$('#frame').onclick = () => vp.frame();

/** Frame the selection: its built objects, else its plan footprint (walls share their objects). */
function fitSelection(): boolean {
  const s = ed.selection;
  if (!s || !ed.house) return false;
  const box = new THREE.Box3();
  const fi = s.uid ? vp.floor : ed.floorOfSrc(s.wall ?? s.src ?? '');
  const f = ed.house.floors[fi];
  const z0 = f?.z ?? vp.floorZ(), z1 = z0 + (vp.mode === 'floor' && !vp.wholeWalls ? f?.cut ?? 1.2 : f?.height ?? 2.5);
  const add = (pts: [number, number][]) => { for (const [x, y] of pts) box.expandByPoint(new THREE.Vector3(x, y, z0)).expandByPoint(new THREE.Vector3(x, y, z1)); };
  if (s.kind === 'wall' || s.kind === 'opening') {
    const w = floorWalls(ed.raw, fi).find(x => x.src === (s.wall ?? s.src));
    if (!w) return false;
    const op = s.kind === 'opening' ? planScene(ed.raw, null, fi).openings.find(o => o.wall === s.wall && o.index === s.index) : null;
    add(op ? [alongWall(w, op.a, -w.thickness / 2), alongWall(w, op.b, w.thickness / 2)]
      : [alongWall(w, -w.thickness / 2, -w.thickness / 2), alongWall(w, Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) + w.thickness / 2, w.thickness / 2)]);
  } else {
    vp.root.updateMatrixWorld(true);
    const inv = vp.root.matrixWorld.clone().invert();
    for (const o of vp.objectsWhere(x => s.uid ? x.uid === s.uid || String(x.uid ?? '').startsWith(s.uid + '/') : !!s.src && x.src === s.src)) {
      box.union(new THREE.Box3().setFromObject(o).applyMatrix4(inv));
    }
    if (box.isEmpty() && s.kind === 'room') {
      const room = f?.rooms.find(r => r.src === s.src);
      if (room) add(room.points ?? room.rects.flatMap(r => [[r[0], r[1]], [r[2], r[3]]] as [number, number][]));
    }
  }
  if (box.isEmpty()) return false;
  vp.frame(box.expandByVector(new THREE.Vector3(0.3, 0.3, 0)));
  return true;
}

function setFloor(i: number): void {
  if (i < 0 || i >= vp.floors.length) return;
  cancelPointer();
  vp.changeFloor(i);
  showRooms();
  ed.select(null);
  tool.deactivate();
  tool.activate();
  renderFloors();
  ed.drawSelection();
  panel.render();
}

function renderFloors(): void {
  const el = $('#floors');
  el.innerHTML = '';
  vp.floors.forEach((f, i) => {
    const b = h('button', { title: `${f.id} · z ${f.z} (PageUp/PageDown)` }, f.name) as HTMLButtonElement;
    b.classList.toggle('on', i === vp.floor);
    b.onclick = () => setFloor(i);
    el.append(b);
  });
}

// --- status ---------------------------------------------------------------------------------------
function status(): void {
  $('#hint').textContent = vp.mode === 'plan' && tool.name === 'select'
    ? 'Click to select. Drag, Space-drag or middle-drag to pan. Zoom at the pointer with the wheel. F fits the floor, Shift+F the selection.'
    : tool.hint + ' Space-drag pans.';
  const eng = $('#engine');
  eng.textContent = ed.engine;
  eng.className = ed.engine.includes('(page)') ? 'warn' : '';
  eng.title = ed.engine.includes('(page)') ? 'no build worker: building on the page, which pauses it while a house builds' : 'the build (ms), the floors that changed, showing them (ms)';
  const file = $('#file');
  file.textContent = ed.source ? `${ed.source.label}${ed.dirty ? ' •' : ''}` : '';
  if (ed.error) { $('#hint').textContent = `House file: ${ed.error}`; $('#hint').className = 'error'; } else $('#hint').className = '';
  ($('#delete') as HTMLButtonElement).disabled = !ed.selection;
  ($('#undo') as HTMLButtonElement).disabled = !ed.history.canUndo;
  ($('#redo') as HTMLButtonElement).disabled = !ed.history.canRedo;
  document.title = `${ed.dirty ? '• ' : ''}${ed.raw?.house ?? 'home-studio'} — home-studio`;
  $('#empty').classList.toggle('hidden', !!ed.doc);
}
ed.on((what) => {
  if (what === 'model') { renderFloors(); showRooms(); }
  if (what === 'doc') { updateMaterialList(); if (!ed.house) showRooms(); }
  status();
});

// --- pointer: tools take taps and the drags they want; the camera gets the rest -----------------
// One gesture at a time, owned by the tool that was active at the press. Escape, blur, lost capture,
// pointercancel, a second touch, a tool, view or floor change all cancel it: no click, no edit.
const canvas = vp.renderer.domElement;
let downAt: Gesture<Tool> | null = null;
let taps = 0;            // consecutive taps routed to the tool: a double click needs two
let spaceHeld = false;   // Space-drag pans in every view and tool
let spaceLeft: { controls: typeof vp.controls; left: number } | null = null;
let replaying = false;

function cancelPointer(): void {
  const d = downAt;
  taps = 0;
  if (!d) return;
  downAt = null;
  vp.controls.enabled = true;
  if (d.taken) {
    d.owner.cancel();
    if (canvas.hasPointerCapture(d.id)) canvas.releasePointerCapture(d.id);
  }
}

function holdSpace(on: boolean): void {
  if (on === spaceHeld) return;
  spaceHeld = on;
  vpEl.style.cursor = on ? 'grab' : '';
  if (on) {
    spaceLeft = { controls: vp.controls, left: vp.controls.mouseButtons.LEFT ?? THREE.MOUSE.ROTATE };
    vp.controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
  } else if (spaceLeft) {
    // Controls rebuilt by a view change since have their own defaults.
    if (spaceLeft.controls === vp.controls) vp.controls.mouseButtons.LEFT = spaceLeft.left as THREE.MOUSE;
    spaceLeft = null;
  }
}

vpEl.addEventListener('pointerdown', (ev) => {
  if (replaying || ev.target !== canvas || !ed.doc || ed.error) return;
  const d = downAt;
  if (d && ev.pointerType === 'touch' && ev.pointerId !== d.id) {
    // A second finger: drop the draft, then let the camera pinch with both fingers.
    cancelPointer();
    if (d.taken && d.touch) {
      replaying = true;
      try {
        canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: d.id, pointerType: 'touch', isPrimary: true, clientX: d.x, clientY: d.y, button: 0, buttons: 1, bubbles: true }));
      } finally { replaying = false; }
    }
    return;
  }
  // A press with a gesture still open means its release was lost (outside the window, a dialog).
  if (d && ev.pointerType !== 'touch') cancelPointer();
  if (downAt || ev.button !== 0 || !ev.isPrimary || spaceHeld) return;
  const taken = tool.down(ev);
  downAt = new Gesture(tool, ev.pointerId, ev.clientX, ev.clientY, taken, ev.pointerType === 'touch');
  if (taken) {
    vp.controls.enabled = false;
    canvas.setPointerCapture(ev.pointerId);
  }
}, true);
vpEl.addEventListener('pointermove', (ev) => {
  if (!ed.doc || ed.error || ev.target !== canvas) return;
  const p = vp.floorPoint(ev);
  $('#coords').textContent = p ? `x ${p[0].toFixed(3)}  y ${p[1].toFixed(3)} m` : '';
  const d = downAt;
  if (d && ev.pointerId === d.id) {
    if (ev.pointerType === 'mouse' && !(ev.buttons & 1)) return cancelPointer();     // released unseen
    if (d.move(ev.clientX, ev.clientY) && d.taken) d.owner.drag(ev);
  } else if (!d && ev.pointerType === 'mouse' && !ev.buttons && !spaceHeld) tool.hover(ev);
}, true);
vpEl.addEventListener('pointerup', (ev) => {
  const d = downAt;
  if (!d || ev.pointerId !== d.id) return;
  downAt = null;
  vp.controls.enabled = true;
  const release = d.release(ev.clientX, ev.clientY);
  taps = release === 'tap' && d.owner === tool ? taps + 1 : 0;
  if (release === 'abort') return d.owner.cancel();     // back where it started: nothing changes
  if (!d.taken) { if (release === 'tap') d.owner.click(ev); return; }
  if (release === 'drop') d.owner.drag(ev);
  d.owner.up(ev, release === 'drop');
}, true);
for (const event of ['pointercancel', 'lostpointercapture'] as const) {
  canvas.addEventListener(event, ev => { if (downAt?.id === ev.pointerId) cancelPointer(); });
}
window.addEventListener('blur', () => { cancelPointer(); holdSpace(false); });
canvas.addEventListener('dblclick', ev => {
  // Only a double tap the tool saw as two taps ends a chain; never after a drag or a cancel.
  const two = taps >= 2;
  taps = 0;
  if (two && !ed.error) tool.dblclick(ev);
});
vpEl.addEventListener('contextmenu', (ev) => ev.preventDefault());

// --- keys -------------------------------------------------------------------------------------------
const TOOL_KEYS: Record<string, string> = { v: 'select', m: 'move', w: 'walls', o: 'openings', g: 'rooms', p: 'paint', t: 'measure' };
window.addEventListener('keyup', (e) => {
  if (e.code !== 'Space') return;
  if (spaceHeld) e.preventDefault();
  holdSpace(false);
});
window.addEventListener('keydown', (e) => {
  const typing = (e.target as HTMLElement)?.closest?.('input, select, textarea');
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (downAt && !typing) {
    if (e.key === 'Escape') { e.preventDefault(); cancelPointer(); return; }
    if (mod || e.key === 'Delete' || e.key === 'Backspace' || k === 'r') cancelPointer();
  }
  if (e.code === 'Space' && !typing && !mod) {
    // Hold Space and drag to pan, in every view and tool; it never draws (or presses a focused button).
    e.preventDefault();
    if (!e.repeat) holdSpace(true);
    return;
  }
  if (mod && k === 's') { e.preventDefault(); void save(e.shiftKey); return; }
  if (mod && k === 'o') { e.preventDefault(); void openFile(); return; }
  if (typing) return;
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? ed.redo() : ed.undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); ed.redo(); return; }
  if (mod) return;
  if (tool.key(e)) { e.preventDefault(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelection(); return; }
  if (e.key === 'Escape') { ed.select(null); return; }
  if (e.key === 'PageUp') { setFloor(vp.floor + 1); return; }
  if (e.key === 'PageDown') { setFloor(vp.floor - 1); return; }
  if (k === 'r') {
    const s = ed.selection;
    if (s?.kind === 'item' && s.uid) ed.edit((d) => applyCommands(d, [{op: 'turn', id: s.uid!, deg: e.shiftKey ? -90 : 90}]));
    return;
  }
  if (TOOL_KEYS[k]) return setTool(TOOL_KEYS[k]);
  if (k === '2') return setView('plan');
  if (k === '3') return setView('floor');
  if (k === 'e') return setView('outside');
  if (k === 'h' && vp.mode === 'floor') return $('#whole').click();
  if (k === 'f') return e.shiftKey ? void fitSelection() : vp.frame();
  if (e.key === 'Home') return vp.frame(vp.modelBox());
});

// --- files ------------------------------------------------------------------------------------------
function confirmDiscard(): boolean {
  return !ed.dirty || confirm('Discard the changes to this house?');
}

function loadText(text: string, source: files.Source): boolean {
  try {
    cancelPointer();
    tool.deactivate();
    tool.activate();
    ed.load(text, source);
    // Merely opening an example must not overwrite an existing recovery draft.
    $('#restore').classList.add('hidden');
    setFloorDefault();
    panel.render();
    return true;
  } catch (e) {
    ed.toast(`Could not read ${source.name}: ${(e as Error).message}`);
    return false;
  }
}

function setFloorDefault(): void {
  // start on the lowest floor at or above ground
  const floors = ed.raw?.floors ?? [];
  const levels = floors.map((f: any, i: number) => ({ z: Number(f.z ?? 0), i }));
  levels.sort((a: any, b: any) => a.z - b.z);
  vp.floor = (levels.find((f: any) => f.z >= -0.01) ?? levels.at(-1))?.i ?? 0;
}

async function openFile(): Promise<void> {
  if (!confirmDiscard()) return;
  try {
    const r = await files.openFile();
    if (r) loadText(r.text, r.source);
  } catch (e) { ed.toast((e as Error).message); }
}

$('#open').onclick = () => void openFile();
$('#open-folder').onclick = async () => {
  if (!confirmDiscard()) return;
  try {
    const r = await files.openFolder();
    if (r) loadText(r.text, r.source);
  } catch (e) { ed.toast((e as Error).message); }
};
if (!files.canPickDir) $('#open-folder').classList.add('hidden');

async function save(as = false, overwriteVersion?: string): Promise<void> {
  const source = ed.source;
  const doc = ed.doc;
  try {
    const outcome = await ed.save(as, overwriteVersion === undefined ? undefined :
      (s, text) => files.save(s, text, false, { download: files.download, overwriteVersion }));
    if (outcome === 'written') ed.toast(ed.dirty ? 'Saved snapshot. Newer edits are unsaved.' : `Saved ${ed.source!.name}`);
    if (outcome === 'downloaded') ed.toast('Download requested. Check your downloads before closing.');
    if (outcome === 'busy') ed.toast('Save already in progress. Try again when it finishes.');
  } catch (e) {
    if (source !== ed.source || doc !== ed.doc) return;
    if (!(e instanceof files.DiskConflict) || !source?.handle) return ed.toast((e as Error).message);
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', 'File changed on disk');
    dialog.append(h('h3', {}, source.name), h('p', {}, e.message),
      h('p', {}, 'Reload discards local edits. Overwrite replaces the changed file.'));
    const action = (label: string, run: () => void) => {
      const button = h('button', {}, label);
      button.onclick = () => {
        dialog.close();
        if (source === ed.source && doc === ed.doc) run();
      };
      dialog.append(button);
    };
    action('Cancel', () => {});
    action('Save a copy', () => void save(true));
    action('Reload from disk', () => {
      const before = doc?.toString();
      void files.readHouse(source.handle!, text => {
        if (source !== ed.source || doc !== ed.doc) return false;
        if (before !== doc?.toString()) {
          ed.toast('Reload cancelled because local edits changed.');
          return false;
        }
        return loadText(text, source);
      }).catch(err => ed.toast(err.message));
    });
    action('Overwrite', () => void save(false, e.diskText));
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }
}
$('#save').onclick = () => void save();
$('#save-as').onclick = () => void save(true);
$('#undo').onclick = () => ed.undo();
$('#redo').onclick = () => ed.redo();
($('#grid-step') as HTMLSelectElement).onchange = (e) => { ed.gridStep = parseFloat((e.target as HTMLSelectElement).value); };

const examples = $('#examples') as HTMLSelectElement;
void files.listExamples().then((list) => {
  if (!list.length) examples.classList.add('hidden');
  for (const n of list) examples.append(h('option', { value: n }, n));
});
examples.onchange = async () => {
  const n = examples.value;
  examples.value = '';
  if (!n || !confirmDiscard()) return;
  try {
    const r = await files.openExample(n);
    loadText(r.text, r.source);
  } catch (e) { ed.toast((e as Error).message); }
};

const NEW_HOUSE = `# A new house. Metres; x east, y north, origin at the south-west corner.
house: New house
defaults: {outer_wall: 0.3, wall: 0.12}
site: {ground: grass}
floors:
  - id: ground
    name: Ground floor
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms: []
    furniture: []
`;
$('#new-house').onclick = () => loadText(NEW_HOUSE, { name: 'house.yaml', label: 'new house', handle: null, readFile: async (p) => { throw new Error(`no file ${p}`); } });

window.addEventListener('pagehide', () => void ed.drafts.flush());
document.addEventListener('visibilitychange', () => { if (document.hidden) void ed.drafts.flush(); });
window.addEventListener('beforeunload', (e) => { if (ed.dirty) e.preventDefault(); });

// --- start: ?example=<name>, else offer the autosaved working copy -------------------------------
setTool('select');
setView('floor');
status();
const params = new URLSearchParams(location.search);
const startExample = params.get('example');
if (params.get('view')) setView(params.get('view') as ViewMode);
if (startExample) {
  files.openExample(startExample).then((r) => {
    loadText(r.text, r.source);
    const fl = params.get('floor');
    if (fl) {
      const index = ed.raw.floors.findIndex((f: any) => f.id === fl);
      const n = index >= 0 ? index : Number(fl);
      if (Number.isInteger(n) && n >= 0 && n < ed.raw.floors.length) vp.floor = n;
      panel.render();
    }
    const t = params.get('tool');
    if (t) setTool(t);
  }).catch((e) => ed.toast((e as Error).message));
} else {
  void showDrafts();
}

async function showDrafts(): Promise<void> {
  try {
    const drafts = await files.autosave.list();
    if (ed.doc || !drafts.length) return;
    const el = $('#restore');
    el.replaceChildren();
    el.style.cssText = 'width:max-content;max-width:95%;flex-wrap:wrap';
    const list = document.createElement('select');
    list.setAttribute('aria-label', 'Unsaved drafts');
    list.style.maxWidth = '100%';
    drafts.forEach((a,i) => list.add(new Option(`${i + 1}. ${a.label || a.name} · ${new Date(a.time).toLocaleString()}`, a.id)));
    const restore = async (relink: boolean) => {
      const a = drafts[list.selectedIndex];
      try {
        const readFile = relink ? await files.relinkFolder() : async (p: string) => { throw new Error(`Missing model ${p}. Restore with folder to link assets.`); };
        if (!readFile || ed.doc) return;
        ed.load(a.text, { name: a.name, label: a.label || a.name, handle: null, readFile }, { dirty: true, draftId: a.id });
        el.classList.add('hidden');
        setFloorDefault();
        panel.render();
      } catch (e) { ed.toast(String(e)); }
    };
    const yes = h('button', {}, 'Restore'), no = h('button', {}, 'Discard');
    yes.onclick = () => void restore(false);
    el.append('Unsaved drafts', list, yes);
    if (files.canPickDir) {
      const folder = h('button', {}, 'Restore with folder');
      folder.onclick = () => void restore(true);
      el.append(folder);
    }
    no.onclick = async () => {
      const a = drafts[list.selectedIndex];
      if (!confirm(`Discard the unsaved draft of ${a.label || a.name}?`)) return;
      try {
        await files.autosave.clear(a.id);
        el.classList.add('hidden');
        await showDrafts();
      } catch (e) { ed.toast(String(e)); }
    };
    el.append(no);
    el.classList.remove('hidden');
  } catch (e) { ed.toast(`Local recovery unavailable: ${String(e)}`); }
}
