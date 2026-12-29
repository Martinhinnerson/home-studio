// The shared read-only page (#631): the shared HouseViewer with a floor picker, saved views, turning, zooming and
// walking. Bundled into one classic script (bundle.ts). Every text is put in with textContent.
import { mount } from '../viewer/index.ts';
import type { HouseViewer, SavedView } from '../viewer/contract.ts';
import { addWords, setLanguage } from '../viewer/i18n.ts';
import { startWalk, stopWalk } from '../viewer/walk.ts';

interface Data {
  name: string; twin: any; views: SavedView[]; glb: string; leftOut: string[]; sv: Record<string, string>;
}

const data: Data = (window as any).SHARE_DATA ?? JSON.parse(document.getElementById('share-data')!.textContent!);
// inside the view page (view.ts) that page's language, else the browser's
const lang = /^home-studio-view:(sv|en)$/.exec(window.name)?.[1] as 'sv' | 'en' | undefined
  ?? (/^sv\b/i.test(navigator.languages?.[0] ?? navigator.language) ? 'sv' : 'en');
document.documentElement.lang = lang;
setLanguage(lang);
if (lang === 'sv') addWords('sv', data.sv);
const t = (s: string) => (lang === 'sv' ? data.sv[s] ?? s : s);

type Attrs = Record<string, string>;
function h(tag: string, attrs: Attrs = {}, ...kids: (Node | string)[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
function button(label: string, onclick: () => void, attrs: Attrs = {}): HTMLButtonElement {
  const b = h('button', { type: 'button', ...attrs }, label) as HTMLButtonElement;
  b.onclick = onclick;
  return b;
}

// ------------------------------------------------------------------ the page
const about = h('dialog', { 'aria-labelledby': 'about-title' },
  h('h2', { id: 'about-title' }, t('About this view')),
  h('p', {}, t('This is a view only: nothing can be changed, and it is not connected to a home.')),
  h('p', {}, t('Left out of this view:')),
  h('ul', {}, ...data.leftOut.map((w) => h('li', {}, t(w)))),
  h('p', {}, t('Daylight is drawn as a fixed summer noon.')),
  h('form', { method: 'dialog' }, h('button', {}, 'OK'))) as HTMLDialogElement;
const floors = h('div', { class: 'group floors', role: 'group', 'aria-label': t('Floors') });
const tools = h('div', { class: 'group' });
const nav = h('nav', {}, floors, tools);
const stage = h('div', { id: 'stage', role: 'img', 'aria-label': t('3D view of the house') });
const message = h('p', { id: 'message', role: 'status' }, t('Loading the house…'));
const main = h('main', {}, stage, message);
document.getElementById('app')!.append(
  h('header', {}, h('h1', {}, data.name), h('span', { class: 'badge' }, t('View only')),
    button('?', () => about.showModal(), { 'aria-label': t('About this view'), title: t('About this view'), class: 'about' })),
  nav, main, about);

// ------------------------------------------------------------------ the viewer
const bytes = Uint8Array.from(atob(data.glb), (c) => c.charCodeAt(0));
const glbUrl = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }));
const NOON = Date.UTC(2025, 5, 21, 11);   // a fixed, neutral daylight: the place is not in the file
let viewer: HouseViewer | null = null;
let walking: { before: unknown; parts: HTMLElement[]; release: () => void } | null = null;

function failed(e: unknown): void {
  console.warn(e);
  message.hidden = false;
  message.textContent = t('Could not show the house. This needs a browser with WebGL.');
}

try {
  viewer = mount(stage, {
    model: { glbUrl, twin: data.twin, buildId: data.twin.build.id }, strict: true, language: lang, now: () => new Date(NOON),
    features: { weather: false, seasons: false, traffic: false, neighbours: false }, layers: ['lighting'], camera: { floor: 'outdoor' },   // a visitor sees the house before its rooms
  });
  viewer.ready.then(ready, failed);
} catch (e) { failed(e); }

