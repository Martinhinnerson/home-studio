// home-studio's editor in the browser: the toolbar, the viewport, the panel and the keys.

import { LIBRARY } from '../geom/materials.ts';
import { Editor } from './editor.ts';
import { removeAt, turnItem } from './edits.ts';
import * as files from './files.ts';
import { Panel, h } from './panel.ts';
import { makeTools, type Tool } from './tools.ts';
import { Viewport, type ViewMode } from './viewport.ts';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

const vpEl = $('#viewport');
const vp = new Viewport(vpEl);
const ed = new Editor(vp);
const tools = makeTools(ed);
let tool: Tool = tools.select;
const panel = new Panel($('#panel'), ed, { remove: removeSelection });
(window as any).studio = { ed, vp, tools };     // for debugging and headless checks

// --- the material list (library ids and the house's own) and item types ----------------------
const matList = h('datalist', { id: 'material-list' });
const typeList = h('datalist', { id: 'type-list' });
document.body.append(matList, typeList);
for (const t of ['box', 'cylinder', 'sofa', 'armchair', 'rug', 'sideboard', 'bookcase', 'piano', 'plant', 'tv', 'speaker', 'table', 'round_table', 'chair', 'desk',
  'wardrobe', 'bed', 'kitchen', 'island', 'fridge', 'toilet', 'washbasin', 'bathtub', 'shower', 'washer', 'radiator'])
  typeList.append(h('option', { value: t }));
function updateMaterialList(): void {
  matList.innerHTML = '';
  for (const id of [...new Set([...Object.keys(ed.raw?.materials ?? {}), ...Object.keys(LIBRARY)])]) matList.append(h('option', { value: id }));
}

// --- tools ----------------------------------------------------------------------------------
function setTool(name: string): void {
  const next = tools[name];
  if (!next) return;
  tool.deactivate();
  tool = next;
  tool.activate();
  for (const b of document.querySelectorAll<HTMLButtonElement>('#tools [data-tool]')) b.classList.toggle('on', b.dataset.tool === name);
  const opts = $('#tool-options');
  opts.innerHTML = '';
  tool.options(opts);
  vp.showGrid = ['walls', 'rooms', 'measure', 'openings'].includes(name);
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
  vp.setMode(mode);
  for (const b of document.querySelectorAll<HTMLButtonElement>('#views [data-view]')) b.classList.toggle('on', b.dataset.view === mode);
  ed.drawSelection();
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#views [data-view]')) b.onclick = () => setView(b.dataset.view as ViewMode);
$('#whole').onclick = () => { vp.wholeWalls = !vp.wholeWalls; $('#whole').classList.toggle('on', vp.wholeWalls); vp.updateVisibility(); ed.drawSelection(); };
$('#frame').onclick = () => vp.frame();

function setFloor(i: number): void {
  if (i < 0 || i >= vp.floors.length) return;
  vp.floor = i;
  vp.updateVisibility();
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
  $('#hint').textContent = tool.hint;
  const eng = $('#engine');
  eng.textContent = ed.engine;
  eng.className = ed.engine.includes('(page)') ? 'warn' : '';
  eng.title = ed.engine.includes('(page)') ? 'no build worker: building on the page, which pauses it while a house builds' : 'the build (ms), the floors that changed, showing them (ms)';
  const file = $('#file');
  file.textContent = ed.source ? `${ed.source.label}${ed.dirty ? ' •' : ''}` : '';
  if (ed.error) { $('#hint').textContent = `House file: ${ed.error}`; $('#hint').className = 'error'; } else $('#hint').className = '';
  ($('#undo') as HTMLButtonElement).disabled = !ed.history.canUndo;
  ($('#redo') as HTMLButtonElement).disabled = !ed.history.canRedo;
  document.title = `${ed.dirty ? '• ' : ''}${ed.raw?.house ?? 'home-studio'} — home-studio`;
  $('#empty').classList.toggle('hidden', !!ed.doc);
}
ed.on((what) => {
  if (what === 'model') renderFloors();
  if (what === 'doc') updateMaterialList();
  status();
});

// --- pointer: tools take taps and the drags they want; the camera gets the rest -----------------
let downAt: { x: number; y: number; id: number; taken: boolean } | null = null;
const MOVE_PX = 5;
vpEl.addEventListener('pointerdown', (ev) => {
  if (ev.target !== vp.renderer.domElement || !ed.doc) return;
  if (ev.button !== 0) return;
  if (downAt) return;   // a second finger: let the camera pinch
  const taken = tool.down(ev);
  downAt = { x: ev.clientX, y: ev.clientY, id: ev.pointerId, taken };
  if (taken) {
    vp.controls.enabled = false;
    vp.renderer.domElement.setPointerCapture(ev.pointerId);
  }
}, true);
vpEl.addEventListener('pointermove', (ev) => {
  if (!ed.doc) return;
  const p = vp.floorPoint(ev);
  $('#coords').textContent = p ? `x ${p[0].toFixed(2)}  y ${p[1].toFixed(2)}` : '';
  if (downAt && ev.pointerId === downAt.id) {
    if (downAt.taken && Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) > MOVE_PX / 2) tool.drag(ev);
  } else if (ev.pointerType === 'mouse') tool.hover(ev);
}, true);
function endPointer(ev: PointerEvent, cancelled = false): void {
  if (!downAt || ev.pointerId !== downAt.id) return;
  const moved = Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) > MOVE_PX;
  const taken = downAt.taken;
  downAt = null;
  vp.controls.enabled = true;
  if (cancelled) { if (taken) tool.up(ev, false); return; }
  if (taken) tool.up(ev, moved);
  else if (!moved) tool.click(ev);
}
vpEl.addEventListener('pointerup', (ev) => endPointer(ev), true);
vpEl.addEventListener('pointercancel', (ev) => endPointer(ev, true), true);
vpEl.addEventListener('dblclick', (ev) => tool.dblclick(ev));
vpEl.addEventListener('contextmenu', (ev) => ev.preventDefault());

