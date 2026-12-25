// The keys written on the editor's fixed controls (#349): the tool rail's letters and the tooltips. All come
// from shortcuts.ts and are written again when a key is changed.
import { t } from './i18n.ts';
import { keyText, onKeysChanged, SHORTCUTS, tip } from './shortcuts.ts';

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
    const base = b.title.replace(/\s*\([^)]*\)\s*$/, '');
    titled.push([b, () => tip(base, s.id)]);
    const k = b.querySelector<HTMLElement>('.k');
    if (k) rail.push([k, s.id]);
  }
  for (const [selector, id] of [['#camera-back', 'view-back'], ['#camera-forward', 'view-forward'], ['#look-back', 'look:back'],
    ['#look-forward', 'look:forward'], ['#help-button', 'help'], ['#xray', 'xray']] as const) add(selector, (own) => tip(own, id));
  add('#frame', () => {
    const fit = keyText('fit-selection');
    return [tip(t('Fit the floor'), 'fit') + '.', ...(fit ? [t('{key} fits the selection.', { key: fit })] : []), t('Home fits the whole house.')].join(' ');
  });
  const own = titled.map(([b]) => b.title);
  const write = () => {
    titled.forEach(([b, title], i) => { b.title = title(own[i]!); });
    for (const [k, id] of rail) {
      const text = keyText(id);
      k.textContent = text;
      k.hidden = !text || text.length > 3;           // a chord would lie over the icon: the tooltip has it
    }
  };
  write();
  onKeysChanged(write);
}
