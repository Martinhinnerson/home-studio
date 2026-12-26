// The keys written on the editor's fixed controls (#349): the tool rail's letters and the tooltips. All come
// from shortcuts.ts and are written again when a key is changed.
import { t } from './i18n.ts';
import { combosOf, keyText, onKeysChanged, SHORTCUTS, tip, written } from './shortcuts.ts';

export function mountKeyLabels(): void {
  const titled: [HTMLElement, (own: string) => string][] = [];
  const add = (selector: string, title: (own: string) => string) => {
    const b = document.querySelector<HTMLElement>(selector);
    if (b) titled.push([b, title]);
  };
  const rail: [HTMLElement, string][] = [];
  for (const b of document.querySelectorAll<HTMLButtonElement>('#tools [data-tool]')) {
    const s = SHORTCUTS.find((x) => x.id === 'tool:' + b.dataset.tool || x.id === b.dataset.tool);
    if (!s) continue;
    const base = b.title;
    titled.push([b, () => tip(base, s.id)]);
    const k = document.createElement('span');
    k.className = 'k';
    b.append(k);
    rail.push([k, s.id]);
  }
  // the File menu's keys and the top bar's tooltips (#575); `n` is the half of a shared row
  for (const [selector, id, n] of [['#save', 'save', 0], ['#undo', 'undo', 0], ['#redo', 'undo', 1], ['#find-button', 'find', 0]] as const) add(selector, (own) => tip(own, id, n));
  const aria = written('Mod') === '⌘' ? 'Meta' : 'Control';
  const search = document.querySelector<HTMLElement>('#find-button');      // the field shows its key too (#752)
  if (search) { search.querySelector('kbd')!.textContent = keyText('find'); search.setAttribute('aria-keyshortcuts', `${aria}+K`); }
  for (const hint of document.querySelectorAll<HTMLElement>('[data-shortcut]')) {
    const [id, n] = hint.dataset.shortcut!.split(':') as [string, string?];
    const spec = { open: ['O'], save: ['S', 'Shift+S'] }[id as 'open' | 'save'][Number(n ?? 0)]!;
    hint.textContent = keyText(id).split(' · ')[Number(n ?? 0)] ?? '';
    hint.parentElement?.setAttribute('aria-keyshortcuts', `${aria}+${spec}`);
  }
  for (const [selector, id] of [['#camera-back', 'view-back'], ['#camera-forward', 'view-forward'], ['#look-back', 'look:back'],
    ['#look-forward', 'look:forward'], ['#help-button', 'help'], ['#xray', 'xray'], ['#whole', 'whole'], ['#site', 'surroundings']] as const) add(selector, (own) => tip(own, id));
  add('#frame', () => {
    const fit = keyText('fit-selection');
    return [tip(t('Fit the floor'), 'fit') + '.', ...(fit ? [t('{key} fits the selection.', { key: fit })] : []), t('Home fits the whole house.')].join(' ');
  });
  const own = titled.map(([b]) => b.title);
  const write = () => {
    titled.forEach(([b, title], i) => { b.title = title(own[i]!); });
    for (const [k, id] of rail) {
      const text = keyText(id);
      const c = combosOf(id)[0];
      k.textContent = text;
      k.hidden = !c || !!(c.mod || c.alt || c.shift) || text.length > 3;    // a chord would lie over the icon: the tooltip has it
    }
  };
  write();
  onKeysChanged(write);
}
