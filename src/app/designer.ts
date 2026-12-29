// The dashboard designer (dashboard plan L9): edit saved views and see each one in the real card at phone,
// tablet and desktop sizes. The views are the card's (ha-home-studio home-studio-presets-core.js, loaded from the card
// so there is one model); the previews are the card's preview page on made-up states (preview.html?preset=on) in
// iframes, told about every change by postMessage. Changes stay a draft until Save (this browser's storage);
// Export writes the JSON that goes into the card's configuration (`views:`). Never touches the house file.
// /designer?house=<name> picks the house: a served one, or what the editor gave for the house on its screen (#946), with
// &name=<what to call it>. Without it, the first example.

export {};
type View = Record<string, any> & { id: string; name: string };
type Problem = { path: string; message: string };
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const STORE = 'home-studio:designer:views';
const SIZES = [
  { key: 'phone', label: 'Phone', w: 390, h: 844, scale: 0.55 },
  { key: 'tablet', label: 'Tablet', w: 820, h: 1180, scale: 0.4 },
  { key: 'desktop', label: 'Desktop', w: 1280, h: 800, scale: 0.5 },
] as const;

const q = new URLSearchParams(location.search);
const house = q.get('house') || ((await (await fetch('/api/examples')).json()) as string[])[0] || '';
const base = `/card/${encodeURIComponent(house)}/`;
const got = await fetch(base + 'twin.json').catch(() => null);
if (got?.status === 404 && house.startsWith('open-')) {
  $('previews').innerHTML = '<p id="missing">This house is no longer held for the designer. Open the designer again from the editor.</p>';
  throw new Error('designer: the house is gone');
}
const coreUrl = base + 'home-studio-presets-core.js';
let core: any = null;
try { core = await import(/* @vite-ignore */ coreUrl); } catch { /* shown below */ }
if (!core) {
  $('previews').innerHTML = '<p id="missing">The Home Studio card was not found (an ha-home-studio checkout beside home-studio, or HOME_STUDIO_FRONTEND).</p>';
  throw new Error('designer: no card at ' + coreUrl);
}

// made-up states: the public Rounds fixture, its times moved to now
const sample = await (await fetch('/designer/sample.json')).json();
const shift = Date.now() - Date.parse(sample.now);
const moved = (t?: string) => (t ? new Date(Date.parse(t) + shift).toISOString() : t);
const states: Record<string, any> = {};
for (const [e, s] of Object.entries<any>(sample.states)) states[e] = { ...s, last_changed: moved(s.last_changed), last_updated: moved(s.last_updated ?? s.last_changed), last_reported: moved(s.last_reported) };
const twin: any = got?.ok ? await got.json().catch(() => ({})) : {};
$('house').textContent = q.get('name') || house;

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
// what this house has, for missing floors and rooms (entities are made up here, so not checked)
const houseCtx = () => ({ floors: Object.keys(twin.floors || {}), rooms: (twin.rooms || []).map((r: any) => r.key), views: draft.map((v) => v.id) });
const problemsOf = (v: View): Problem[] => [...core.validateView(v), ...core.missingTargets(core.normalizeView(v).view, houseCtx())];
function loadSaved(): View[] {
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) { const { views } = core.importViews(raw); if (views.length) return views; }
  } catch { /* private mode */ }
  return [core.leavingHomeView(sample.items)];
}
let saved: View[] = loadSaved();
let draft: View[] = clone(saved);
let sel = draft[0]!.id;
let importNote: Problem[] = [];
const current = () => draft.find((v) => v.id === sel) ?? draft[0]!;

