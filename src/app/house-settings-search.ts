// The search field of the House settings window (#868): Ctrl/⌘+K's matching and words (command-search.ts), over the
// window's own sections and fields only. What it lists comes from tables: no page is built for it.
import { WORDS } from './command-list.ts';
import { SECTIONS } from './command-panels.ts';
import { rank } from './command-search.ts';
import { openFind } from './find.ts';
import { FIELDS, fieldName } from './house-settings-fields.ts';
import { CATEGORIES } from './house-settings-places.ts';
import { msg, t, tn } from './i18n.ts';
import { h } from './panel.ts';

/** Sections that Ctrl/⌘+K finds by another command: their names here, and whose words they go by. */
const OTHER: Record<string, { label: string; words: string }> = {
  files: { label: msg('Files the house uses'), words: 'menu-assets' },
  'design-rules': { label: msg('Design rules'), words: 'design-rules' },
  missing: { label: msg('Not linked'), words: 'missing' },
};
interface Row { label: string; words: string; place: string; section: string; field?: string }
let all: Row[] | null = null;
export function rows(): Row[] {
  return all ??= CATEGORIES.flatMap((c) => c.sections.flatMap((id): Row[] => {
    const own = OTHER[id], place = t(c.name);
    return [{ label: t(own?.label ?? SECTIONS.find((s) => s.id === id)!.label), words: WORDS[own?.words ?? id] ?? '', place, section: id },
      ...FIELDS.filter((f) => f.section === id).map((f) => ({ label: fieldName(f), words: f.words, place, section: id, field: f.find }))];
  }));
}
const MOST = 20;

export interface SettingsSearch {
  /** the field, for the window's head */
  input: HTMLInputElement;
  /** what it finds, shown in place of the page while something is typed */
  out: HTMLElement;
  clear: () => void;
}

/** `changed`: something is typed now, or nothing any more. `go`: to a row; `leave`: the window closes for Search. */
export function settingsSearch(o: { changed: (on: boolean) => void; go: (section: string, field?: string) => void; leave: () => void }): SettingsSearch {
  const input = h('input', { type: 'search', id: 'house-settings-search', autocomplete: 'off', spellcheck: 'false',
    placeholder: t('Search the house settings'), 'aria-label': t('Search the house settings'), 'aria-controls': 'house-settings-found' }) as HTMLInputElement;
  const out = h('div', { id: 'house-settings-found', class: 'settings-found', role: 'region', 'aria-label': t('Search the house settings') });
  const status = h('p', { class: 'sr-only', role: 'status' });
  const draw = () => {
    const typed = input.value.trim();
    o.changed(!!typed);
    if (!typed) { out.replaceChildren(); return; }
    const hits = rank(typed, rows()).slice(0, MOST);
    status.textContent = tn(hits.length, '{n} setting', '{n} settings');
    out.replaceChildren(status, ...(hits.length ? hits.map(({ item }) => {
      const b = h('button', { type: 'button', class: 'cmd-row', 'data-section': item.section, ...(item.field ? { 'data-field': item.field } : {}) },
        h('span', { class: 'cmd-label' }, item.label), h('small', { class: 'cmd-group' }, item.place)) as HTMLButtonElement;
      b.onclick = () => o.go(item.section, item.field);
      return b;
    }) : [h('p', { class: 'sub' }, t('No house setting has that name.'))]), everything);
  };
  const everything = h('button', { type: 'button', class: 'settings-everything' }, t('Search everything')) as HTMLButtonElement;
  everything.onclick = () => { const typed = input.value.trim(); o.leave(); openFind(typed); };
  const list = () => [...out.querySelectorAll<HTMLButtonElement>('button')];
  const keys = (e: KeyboardEvent) => {
    if (!input.value.trim() || e.isComposing) return;
    const all = list(), i = all.indexOf(e.target as HTMLButtonElement);
    if (e.key === 'Enter' && e.target === input) { e.preventDefault(); all[0]!.click(); return; }
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : null;
    if (to === null) return;
    e.preventDefault();
    if (to < 0) input.focus(); else all[Math.min(to, all.length - 1)]!.focus();
  };
  input.addEventListener('keydown', keys);
  out.addEventListener('keydown', keys);
  input.oninput = draw;
  return { input, out, clear: () => { if (input.value) { input.value = ''; draw(); } } };
}
