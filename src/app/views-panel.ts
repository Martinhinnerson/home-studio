// The Views control of the 3D view and the plan (#387): save the camera under a name, show a saved view again,
// rename, update, reorder and delete. Every change is one view.* command (one undo step); showing a view is not an
// edit. The last camera of each house is remembered in this browser (views-memory.ts).
import { askYes } from './ask-dialog.ts';
import type { SavedView } from '../viewer/contract.ts';
import { viewsOf } from '../core/views.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { keepFocus, inlineError } from './controls.ts';
import type { Editor } from './editor.ts';
import type { Viewport, ViewMode } from './viewport.ts';
import { cameraNow, moveCamera } from './views-camera.ts';
import { wallsNow } from './cutaway.ts';
import { initFilm, timingFields } from './film-panel.ts';
import { cameraKey, readLast, writeLast } from './views-memory.ts';
import { listenViews, photoActions } from './view-compare.ts';
import { msg, t } from './i18n.ts';
import type { WithinMode } from '../core/within.ts';
import { showWithinMode, withinMode } from './within-mode.ts';

export interface ViewsHost { ed: Editor; vp: Viewport; setView(mode: ViewMode): void; setFloor(i: number): void; setSite(): void; setWholeWalls(on: boolean): void }

/** What a view's line says of the building round the home, when it is not all of it. */
const BUILDING: Partial<Record<WithinMode, string>> = { through: msg('building see-through'), cut: msg('building cut'), off: msg('without the building') };

const ICON = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/></svg>';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}

function storage(): Storage | null { try { return localStorage; } catch { return null; } }