// ---- previews ----
const frames: Record<string, { el: HTMLIFrameElement; ready: boolean; cap: HTMLElement }> = {};
const applied: Record<string, any> = {};
for (const s of SIZES) {
  const fig = document.createElement('figure');
  fig.dataset.size = s.key;
  const box = document.createElement('div');
  box.className = 'frame';
  box.style.width = s.w * s.scale + 'px';
  box.style.height = s.h * s.scale + 'px';
  const el = document.createElement('iframe');
  el.title = `${s.label} preview`;
  el.width = String(s.w); el.height = String(s.h);
  el.style.width = s.w + 'px'; el.style.height = s.h + 'px';
  el.style.transform = `scale(${s.scale})`;
  el.src = `${base}preview.html?quality=low&preset=on&device=${s.key}`;
  box.append(el);
  const cap = document.createElement('figcaption');
  cap.innerHTML = `<b>${s.label}</b> <span>${s.w}×${s.h}</span> <span class="st">loading…</span>`;
  fig.append(cap, box);
  $('previews').append(fig);
  frames[s.key] = { el, ready: false, cap };
}
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data) return;
  const key = Object.keys(frames).find((k) => frames[k]!.el.contentWindow === e.source);
  if (!key) return;
  const f = frames[key]!;
  if (e.data.type === 'home-studio:ready') { f.ready = true; send(key); }
  if (e.data.type === 'home-studio:applied') {
    applied[key] = e.data;
    const st = f.cap.querySelector('.st')!;
    st.className = 'st ' + (e.data.recovered ? 'bad' : 'ok');
    st.textContent = e.data.recovered ? `could not show it: kept ${e.data.name}` : `${e.data.name} · ${e.data.representation}`;
  }
});
function send(only?: string) {
  const view = current();
  for (const [k, f] of Object.entries(frames)) {
    if (!f.ready || (only && k !== only)) continue;
    f.el.contentWindow!.postMessage({ type: 'home-studio:view', view, states }, location.origin);
  }
}
let timer = 0;
const sendSoon = () => { clearTimeout(timer); timer = window.setTimeout(() => send(), 200); };

// ---- the form ----
const floorSel = $<HTMLSelectElement>('f-floor');
for (const [k, f] of Object.entries<any>(twin.floors || {})) floorSel.add(new Option((f && f.name) || k, k));
floorSel.add(new Option('Outside', 'outdoor'));
floorSel.add(new Option('Whole house', 'all'));

function renderList() {
  const ul = $('views');
  ul.replaceChildren(...draft.map((v) => {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.dataset.id = v.id;
    li.setAttribute('aria-selected', String(v.id === sel));
    li.append(v.name);
    const id = document.createElement('small'); id.textContent = v.id; li.append(id);
    li.addEventListener('click', () => { sel = v.id; render(); send(); });
    return li;
  }));
}
function renderForm() {
  const v = current();
  $<HTMLInputElement>('f-name').value = v.name;
  $<HTMLSelectElement>('f-representation').value = v.representation;
  $<HTMLSelectElement>('f-layer').value = v.layer;
  $<HTMLSelectElement>('f-labels').value = v.labels;
  floorSel.value = (v.camera && v.camera.floor) || '';
  $<HTMLInputElement>('f-rooms').value = v.scope.rooms.join(', ');
  const ta = $<HTMLTextAreaElement>('json');
  ta.value = JSON.stringify(v, null, 2);
  ta.removeAttribute('aria-invalid');
  showProblems(problemsOf(v));
}
function showProblems(ps: Problem[]) {
  const all = [...importNote, ...ps];
  $('problems').replaceChildren(...all.map((p) => { const li = document.createElement('li'); li.innerHTML = '<code></code> '; li.querySelector('code')!.textContent = p.path || '(file)'; li.append(p.message); return li; }));
}
function renderState() {
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const st = $('state');
  st.textContent = dirty ? 'Unsaved changes' : 'Saved';
  st.classList.toggle('dirty', dirty);
  const i = draft.findIndex((v) => v.id === sel);
  $<HTMLButtonElement>('up').disabled = i <= 0;
  $<HTMLButtonElement>('down').disabled = i >= draft.length - 1;
  $<HTMLButtonElement>('remove').disabled = draft.length < 2;
}
function render() { renderList(); renderForm(); renderState(); }

