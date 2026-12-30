// "Automation with this…" (#286): whether offering it makes sense for the selection. What the
// draft starts from (automation-from.ts) comes with Live (#985).
import { modelFromHouse } from '../core/home-graph-model.ts';
import type { Editor, Selection } from './editor.ts';
import { graphId } from './related-rows.ts';
import { docHouse } from './tool-roof.ts';

export const node = (ed: Editor, s: Selection) => {
  const house = docHouse(ed);
  if (!house) return undefined;
  try {
    const model = modelFromHouse(house, ed.raw, ''), id = graphId(model, s);
    return model.nodes.find((n) => n.id === id);
  } catch { return undefined; }                          // a house with an error in it
};

/** Lamps, sensors, devices, doors, windows and rooms, linked or not (an unlinked one gets the reason); of the rest what is linked. */
export function automatable(ed: Editor, s: Selection): boolean {
  if (s.kind === 'wall' || s.kind === 'roof') return false;
  const n = node(ed, s);
  return !!n && (n.kind === 'room' || n.kind === 'opening' && n.type !== 'open' || n.type === 'lamp' || n.type === 'motion' || n.type === 'device' || !!n.entities?.some((e) => !e.role));
}
