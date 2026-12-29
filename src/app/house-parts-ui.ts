// Parts of the house in the editor (#843): make one from the selection, select, show or hide one, mark it planned, and
// remember what is hidden. The part itself is in the house file (core/house-parts.ts, edit ops part.*); hiding is view
// state (object-states.ts) kept in this browser per house, never in the file, never sent to Home Assistant.
import { isPlanned, MemberIndex, memberOf, memberPaths, partsOf, plannedRefs, srcOfPath, type HousePart } from '../core/house-parts.ts';
import * as THREE from 'three';
import { isRoofLevel } from '../core/roof-level.ts';
import type { Path } from '../core/document.ts';
import { askConfirm, askText } from './ask-dialog.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { hooks } from './find-select.ts';
import { exitRoom } from './room-view.ts';
import { byRef } from './selection-actions.ts';
import { refOf } from './selection-set.ts';
import { t, tn } from './i18n.ts';
import { deleteReplaced, keepSelection, replacedSelected, replaceSelection, selectReplaced, showParts } from './part-states-ui.ts';

/** How the part names the selected things; what cannot be in a part (a socket, a planting) is left out. */
export function selectedMembers(ed: Editor): { refs: string[]; left: number } {
  const index = new MemberIndex(ed.raw), refs: string[] = [];
  let left = 0;
  for (const s of ed.selected) {
    const ref = refOf(s);
    if (index.path(ref)) refs.push(ref); else left++;
  }
  return { refs, left };
}

export function run(ed: Editor, cmds: EditCommand[]): boolean {
  let ok = false;
  try { ok = ed.edit((d) => applyCommands(d, cmds)); } catch (e) { ed.toast((e as Error).message); return false; }
  return ok;
}

/** "Make a part…": the selected things become a named part, e.g. "Extension". */
export async function makePart(ed: Editor): Promise<void> {
  if (!ed.doc) return;
  const { refs, left } = selectedMembers(ed);
  if (!refs.length) return ed.toast(t('Select the walls, rooms and things to make a part of first.'));
  const name = await askText(t('Make a part'), t('Name of the part, e.g. Extension'), t('Extension'), t('Make the part'));
  if (!name) return;
  if (!run(ed, [{ op: 'part.add', name, members: refs } as EditCommand])) return;
  const said = [tn(refs.length, 'The part {name} has {n} thing. Contents › Parts shows and hides it.', 'The part {name} has {n} things. Contents › Parts shows and hides it.', { name })];
  if (left) said.push(tn(left, '{n} thing cannot be in a part and was left out.', '{n} things cannot be in a part and were left out.'));
  ed.toast(said.join(' '));
}

export const partNamed = (ed: Editor, id: string): HousePart | undefined => { try { return partsOf(ed.raw).find((p) => p.id === id); } catch { return undefined; } };

/** The level a thing at `path` is drawn on: a floor's id, 'roof' or 'site'. */
export function levelOf(raw: any, path: Path): string {
  if (path[0] === 'site') return path[1] === 'roofs' ? 'roof' : 'site';
  const f = raw?.floors?.[path[1] as number];
  return isRoofLevel(f) ? 'roof' : String(f?.id);
}

function selectionAt(ed: Editor, path: Path): Selection | null {
  const ref = memberOf(ed.raw, path), src = srcOfPath(ed.raw, path);
  return (ref && ref !== src ? byRef(ed, ref) : null) ?? (src ? byRef(ed, src) : null);
}

/** Select the part's things on one level: the shown one, else the one with the most of them. */
export function selectPart(ed: Editor, part: HousePart): void {
  if (ed.states.switches(part.id)) showParts(ed, [part.id], true);      // planned, and today's things were shown in its place (#935)
  selectPaths(ed, memberPaths(ed.raw, part), t('The part {name} has nothing in it.', { name: part.name }));
}
/** Select what is at these places, on one level; `none`: what to say when there is nothing. */
export function selectPaths(ed: Editor, paths: Path[], none: string): void {
  if (!paths.length) return ed.toast(none);
  const levels = paths.map((p) => levelOf(ed.raw, p));
  let level = hooks.shownFloor() ?? '';
  if (!levels.includes(level)) level = [...new Set(levels)].sort((a, b) => levels.filter((x) => x === b).length - levels.filter((x) => x === a).length)[0]!;
  hooks.goTo(level);
  if (ed.states.room) exitRoom(ed);
  const here = paths.filter((_, i) => levels[i] === level);
  const hidden = here.filter((p) => ed.states.hides(srcOfPath(ed.raw, p) ?? undefined));
  if (hidden.length) { ed.states.showPaths(ed.raw, hidden); ed.rebuild(); }
  const sels = here.map((p) => selectionAt(ed, p)).filter((s): s is Selection => !!s);
  hooks.setTool('select');
  ed.select(sels[0] ?? null, sels.slice(1));
  const away = paths.length - here.length;
  ed.toast([t('{n} selected', { n: sels.length }), ...(away ? [tn(away, '{n} is on other floors', '{n} are on other floors')] : [])].join(' · '));
}