function ready(): void {
  const v = viewer!;
  URL.revokeObjectURL(glbUrl);
  message.hidden = true;
  const core = (v as any).core;
  // the house's floors from the bottom up, then the other buildings'
  const f = data.twin.floors, order: string[] = Object.keys(f).sort((a, b) => !!f[a].building as any - (!!f[b].building as any) || f[a].z - f[b].z);
  const choices: [string, string][] = [...order.map((k) => [k, data.twin.floors[k].name] as [string, string]), ['outdoor', t('Outside')]];
  if (order.length > 1) choices.push(['all', t('All floors')]);
  const pressed = () => { const now = v.getView!().floor; for (const b of floors.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.floor === now)); };
  for (const [key, label] of choices) floors.append(button(label, () => { leaveWalk(); v.setFloor(key); pressed(); }, { 'data-floor': key }));
  const turn = (by: number) => () => { leaveWalk(); v.setCamera({ azimuth: (v.getCamera().azimuth + by + 360) % 360 }); };
  const zoom = (by: number) => () => { leaveWalk(); v.setCamera({ distance: v.getCamera().distance * by }); };
  if (data.views.length) {
    const select = h('select', { 'aria-label': t('Saved views') }, h('option', { value: '' }, t('Choose a view')),
      ...data.views.map((s) => h('option', { value: s.id }, s.name ?? s.id))) as HTMLSelectElement;
    select.onchange = () => {
      const view = data.views.find((s) => s.id === select.value);
      if (!view) return;
      leaveWalk();
      void v.setView!(view, { transition: 700 }).then(pressed);
      pressed();
    };
    tools.append(select);
  }
  const walls = button(t('Whole walls'), () => {
    const full = walls.getAttribute('aria-pressed') !== 'true';
    void v.setView!({ id: 'walls', camera: v.getView!().camera, cutaway: !full });
    walls.setAttribute('aria-pressed', String(full));
  }, { 'aria-pressed': String(v.getView!().cutaway === false) });
  tools.append(
    button('↺', turn(-30), { 'aria-label': t('Turn left'), title: t('Turn left'), class: 'turn-left' }),
    button('↻', turn(30), { 'aria-label': t('Turn right'), title: t('Turn right'), class: 'turn-right' }),
    button('+', zoom(0.8), { 'aria-label': t('Zoom in'), title: t('Zoom in') }),
    button('−', zoom(1.25), { 'aria-label': t('Zoom out'), title: t('Zoom out') }),
    walls,
    button(t('Walk'), () => (walking ? leaveWalk() : walk()), { class: 'walk', 'aria-pressed': 'false' }));
  pressed();
  document.body.dataset.ready = '1';
  // the page's state, for the browser checks
  (window as any).shareViewer = { viewer: v, core, pressed };

  function walk(): void {
    const before = v.getCamera(), touch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    const knob = h('i');
    const stick = h('div', { class: 'walk-stick', role: 'application', 'aria-label': t('Walking pad') }, knob);
    const use = button(t('Use'), () => {}, { class: 'walk-use' });
    const bar = h('div', { class: 'walk-bar', role: 'group', 'aria-label': t('Walk') },
      h('b', { 'data-k': 'room', 'aria-live': 'polite' }),
      h('span', { class: 'walk-hint' }, touch ? t('The round pad walks. Drag the picture to look.') : t('W A S D or arrow keys walk. Drag to look. E uses a door or a lamp. Esc leaves.')),
      button(t('Leave'), leaveWalk, { class: 'walk-leave' }));
    const pad = h('div', { class: 'walk-pad' }, stick, use);
    pad.hidden = !touch;
    const steer = (e: PointerEvent) => {
      const r = stick.getBoundingClientRect(), R = r.width / 2, reach = R - 20;
      let x = (e.clientX - r.left - R) / reach, y = (e.clientY - r.top - R) / reach;
      const l = Math.hypot(x, y);
      if (l > 1) { x /= l; y /= l; }
      knob.style.transform = `translate(${(x * reach).toFixed(1)}px, ${(y * reach).toFixed(1)}px)`;
      if (core._game) { core._game.stick = l < 0.15 ? null : { x, y }; core._invalidate(); }
    };
    stick.onpointerdown = (e) => { e.preventDefault(); stick.setPointerCapture(e.pointerId); steer(e); };
    stick.onpointermove = (e) => { if (stick.hasPointerCapture(e.pointerId)) steer(e); };
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) stick.addEventListener(n, () => { knob.style.transform = ''; if (core._game) core._game.stick = null; });
    use.onpointerdown = (e) => { e.preventDefault(); core._gameUse?.(); };
    use.onclick = (e) => { if (e.detail === 0) core._gameUse?.(); };
    const key = (down: boolean) => (e: KeyboardEvent) => {
      if (!core._game || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') { if (down) leaveWalk(); return; }
      if ((e.target as HTMLElement | null)?.closest?.('select') || ((e.code === 'Space' || e.code === 'Enter') && (e.target as HTMLElement | null)?.closest?.('button'))) return;
      if (core._gameKey(e, down) && down) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    const down = key(true), up = key(false), blur = () => core._game?.keys.clear();
    addEventListener('keydown', down, true);
    addEventListener('keyup', up, true);
    addEventListener('blur', blur);
    main.append(bar, pad);
    main.classList.add('walking');
    walking = { before, parts: [bar, pad], release: () => { removeEventListener('keydown', down, true); removeEventListener('keyup', up, true); removeEventListener('blur', blur); } };
    if (!startWalk(core, { bar, use }, undefined, () => clearWalk())) clearWalk();
    else tools.querySelector('.walk')!.setAttribute('aria-pressed', 'true');
  }
}

function clearWalk(): void {
  if (!walking) return;
  walking.release();
  for (const p of walking.parts) p.remove();
  walking = null;
  main.classList.remove('walking');
  tools.querySelector('.walk')?.setAttribute('aria-pressed', 'false');
}

function leaveWalk(): void {
  if (!walking) return;
  const core = (viewer as any).core, before = walking.before;
  clearWalk();
  stopWalk(core, before);
  (window as any).shareViewer.pressed();
}
