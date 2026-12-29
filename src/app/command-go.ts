// A command that needs another level or view goes there first and says so (#751), instead of asking the person to.
// Nothing under way is interrupted: while something is being drawn or dragged, a command that would end it is refused.
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';

/** `drawn`: the drawn plan, not the rendered one (its layers are only there). */
export interface Needs { level?: 'floor' | 'site'; view?: 'plan' | 'floor'; drawn?: true }

export interface Going {
  ed: Editor;
  /** to the floor last shown (at the roof level: the one under it) */
  toFloor: () => void;
  setSite: () => void;
  setView: (mode: 'plan' | 'floor') => void;
}

type Shown = { site: boolean; roof: boolean; mode: string; drawing: boolean };
/** What of `needs` is not on screen now. */
export function missingFor(vp: Shown, needs: Needs): Needs {
  const out: Needs = {};
  if (needs.level === 'site' ? !vp.site : needs.level === 'floor' && (vp.site || vp.roof)) out.level = needs.level;
  if (needs.view && vp.mode !== needs.view) out.view = needs.view;
  if (needs.drawn && !vp.drawing) out.drawn = true;
  return out;
}
export const away = (vp: Shown, needs: Needs): boolean => Object.keys(missingFor(vp, needs)).length > 0;

/** Commands that leave a drawing or a drag under way alone: they only change what is seen around it. */
const HARMLESS = /^(zoom-in|zoom-out|fit|fit-house|grid|whole|auto-half-walls|property-line|lens|lens-normal|snap:.*|theme:.*|detail:.*|dark-canvas|drag-any|refuse-breaks|save-automatically|empty-drag:.*|ambient-occlusion|help)$/;
/** Whether running it now would end what is being drawn or dragged. */
export const interrupts = (id: string): boolean => !HARMLESS.test(id);

/** Go where `needs` says, then run, then say where that was. A message of the command's own is kept beside it. */
export function goAndRun(to: Going, needs: Needs, run: (went: boolean) => unknown): unknown {
  const { ed } = to, { vp } = ed, lack = missingFor(vp, needs), names: string[] = [];
  if (lack.level === 'site') { to.setSite(); names.push(t('Whole plot')); }
  else if (lack.level === 'floor') { to.toFloor(); names.push(vp.floors[vp.floor]?.name ?? t('Floor')); }
  if (lack.view) { to.setView(lack.view); names.push(lack.view === 'plan' ? t('Plan') : '3D'); }
  if (lack.drawn) { document.getElementById('drawing')?.click(); names.push(t('Drawn plan')); }
  if (!names.length) return run(false);
  if (away(vp, needs)) return false;                       // it could not go there; what stopped it has said why
  const said = t('Now showing {place}.', { place: names.join(' · ') }), el = document.getElementById('toast');
  ed.toast(said);
  const shown = el?.textContent, done = run(true);
  const own = el?.textContent ?? '';
  if (done !== false && !ed.refusal && own !== shown && !el?.querySelector('button')) ed.toast(`${said} ${own}`);
  return done;
}
