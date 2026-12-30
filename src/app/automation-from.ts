// "Automation with this…" (#286): which model id the selection is for a draft.
import { modelIndex } from '../core/automation-draft.ts';
import { node } from './automation-start.ts';
import { catalogue, startFrom } from './automation-try.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';
import { docHouse } from './tool-roof.ts';

/** The selection's model id, when a draft can start from it; else why not. */
export function automationStart(ed: Editor, s: Selection | null): string | { why: string } {
  const n = s && node(ed, s);
  if (!n) return { why: t('Select a lamp, a sensor, a door or a room first') };
  const ix = modelIndex(docHouse(ed)!, ed.raw), got = startFrom(ix, catalogue(ix), n.id);
  return 'why' in got ? got : n.id;
}