// replace the selected view by an edited one (its id stays unless the JSON changed it)
function edit(f: (v: View) => View, rewriteJson = true) {
  const i = draft.findIndex((v) => v.id === sel);
  const next = core.normalizeView(f(clone(draft[i]!))).view as View;
  draft = draft.map((v, j) => (j === i ? next : v));
  sel = next.id;
  if (rewriteJson) renderForm(); else showProblems(problemsOf(next));
  renderList(); renderState(); sendSoon();
}
$<HTMLInputElement>('f-name').addEventListener('input', (e) => {
  const name = (e.target as HTMLInputElement).value;
  if (!name.trim()) return;
  draft = core.renameView(draft, sel, name);          // the id stays: other views and devices refer to it
  renderList(); renderState(); sendSoon();
  $<HTMLTextAreaElement>('json').value = JSON.stringify(current(), null, 2);
});
$('f-representation').addEventListener('change', (e) => edit((v) => {
  v.representation = (e.target as HTMLSelectElement).value;
  if (v.representation === 'list' && !v.rounds) v.rounds = { kind: 'leaving', stale_after_min: 60, items: sample.items };
  return v;
}));
$('f-layer').addEventListener('change', (e) => edit((v) => ({ ...v, layer: (e.target as HTMLSelectElement).value })));
$('f-labels').addEventListener('change', (e) => edit((v) => ({ ...v, labels: (e.target as HTMLSelectElement).value })));
floorSel.addEventListener('change', () => edit((v) => ({ ...v, camera: floorSel.value ? { ...(v.camera || {}), floor: floorSel.value } : null })));
$('f-rooms').addEventListener('change', (e) => edit((v) => ({ ...v, scope: { ...v.scope, rooms: (e.target as HTMLInputElement).value.split(',').map((s) => s.trim()).filter(Boolean) } })));
$('json').addEventListener('input', (e) => {
  const ta = e.target as HTMLTextAreaElement;
  let raw: any;
  try { raw = JSON.parse(ta.value); } catch (err) { ta.setAttribute('aria-invalid', 'true'); showProblems([{ path: '', message: 'not JSON: ' + (err as Error).message }]); return; }
  ta.removeAttribute('aria-invalid');
  const others = draft.filter((v) => v.id !== sel).map((v) => v.id);
  if (raw && typeof raw.id === 'string' && others.includes(raw.id)) { showProblems([{ path: 'id', message: `another view has the id ${raw.id}` }]); return; }
  edit(() => raw, false);
  const v = current();
  $<HTMLInputElement>('f-name').value = v.name;
  $<HTMLSelectElement>('f-representation').value = v.representation;
  $<HTMLSelectElement>('f-layer').value = v.layer;
  $<HTMLSelectElement>('f-labels').value = v.labels;
});

// ---- the list ----
const ids = () => draft.map((v) => v.id);
$('add').addEventListener('click', () => { const v = core.newView('New view', ids()); draft = [...draft, v]; sel = v.id; render(); send(); });
$('duplicate').addEventListener('click', () => { const i = draft.findIndex((v) => v.id === sel); draft = core.duplicateView(draft, sel); sel = draft[i + 1]!.id; render(); send(); });
$('up').addEventListener('click', () => { draft = core.moveView(draft, sel, draft.findIndex((v) => v.id === sel) - 1); render(); });
$('down').addEventListener('click', () => { draft = core.moveView(draft, sel, draft.findIndex((v) => v.id === sel) + 1); render(); });
$('remove').addEventListener('click', () => { if (draft.length < 2) return; const i = draft.findIndex((v) => v.id === sel); draft = core.removeView(draft, sel); sel = draft[Math.max(0, i - 1)]!.id; render(); send(); });

// ---- save, reset, export, import ----
$('save').addEventListener('click', () => {
  try { localStorage.setItem(STORE, core.exportViews(draft)); } catch { $('state').textContent = 'This browser cannot keep it (private mode): export it instead'; return; }
  saved = clone(draft); importNote = []; render();
});
$('reset').addEventListener('click', () => {
  draft = clone(saved); importNote = [];
  if (!draft.some((v) => v.id === sel)) sel = draft[0]!.id;
  render(); send();
});
$('export').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([core.exportViews(draft)], { type: 'application/json' }));
  a.download = 'home-studio-views.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('import').addEventListener('click', () => $<HTMLInputElement>('import-file').click());
$<HTMLInputElement>('import-file').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement, file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const { views, errors } = core.importViews(await file.text());
  importNote = errors;
  if (!views.length) { showProblems([]); return; }
  draft = views; sel = views[0].id;
  render(); send();
});

render();
(window as any).designer = { applied, frames, get draft() { return draft; }, get saved() { return saved; }, get selected() { return sel; }, sizes: SIZES };
