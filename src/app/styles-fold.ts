// Home styles in the House tab (#978): a fold at the end of Alternatives and designs, as a building's designs are in it. What is in it, the styles with their
// pictures and the code that puts one on the house, comes with import() when it is opened (styles-panel.ts), so that
// nothing of it reaches the first visit.
import { showHouseTab } from './alternatives-panel.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { collapsible } from './panel-layout.ts';
import { h } from './panel.ts';

export function stylesSection(ed: Editor): HTMLElement {
  const fold = collapsible(h('details', { class: 'house-more styles', 'data-house-more': 'styles' }) as HTMLDetailsElement, 'house:styles');
  fold.append(h('summary', { id: 'styles-heading' }, t('Home styles')));
  let filled = false;
  const fill = () => {
    if (filled) return;
    filled = true;
    const wait = h('p', { class: 'sub' }, t('Reading…'));
    fold.append(wait);
    import('./styles-panel.ts').then((m) => { wait.remove(); m.fillStyles(ed, fold); }, (e) => { wait.textContent = t('Could not read the styles: {n}', { n: (e as Error).message }); filled = false; });
  };
  if (fold.open) fill();
  fold.addEventListener('toggle', () => { if (fold.open) fill(); });
  return fold;
}

/** The command: the fold in the House tab, open and in view. */
export function openStyles(): void {
  showHouseTab();
  const alts = document.querySelector<HTMLDetailsElement>('#properties details.alts');
  if (alts && !alts.open) alts.querySelector<HTMLElement>(':scope > summary')?.click();
  const fold = document.querySelector<HTMLDetailsElement>('#properties details.styles');
  const summary = fold?.querySelector<HTMLElement>(':scope > summary');
  if (fold && summary && !fold.open) summary.click();
  summary?.focus({ preventScroll: true });
  fold?.scrollIntoView({ block: 'start' });
}
