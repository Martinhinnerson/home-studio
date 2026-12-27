// The heading over the tool rail's group that changes with the level, and the row from a floor to the garden's tools
// (#796): the rail said neither which tools it had nor that there are others. The heading is h2 and the group stays
// flat in the rail, so touch.css, landscape.css and tool-row.ts see the same buttons as before. The row is there
// twice: in the group, and in More where the phone keeps it (style.css shows one of them).
import { t } from './i18n.ts';

/** What the heading says for the level on screen. */
export const railHead = (site: boolean, roof: boolean): string => (site ? t('Plot') : roof ? t('Roof') : t('Floor'));

export function mountRail(state: () => { open: boolean; site: boolean; roof: boolean }, toPlot: () => void): () => void {
  const head = document.querySelector<HTMLElement>('#rail-head')!;
  const rows = [...document.querySelectorAll<HTMLButtonElement>('#tools .to-plot')];
  for (const row of rows) row.onclick = () => {
    toPlot();
    // the row is gone on the plot: the keyboard goes to the tools it led to
    const first = document.querySelector<HTMLButtonElement>('#tools [data-tool=building]:not(:disabled)') ?? document.querySelector<HTMLButtonElement>('#tools [data-tool=select]');
    first?.focus({ preventScroll: true });
  };
  return () => {
    const now = state();
    head.textContent = railHead(now.site, now.roof);
    for (const row of rows) row.disabled = !now.open;
  };
}
