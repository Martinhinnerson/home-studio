// While a house being tried is dragged or turned on the site plan (#748), its size, distances and the limits are shown
// beside the drawing as they would be where it is now.
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { siteBuildings } from './site-building.ts';
import { houseFigures, triedLimits } from './tryout-figures.ts';
import { spots } from './tryout-panel.ts';

export function mountTryDrag(ed: Editor): void {
  let box: HTMLElement | null = null, next: EditCommand | null = null, frame = 0;
  const hide = () => { if (frame) cancelAnimationFrame(frame); frame = 0; next = null; box?.remove(); box = null; };
  const draw = () => {
    frame = 0;
    const c = next as (EditCommand & { building?: string }) | null;
    if (!c?.building || !ed.doc) return;
    try {
      const doc = ed.doc.clone();
      applyCommands(doc, [c]);
      const house = doc.house({ dir: '.' }), names = spots(ed).map((s) => s.name).filter((n) => house.floors.some((f) => f.building === n));
      const figures = houseFigures(house, c.building);
      if (!figures) return;
      if (!box) document.getElementById('viewport')!.append(box = h('div', { id: 'try-live', class: 'design-figures' }));
      const limits = triedLimits(house, names, c.building);
      box.replaceChildren(h('strong', {}, c.building), figures, ...(limits ? [limits] : []));
    } catch { /* refused there: the last place that was allowed stays */ }
  };
  siteBuildings(ed).onTrial = (command) => {
    const building = (command as { building?: string } | null)?.building;
    if (!command || !building || !spots(ed).some((s) => s.name === building)) return hide();
    next = command;
    frame ||= requestAnimationFrame(draw);
  };
}
