// "Automation with this…" (#286): which model id the selection is for a draft, and whether offering it makes sense.
import { modelIndex } from '../core/automation-draft.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { catalogue, startFrom } from './automation-try.ts';
import type { Editor, Selection } from './editor.ts';
import { graphId } from './related-rows.ts';
import { docHouse } from './tool-roof.ts';
import { t } from './i18n.ts';

const node = (ed: Editor, s: Selection) => {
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

/** The selection's model id, when a draft can start from it; else why not. */
export function automationStart(ed: Editor): string | { why: string } {
  const n = ed.selection && node(ed, ed.selection);
  if (!n) return { why: t('Select a lamp, a sensor, a door or a room first') };
  const ix = modelIndex(docHouse(ed)!, ed.raw), got = startFrom(ix, catalogue(ix), n.id);
  return 'why' in got ? got : n.id;
}