// --- keys -------------------------------------------------------------------------------------------
const TOOL_KEYS: Record<string, string> = { v: 'select', m: 'move', w: 'walls', o: 'openings', g: 'rooms', p: 'paint', t: 'measure' };
window.addEventListener('keydown', (e) => {
  const typing = (e.target as HTMLElement)?.closest?.('input, select, textarea');
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 's') { e.preventDefault(); void (e.shiftKey ? saveAs() : save()); return; }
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
    if (s?.kind === 'item' && s.uid) ed.edit((d) => turnItem(d, s.uid!, e.shiftKey ? -90 : 90));
    return;
  }
  if (TOOL_KEYS[k]) return setTool(TOOL_KEYS[k]);
  if (k === '2') return setView('plan');
  if (k === '3') return setView('floor');
  if (k === 'e') return setView('outside');
  if (k === 'h') return $('#whole').click();
  if (k === 'f') return vp.frame();
});

// --- files ------------------------------------------------------------------------------------------
function confirmDiscard(): boolean {
  return !ed.dirty || confirm('Discard the changes to this house?');
}

function loadText(text: string, source: files.Source): void {
  try {
    ed.load(text, source);
    void files.autosave.write({ text, name: source.name, label: source.label, time: Date.now() });
    setFloorDefault();
    panel.render();
  } catch (e) {
    ed.toast(`Could not read ${source.name}: ${(e as Error).message}`);
  }
}

function setFloorDefault(): void {
  // start on the lowest floor at or above ground
  const floors = ed.raw?.floors ?? [];
  const i = floors.findIndex((f: any) => (f?.z ?? 0) >= -0.01);
  vp.floor = Math.max(0, i);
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

async function save(): Promise<void> {
  if (!ed.doc || !ed.source) return saveAs();
  try {
    if (await files.save(ed.source, ed.doc.toString())) {
      ed.dirty = false;
      ed.toast(`Saved ${ed.source.name}`);
      status();
    } else await saveAs();
  } catch (e) { ed.toast((e as Error).message); }
}

async function saveAs(): Promise<void> {
  if (!ed.doc) return;
  try {
    const name = ed.source?.name ?? 'house.yaml';
    const handle = await files.saveAs(name, ed.doc.toString());
    if (handle && ed.source) ed.source = { ...ed.source, handle, name: handle.name, label: handle.name };
    ed.dirty = false;
    status();
  } catch (e) { ed.toast((e as Error).message); }
}
$('#save').onclick = () => void save();
$('#save-as').onclick = () => void saveAs();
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
    if (fl) setTimeout(() => setFloor(Number(fl)), 50);
    const t = params.get('tool');
    if (t) setTool(t);
  }).catch((e) => ed.toast((e as Error).message));
} else {
  void files.autosave.read().then((a) => {
    if (!a) return;
    const el = $('#restore');
    el.innerHTML = '';
    el.append(`Restore your working copy of ${a.label || a.name} (${new Date(a.time).toLocaleString()})? `);
    const yes = h('button', {}, 'Restore'), no = h('button', {}, 'Discard');
    yes.onclick = () => {
      el.classList.add('hidden');
      ed.load(a.text, { name: a.name, label: `${a.label || a.name} (restored)`, handle: null, readFile: async (p) => { throw new Error(`no folder to read ${p} from`); } }, { dirty: true });
      setFloorDefault();
      panel.render();
    };
    no.onclick = () => { el.classList.add('hidden'); void files.autosave.clear(); };
    el.append(yes, no);
    el.classList.remove('hidden');
  });
}
