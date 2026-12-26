// A quiet count on the House tab, and the list behind it (#584): what the inspection tour finds in the house as it was
// last saved (core/inspect): doors that something stands in front of, things in walls or in each other, stairs that miss
// their floor, and the garden's things (#651). Looked at once after opening and after each save, when the page is idle, never while someone draws.
import { inspectHouse, houseIgnore, setAside } from '../core/inspect/index.ts';
import type { Finding } from '../core/inspect/types.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { elementName, elements, floorName } from './find-select.ts';
import { byRef } from './selection-actions.ts';
import { lang, t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { docHouse } from './tool-roof.ts';

/** A house being drawn has open edges and no roof yet: `surfaces` is for the tour. `windows` are all of little weight. */
const SHOWN = new Set<Finding['detector']>(['doors', 'walkway', 'placement', 'clipping', 'stairs', 'floating', 'terrain']);
const MOST = 12;

/** What the badge counts: medium and up, of the kinds above, in the tour's order; the house's own ignore list is kept. */
export function worthALook(findings: readonly Finding[], ignore: readonly string[] = []): Finding[] {
  return setAside(findings.filter((f) => f.severity !== 'low' && SHOWN.has(f.detector)), ignore).kept;
}

let found: { session: number; base: string; list: Finding[] } | null = null;
const current = (ed: Editor): Finding[] => (found && found.session === ed.session ? worthALook(found.list, houseIgnore(ed.raw)) : []);

/** How many things are worth a look in the house as last saved; null until it has been looked at. */
export const healthCount = (ed: Editor): number | null => (found?.session === ed.session ? current(ed).length : null);

/** One line in the page's language: names, not ids. */
function headline(f: Finding, name: (id: string) => string): string {
  const [a, b] = [name(f.ids[0] ?? f.ref), f.ids[1] ? name(f.ids[1]) : ''], what = f.key.slice(f.detector.length + f.ref.length + 2);
  switch (f.detector) {
    case 'doors': return what.startsWith('gate:') ? t('The gate in {name} is blocked: {thing} stands in the way', { name: a, thing: b })
      : what.startsWith('swing:') ? t('{a} and {b} hit each other when both are open', { a, b })
      : what === 'wall' ? t('{name} hits a wall when it opens', { name: a }) : t('{name} is blocked: {thing} stands in the way', { name: a, thing: b });
    case 'walkway': return t('{name}: no 60 cm wide way through', { name: a });
    case 'placement': return what === 'plot' ? t('{name} stands outside the property outline', { name: a }) : what === 'outside' ? t('{name} stands outside every room', { name: a }) : t('{name} goes through a wall', { name: a });
    case 'clipping': return what === 'building' ? t('{name} stands inside a building', { name: a }) : what.startsWith('wall:') || /\.walls\[|^wall/.test(f.ids[1] ?? '') ? t('{name} stands partly inside a wall', { name: a }) : t('{a} and {b} take up the same space', { a, b });
    case 'stairs': return t('{name}: top or bottom does not meet the floor', { name: a });
    case 'floating': return t('{name} floats above the floor', { name: a });
    default: return what === 'floating' ? t('{name} stands above the ground', { name: a }) : t('The ground comes up through {name}', { name: a });
  }
}

/** What the things of a finding are called, by id or place. */
function namer(ed: Editor): (id: string) => string {
  const known = elements(ed), byId = new Map((known?.els ?? []).flatMap((e) => (e.src ? [[e.id, e], [e.src, e]] : [[e.id, e]]) as [string, typeof e][]));
  return (id) => {
    const e = byId.get(id), text = e ? elementName(ed, e) : byRef(ed, id)?.label ?? id.split('/').pop()!;
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
}
/** One finding in words, for a message elsewhere (#724). */
export const layoutWords = (ed: Editor, f: Finding): string => headline(f, namer(ed));

/** What a click selects: of what the garden has in the way (of a door, a gate or a path), the thing to move. */
const target = (f: Finding): string => (/:(garden|gate:\d+)$/.test(f.key) ? f.ids[1] ?? f.ref : f.ref);

/** Goes to where a selection in the garden is, the plot view (main.ts's showInHouse). */
let goTo: ((s: Selection) => void) | undefined;

/** Mounts the check. Returns nothing: the House tab asks healthSection(), and the tab's button carries the count. */
export function mountLayoutHealth(ed: Editor, tab: HTMLElement, go?: (s: Selection) => void): void {
  goTo = go;
  const count = h('span', { class: 'health-count', hidden: '' });
  tab.append(count);
  const label = tab.textContent ?? '';
  let waiting = false;
  const show = () => {
    const n = current(ed).length;
    count.hidden = !n;
    count.textContent = String(n);
    if (n) tab.setAttribute('aria-label', `${label} · ${tn(n, '{n} thing worth a look', '{n} things worth a look')}`);
    else tab.removeAttribute('aria-label');
    document.querySelector('.house-health')?.replaceWith(healthSection(ed));
  };
  const look = () => {
    waiting = false;
    if (!due()) return;
    const house = docHouse(ed);
    if (!house) return;
    const at = { session: ed.session, base: ed.base! };
    try { found = { ...at, list: inspectHouse(house).findings }; } catch (e) { console.warn('the layout check failed:', e); found = { ...at, list: [] }; }
    show();
  };
  const due = () => !!ed.doc && !ed.dirty && ed.ready && !!ed.base && (found?.session !== ed.session || found.base !== ed.base);
  ed.on((what) => {
    if (what === 'doc') show();                           // another house, or something put on the ignore list
    if (what === 'selection' || waiting || !due()) return;
    waiting = true;
    if ('requestIdleCallback' in window) requestIdleCallback(look, { timeout: 4000 }); else setTimeout(look, 600);
  });
}

/** "Worth a look" on the House tab: each entry selects the thing; the cross leaves it out from now on. Empty: a hidden mark. */
export function healthSection(ed: Editor): HTMLElement {
  const list = current(ed);
  if (!list.length) return h('span', { class: 'house-health', hidden: '' });
  const name = namer(ed);
  const sec = h('section', { class: 'room-list house-checks house-health', 'aria-label': t('Worth a look') });
  sec.append(h('h4', {}, t('Worth a look · {n}', { n: list.length })), h('div', { class: 'sub' }, t('As the house was last saved.')));
  for (const f of list.slice(0, MOST)) {
    const go = h('button', { type: 'button', 'data-health': f.key }, h('span', {}, headline(f, name),
      h('small', {}, floorName(ed, f.floor) + (f.similar ? ` · ${t('and {n} more like it', { n: f.similar.count })}` : '')))) as HTMLButtonElement;
    if (lang === 'en') go.title = f.reason;
    go.onclick = () => {
      const s = byRef(ed, target(f)) ?? ed.selectionFrom({ uid: f.uids?.[0] ?? f.ref }) ?? (f.place ? ed.selectionFrom({ src: f.place }) : null);
      if (!s) ed.toast(t('That is no longer in the house.')); else if (s.path[0] === 'site' && goTo) goTo(s); else ed.select(s);
    };
    const off = h('button', { type: 'button', class: 'health-off', title: t('Leave this out from now on'), 'aria-label': t('Leave this out from now on') }, '×') as HTMLButtonElement;
    off.onclick = () => { ed.edit((d) => { applyCommands(d, [{ op: 'inspect.ignore', key: f.key } as EditCommand]); }); };
    sec.append(h('div', { class: 'health-row' }, go, off));
  }
  if (list.length > MOST) sec.append(h('div', { class: 'sub' }, t('and {n} more', { n: list.length - MOST })));
  return sec;
}