/** The actions of a part's row: built or planned, rename, add or take out the selection, remove. */
export function partMenu(ed: Editor, part: HousePart, from: HTMLElement, done: () => void): void {
  document.querySelector('.nav-part-menu')?.remove();
  const menu = document.createElement('div');
  menu.className = 'menu nav-part-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', t('Part: {name}', { name: part.name }));
  const close = (focus = true) => { menu.remove(); document.removeEventListener('pointerdown', away, true); if (focus) from.focus(); };
  const away = (e: Event) => { if (!menu.contains(e.target as Node) && e.target !== from) close(false); };
  const entry = (label: string, act: string, go: () => void | Promise<void>, o: { off?: string; checked?: boolean } = {}) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.act = act;
    b.setAttribute('role', o.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
    if (o.checked !== undefined) b.setAttribute('aria-checked', String(o.checked));
    if (o.off) { b.disabled = true; b.title = o.off; }
    b.onclick = () => { close(); void Promise.resolve(go()).then(done); };
    menu.append(b);
  };
  const some = ed.selected.length ? '' : t('Select something first');
  entry(t('Built|part'), 'built', () => { run(ed, [{ op: 'part.set', id: part.id, built: part.built === false } as EditCommand]); ed.toast(part.built === false ? t('{name} is built: it is in the twin and what is sent.', { name: part.name }) : t('{name} is planned: the editor shows it, the twin and what is sent leave it out.', { name: part.name })); }, { checked: part.built !== false });
  entry(t('Rename…'), 'rename', async () => { const name = await askText(t('Rename the part'), t('Name'), part.name, t('Rename')); if (name && name !== part.name) run(ed, [{ op: 'part.set', id: part.id, name } as EditCommand]); });
  entry(t('Add the selection'), 'add', () => {
    const { refs, left } = selectedMembers(ed);
    if (refs.length && run(ed, [{ op: 'part.set', id: part.id, add: refs } as EditCommand])) ed.toast(tn(refs.length, '{n} thing added to {name}.', '{n} things added to {name}.', { name: part.name }) + (left ? ' ' + tn(left, '{n} thing cannot be in a part and was left out.', '{n} things cannot be in a part and were left out.') : ''));
  }, { off: some });
  entry(t('Take the selection out'), 'take', () => {
    const { refs } = selectedMembers(ed);
    if (refs.length) run(ed, [{ op: 'part.set', id: part.id, remove: refs } as EditCommand]);
  }, { off: some });
  // #935: what it takes the place of
  entry(t('Replace the selection'), 'replace', () => replaceSelection(ed, part), { off: some });
  if (part.replaces?.length) {
    entry(t('Do not replace the selection'), 'keep', () => keepSelection(ed, part), { off: replacedSelected(ed, part).length ? '' : t('Select something it replaces first') });
    if (part.built === false) entry(t('Select what it replaces'), 'replaced', () => selectReplaced(ed, part));
    else entry(t('Delete what it replaced…'), 'clear', () => deleteReplaced(ed, part));
  }
  entry(t('Remove part'), 'remove', async () => {
    if (await askConfirm(t('Remove the part {name}?', { name: part.name }), t('Its walls, rooms and things stay in the house.'), t('Remove part'))) run(ed, [{ op: 'part.remove', id: part.id } as EditCommand]);
  });
  menu.addEventListener('keydown', (e) => {
    const all = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], i = all.indexOf(document.activeElement as HTMLButtonElement);
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus(); }
  });
  document.body.append(menu);
  const r = from.getBoundingClientRect();
  menu.style.position = 'fixed';
  menu.style.top = `${Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8)}px`;
  menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
  document.addEventListener('pointerdown', away, true);
  menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
}

// --- what is hidden, remembered in this browser per house -----------------------------------------------------------

export const hiddenKey = (source: { example?: string; label: string; name: string }): string => `home-studio:hidden:${source.example ?? `${source.label}/${source.name}`}`;

/** What is hidden as the file names it (uids, ids, places), to keep. */
export function hiddenNames(raw: any, paths: Path[]): string[] {
  return [...new Set(paths.map((p) => memberOf(raw, p)).filter((m): m is string => !!m))];
}

// --- planned parts drawn pale (#844) --------------------------------------------------------------------------------