export function initViews(host: ViewsHost): void {
  const { ed, vp } = host;
  const button = el('button', { type: 'button', id: 'views-button', title: t('Saved views'), 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'views-menu' });
  button.innerHTML = `${ICON}<span class="txt"></span>`;
  button.querySelector('.txt')!.textContent = t('Views');
  const menu = el('div', { id: 'views-menu', class: 'menu views-menu', role: 'dialog', 'aria-label': t('Saved views') });
  menu.hidden = true;
  document.querySelector('#walk')!.before(button);         // in the stack, or at the foot of Show on a phone (#755)
  vp.el.append(menu);

  /** The open inline form: saving a new view, or renaming the view with this id. */
  let form: { save: true } | { rename: string } | null = null;
  let actions = '';                                    // the view whose action row is open

  const views = (): SavedView[] => { try { return viewsOf(ed.raw.views); } catch { return []; } };
  const floorId = () => (vp.site || vp.roof ? 'all' : vp.floors[vp.floor]?.id);
  const nameOf = (v: SavedView) => v.name || v.id;

  function command(c: EditCommand): boolean {
    return ed.edit((d) => { applyCommands(d, [c]); });
  }

  /** What saving or updating stores now. Cutaway is the 3D view's: false with whole walls, as they always are
   *  at the whole plot and the roof. How the building round the home is shown goes along when there is one (#924). */
  const current = () => ({ camera: cameraNow(vp), ...(floorId() ? { floor: floorId()! } : {}), ...(vp.mode === 'floor' ? { cutaway: !wallsNow(vp).whole } : {}),
    ...(ed.raw.site?.within ? { building: withinMode() } : {}) });

  const film = initFilm(host, menu, () => views());

  function show(view: SavedView, animate = true): void {
    const mode: ViewMode = view.camera.ortho !== undefined ? 'plan' : 'floor';
    const switched = mode !== vp.mode;
    const from = animate && !switched ? cameraNow(vp) : null;
    if (switched) { host.setView(mode); vp.stopGlide(); }
    if (view.floor === 'all' || view.floor === 'outdoor') { if (!vp.site) host.setSite(); }
    else if (view.floor !== undefined) {
      const i = vp.floors.findIndex((f) => f.id === view.floor);
      if (i >= 0 && (vp.site || vp.roof || i !== vp.floor)) host.setFloor(i);
    }
    // at the whole plot the walls are whole anyway: what was chosen for the floors stays (#845)
    if (mode === 'floor' && !vp.site && !vp.roof && view.cutaway !== undefined && vp.wholeWalls === view.cutaway) host.setWholeWalls(!view.cutaway);
    if (view.building !== undefined) showWithinMode(view.building);       // for now: the person's own choice is kept (within-mode.ts)
    moveCamera(vp, view.camera, from);
  }

  // --- the panel ---------------------------------------------------------------------------------

  function open(on: boolean): void {
    if (on === !menu.hidden) return;
    menu.hidden = !on;
    button.setAttribute('aria-expanded', String(on));
    form = null; actions = '';
    if (!on) film.stop();
    if (!on) return;
    document.dispatchEvent(new CustomEvent('display-list-open', { detail: 'views' }));      // Show and Studies close (#755)
    render();
    (menu.querySelector<HTMLElement>('.views-name') ?? menu.querySelector<HTMLElement>('.views-add'))?.focus();
  }

  /** The keyboard goes back to the button; on a phone that is inside Show, which is closed. */
  const back = () => (button.getClientRects().length ? button : document.querySelector<HTMLElement>('#show-button'))?.focus();
  const focus = (id: string) => document.getElementById(id)?.focus();

  function act(id: string, label: string, text: string, run: () => void, disabled = false): HTMLButtonElement {
    const b = el('button', { type: 'button', id, 'aria-label': label }, text);
    b.disabled = disabled;
    b.onclick = run;
    return b;
  }

  function nameForm(value: string, label: string, done: (name: string) => boolean, back: string): HTMLFormElement {
    const input = el('input', { type: 'text', id: 'views-input', 'aria-label': label, maxlength: '80', autocomplete: 'off' });
    input.value = value;
    const error = inlineError(input);
    const cancel = () => { form = null; render(); focus(back); };
    const f = el('form', { class: 'views-form' }, input, el('button', { type: 'submit', class: 'primary' }, t('Save')), act('views-cancel', t('Cancel'), t('Cancel'), cancel), error.el);
    f.onsubmit = (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return error.set(t('Give the view a name'));
      if (!done(name)) error.set(ed.refusal);
    };
    f.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } };
    return f;
  }

  function defaultName(list: SavedView[]): string {
    const used = new Set(list.map(nameOf));
    let n = list.length + 1;
    while (used.has(t('View {n}', { n }))) n++;
    return t('View {n}', { n });
  }

  function row(v: SavedView, i: number, list: SavedView[]): HTMLLIElement {
    const li = el('li', { 'data-view-id': v.id });
    if (form && 'rename' in form && form.rename === v.id) {
      li.append(nameForm(nameOf(v), t('New name for {name}', { name: nameOf(v) }), (name) => {
        form = null;
        const ok = command({ op: 'view.set', view: v.id, name });
        if (!ok) form = { rename: v.id };
        else { render(); focus(`vw-more-${v.id}`); }
        return ok;
      }, `vw-more-${v.id}`));
      return li;
    }
    const where = v.floor === 'all' || v.floor === 'outdoor' ? t('Whole house') : vp.floors.find((f) => f.id === v.floor)?.name ?? '';
    const name = el('button', { type: 'button', class: 'views-name', id: `vw-show-${v.id}`, title: t('Show this view') },
      el('span', {}, nameOf(v)), el('small', {}, [v.camera.ortho !== undefined ? t('Plan') : '3D', where, ed.raw.site?.within && v.building && BUILDING[v.building] ? t(BUILDING[v.building]!) : ''].filter(Boolean).join(' · ')));
    name.onclick = () => show(v);
    const more = act(`vw-more-${v.id}`, t('Actions for {name}', { name: nameOf(v) }), '⋯', () => { actions = actions === v.id ? '' : v.id; render(); });
    more.className = 'views-more';
    more.setAttribute('aria-expanded', String(actions === v.id));
    li.append(el('div', { class: 'views-row' }, name, more));
    if (actions !== v.id) return li;
    const move = (to: number, key: string) => { if (command({ op: 'view.move', view: v.id, to })) { render(); focus(`vw-${key}-${v.id}`); if (document.activeElement?.id !== `vw-${key}-${v.id}`) focus(`vw-more-${v.id}`); } };
    li.append(el('div', { class: 'views-acts', role: 'group', 'aria-label': t('Actions for {name}', { name: nameOf(v) }) },
      act(`vw-rename-${v.id}`, t('Rename {name}', { name: nameOf(v) }), t('Rename'), () => { form = { rename: v.id }; render(); document.querySelector<HTMLInputElement>('#views-input')?.select(); }),
      act(`vw-update-${v.id}`, t('Update {name} to the current camera', { name: nameOf(v) }), t('Update to current'), () => {
        if (command({ op: 'view.set', view: v.id, ...current() })) ed.toast(t('Updated {n}', { n: nameOf(v) }));
      }),
      act(`vw-up-${v.id}`, t('Move {name} up', { name: nameOf(v) }), '↑', () => move(i - 1, 'up'), i === 0),
      act(`vw-down-${v.id}`, t('Move {name} down', { name: nameOf(v) }), '↓', () => move(i + 1, 'down'), i === list.length - 1),
      act(`vw-delete-${v.id}`, t('Delete {name}', { name: nameOf(v) }), t('Delete'), async () => {
        const paths = (ed.raw.paths ?? []).filter((p: any) => p?.views?.map(String).includes(v.id)).map((p: any) => p.name ?? p.id);
        if (paths.length && !await askYes(t('The walkthrough {n} uses this view. Delete it and take it out of the walkthrough?', { n: paths.join(', ') }), t('Delete'), true)) return;
        actions = '';
        if (!command({ op: 'view.delete', view: v.id, ...(paths.length ? { drop_refs: true } : {}) })) return;
        render();
        const next = views()[Math.min(i, views().length - 1)];
        focus(next ? `vw-show-${next.id}` : 'views-add');
        ed.toast(t('Deleted {n}. Undo brings it back.', { n: nameOf(v) }));
      }),
      ...photoActions(host, v, nameOf(v), show, () => open(false)),
      timingFields(v, i === 0, (key, value) => { if (command({ op: 'view.set', view: v.id, [key]: value })) render(); })));
    return li;
  }

  function render(): void {
    if (menu.hidden) return;
    const restore = keepFocus(menu);
    const list = views();
    const close = act('views-close', t('Close saved views'), '×', () => { open(false); back(); });
    const add = act('views-add', t('Save the current view'), t('Save current view'), () => {
      form = { save: true }; actions = ''; render();
      document.querySelector<HTMLInputElement>('#views-input')?.select();
    });
    add.className = 'views-add';
    menu.replaceChildren(
      el('div', { class: 'views-head' }, el('span', { class: 'head' }, t('Views')), close),
      list.length ? el('ul', {}, ...list.map(row)) : el('p', { class: 'muted' }, t('No saved views yet.')),
      form && 'save' in form ? nameForm(defaultName(list), t('Name of the new view'), (name) => {
        const before = new Set(views().map((v) => v.id));
        form = null;
        const ok = command({ op: 'view.add', name, ...current() });
        if (!ok) form = { save: true };
        else { render(); const added = views().find((v) => !before.has(v.id)); if (added) focus(`vw-show-${added.id}`); }
        return ok;
      }, 'views-add') : add,
      film.section,
    );
    film.refresh();
    if (form) document.getElementById('views-input')?.focus(); else restore();
  }

  button.onclick = () => open(!!menu.hidden);
  listenViews(host, views, nameOf, show, () => open(false));      // #934
  document.addEventListener('display-list-open', (e) => { if ((e as CustomEvent).detail !== 'views') open(false); });
  ed.on((what) => { if (what === 'doc') { film.stop(); render(); } else if (what === 'model') film.refresh(); });
  // The editor's one-letter keys and Delete stay out of the panel; Ctrl and Cmd (undo) pass.
  menu.addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.metaKey && e.key !== 'Tab') e.stopPropagation(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || menu.hidden || film.recording) return;
    if (form && menu.contains(e.target as Node)) return;       // the form's own Escape
    e.stopPropagation();
    open(false);
    back();
  }, true);
  // A press elsewhere closes it, but not on the view itself: the camera can be set with the list open.
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (!menu.hidden && !film.recording && !menu.contains(t) && !button.contains(t) && t !== vp.renderer.domElement) open(false);
  }, true);

  // --- the last camera, per house ----------------------------------------------------------------

  let generation = -1, key = '';
  const asked = new URLSearchParams(location.search);
  let first = !asked.has('view') && !asked.has('floor');         // a link that names a view or floor wins
  ed.on((what) => {
    if (what !== 'model' || generation === ed.lastBuild?.generation) return;
    generation = ed.lastBuild?.generation ?? -1;
    const next = cameraKey(ed.source, ed.raw.house);
    const use = first || key !== '';
    first = true;
    if (next === key) return;
    key = next;
    const last = use ? readLast(storage(), key) : null;
    if (last) show(last, false);
  });
  const remember = () => {
    if (!key || vp.filming || generation !== ed.lastBuild?.generation || document.body.classList.contains('rendering')) return;
    writeLast(storage(), key, { id: 'last', camera: cameraNow(vp), ...(floorId() ? { floor: floorId()! } : {}) });
  };
  let timer = 0;
  const later = () => { clearTimeout(timer); timer = window.setTimeout(remember, 600); };
  for (const type of ['pointerup', 'wheel', 'keyup', 'click']) window.addEventListener(type, later, { capture: true, passive: true });
  window.addEventListener('pagehide', remember);
}
