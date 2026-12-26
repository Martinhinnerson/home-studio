// The houses on the plot (#746) and those being tried there (#748), wired to the editor in one place (main.ts).
import type { Editor } from './editor.ts';
import { mountHouses, type HousesHost } from './houses-panel.ts';
import { hasMyHouses, keepHouse, loadMyHouses } from './my-houses.ts';
import { mountTryDrag } from './tryout-drag.ts';
import { tryHouse } from './tryout-panel.ts';
import { mountBack } from './back-to-plot.ts';

export function mountPlotHouses(ed: Editor, o: Omit<HousesHost, 'tryHouse' | 'keep'>): void {
  const host: HousesHost = { ...o, tryHouse: () => tryHouse(ed), keep: null };
  mountHouses(ed, host);
  mountTryDrag(ed);
  mountBack(ed, o.setSite);
  void loadMyHouses(() => {
    host.keep = hasMyHouses() ? (b) => void keepHouse(ed, ed.fileDoc!.toString(), b, b ?? String(ed.raw?.house ?? ''), o.redraw) : null;
    o.redraw();
  });
}
