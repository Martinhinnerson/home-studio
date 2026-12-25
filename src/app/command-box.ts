// The commands' part of the Ctrl/⌘+K box (#217, #330): matching commands, or with nothing typed the pinned, the recent
// and a few suggestions. A command that cannot run says why. Pins and the last commands run are kept in this browser
// by id; only a command that really ran moves in the list. The box itself and its keys: find.ts.
import { trackAsks } from './ask-dialog.ts';
import { pinned, ran, rank, readKept, type Kept } from './command-search.ts';
import type { Command } from './command-list.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

export interface CommandSource {
  ed: Editor;
  list: () => Command[];
  /** the box opened; `redraw` when something the list depends on has been looked up */
  opened: (redraw: () => void) => void;
}

const KEY = 'home-studio:commands';
const MIXED = 6;            // commands listed above the things found in the house
const SUGGESTED = 5;

let kept: Kept | null = null;                      // also here, so private mode works for the page
function read(): Kept {
  try { kept = readKept(localStorage.getItem(KEY)); } catch { kept ??= { pins: [], recent: [] }; }
  return kept!;
}
function write(next: Kept): void {
  kept = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* for this page only */ }
}

/** Run it, and remember it unless it was refused or the person said no (to a question it asked, #592). */
function run(ed: Editor, c: Command): void {
  const asks = trackAsks();
  ed.refusal = '';
  try {
    if (c.run() === false || ed.refusal) return;
  } finally { asks.stop(); }
  if (!asks.asked()) return write(ran(read(), c.id));
  void asks.allYes().then((yes) => { if (yes && !ed.refusal) write(ran(read(), c.id)); });
}

export function commandSection(source: CommandSource, query: string, only: boolean, box: { close: () => void; redraw: () => void }): { nodes: HTMLElement[]; count: number } {
  const list = source.list(), byId = new Map(list.map((c) => [c.id, c] as const)), store = read();
  const nodes: HTMLElement[] = [];
  let count = 0;

  const row = (c: Command, strong = false): HTMLElement => {
    const main = h('button', { type: 'button', class: 'cmd-row', 'data-command': c.id }) as HTMLButtonElement;
    main.append(h('span', { class: 'cmd-label' }, c.label), h('small', { class: 'cmd-group' }, c.group));
    if (c.key) main.append(h('kbd', {}, c.key));
    if (c.reason) {
      main.setAttribute('aria-disabled', 'true');              // still reached by the keyboard, so the reason can be read
      main.append(h('small', { class: 'cmd-why' }, c.reason));
    }
    if (strong) main.dataset.strong = '';
    main.onclick = () => {
      if (c.reason) return source.ed.toast(c.reason);
      box.close();
      run(source.ed, c);
    };
    const on = store.pins.includes(c.id), title = on ? t('Unpin {name}', { name: c.label }) : t('Pin {name}', { name: c.label });
    const pin = h('button', { type: 'button', class: 'cmd-pin', 'data-pin': c.id, 'aria-pressed': String(on), title, 'aria-label': title }, on ? '★' : '☆') as HTMLButtonElement;
    pin.onclick = () => {
      write(pinned(read(), c.id));
      box.redraw();
      document.querySelector<HTMLButtonElement>(`#find .cmd-pin[data-pin="${CSS.escape(c.id)}"]`)?.focus();
    };
    count++;
    return h('div', { class: 'cmd-item' }, main, pin);
  };
  const section = (title: string, items: HTMLElement[]) => {
    if (items.length) nodes.push(h('section', { class: 'cmd-list', role: 'group', 'aria-label': title }, h('h4', {}, title), ...items));
  };

  if (query) {
    const hits = rank(query, list, only);
    const shown = only ? hits : hits.slice(0, MIXED);
    section(t('Actions'), shown.map((x) => row(x.item, x.strong)));
    if (hits.length > shown.length) nodes.push(h('p', { class: 'find-note' }, t('{n} more commands: start with > to see them all.', { n: hits.length - shown.length })));
    return { nodes, count };
  }

  const known = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const pins = known(store.pins), recent = known(store.recent).filter((c) => !store.pins.includes(c.id));
  const listed = new Set([...pins, ...recent].map((c) => c.id));
  const ids = !source.ed.doc ? ['menu-new', 'open', 'lesson']
    : source.ed.selection ? list.filter((c) => c.group === t('Selection')).map((c) => c.id)
      : ['tool:walls', 'tool:rooms', 'tool:furniture', 'view:plan', 'view:floor', 'fit', 'missing', 'help'];
  const suggested = known(ids).filter((c) => !c.reason && !listed.has(c.id)).slice(0, SUGGESTED);
  section(t('Pinned'), pins.map((c) => row(c)));
  section(t('Recent'), recent.map((c) => row(c)));
  section(t('Suggestions'), suggested.map((c) => row(c)));
  if (only) {
    for (const c of suggested) listed.add(c.id);
    section(t('All commands'), list.filter((c) => !listed.has(c.id)).sort((a, b) => Number(!!a.reason) - Number(!!b.reason)).map((c) => row(c)));
  }
  return { nodes, count };
}