const PALE = new WeakMap<THREE.Material, THREE.Material>();
/** The pale, see-through look of a material, made once and shared. */
function pale(m: THREE.Material): THREE.Material {
  let p = PALE.get(m);
  if (!p) {
    p = m.clone();
    p.onBeforeCompile = m.onBeforeCompile;          // the cutaway's own patch goes along
    p.customProgramCacheKey = m.customProgramCacheKey;
    p.transparent = true;
    p.opacity = 0.35 * m.opacity;
    p.depthWrite = false;
    const c = (p as THREE.MeshStandardMaterial).color;
    if (c) c.lerp(new THREE.Color(0xd8dde3), 0.5);
    p.userData = { ...m.userData, paleOf: m };
    PALE.set(m, p);
  }
  return p;
}

/** Draw what planned parts hold pale in the 3D model, and give its plan drawing the class `planned`; the rest as it was. */
export function showPlanned(ed: Editor): void {
  const gone = ed.house ? plannedRefs(ed.house) : new Set<string>();
  const solid = (m: THREE.Material) => (m.userData?.paleOf as THREE.Material | undefined) ?? m;
  const walk = (o: THREE.Object3D, on: boolean) => {
    const here = on || isPlanned(o.userData ?? {}, gone);
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.material) {
      const put = (m: THREE.Material) => (here ? pale(solid(m)) : solid(m));
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(put) : put(mesh.material);
      o.userData.paled = here || undefined;
    }
    for (const c of o.children) walk(c, here);
  };
  walk(ed.vp.model, false);
  markPlan(ed.vp.drawn, gone);
  ed.vp.requestRender();
}
function markPlan(svg: Element, gone: ReadonlySet<string>): void {
  for (const e of svg.querySelectorAll<SVGElement>('[data-src], [data-uid]')) e.classList.toggle('planned', isPlanned({ src: e.dataset.src, uid: e.dataset.uid }, gone));
}

/** In what is remembered, before the id of a planned part that is not shown (#935). */
const OFF = 'part-off:';

/** Remember what is hidden for each house in this browser, and hide it again when the house is opened. Planned parts are
 *  drawn pale whenever the model or the plan is drawn again (#844). */
export function keepHidden(ed: Editor): void {
  let seen = -1, version = -1;
  new MutationObserver(() => markPlan(ed.vp.drawn, ed.house ? plannedRefs(ed.house) : new Set())).observe(ed.vp.drawn, { childList: true });
  ed.on((what) => { if (what === 'model' || what === 'doc') showPlanned(ed); });
  ed.on((what) => {
    if (!ed.source || !ed.doc) return;
    const key = hiddenKey(ed.source);
    if (ed.session !== seen) {
      if (what !== 'doc') return;
      seen = ed.session;
      let names: unknown = [];
      try { names = JSON.parse(localStorage.getItem(key) ?? '[]'); } catch { /* nothing remembered */ }
      if (Array.isArray(names) && names.length) {
        const index = new MemberIndex(ed.raw);
        const paths = names.filter((n): n is string => typeof n === 'string').map((n) => index.path(n)).filter((p): p is Path => !!p);
        const off = names.filter((n) => typeof n === 'string' && n.startsWith(OFF)).map((n) => ed.states.showPart(n.slice(OFF.length), false)).some(Boolean);
        if ((paths.length && ed.states.hidePaths(ed.raw, paths)) || off) ed.rebuild();
      }
      version = ed.states.version;
      return;
    }
    if (ed.states.version === version) return;
    version = ed.states.version;
    try {
      const names = [...hiddenNames(ed.raw, ed.states.hiddenPaths()), ...ed.states.off.map((id) => OFF + id)];
      if (names.length) localStorage.setItem(key, JSON.stringify(names)); else localStorage.removeItem(key);
    } catch { /* not remembered */ }
  });
}

/** "Show everything": nothing hidden in the view, no isolated room or hidden building, and nothing remembered. */
export function showEverything(ed: Editor): void {
  if (ed.states.room) exitRoom(ed);
  if (ed.states.hidden) ed.states.showAll();
  showParts(ed, ed.states.off, true);
  if (ed.vp.hiddenBuildings.size) { ed.vp.hiddenBuildings.clear(); ed.vp.updateVisibility(); }
  try { if (ed.source) localStorage.removeItem(hiddenKey(ed.source)); } catch { /* storage unavailable */ }
  ed.rebuild();
  ed.emit('selection');
}

/** Is anything hidden in the view? */
export const anythingHidden = (ed: Editor): boolean => !!ed.states.hidden || !!ed.states.off.length || !!ed.states.room || ed.vp.hiddenBuildings.size > 0;
