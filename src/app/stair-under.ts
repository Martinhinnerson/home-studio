// "Under the steps: open, closed, solid" (#893): one row in Properties for one stair or several, and in Search. In the
// file it is the stair's `under`: none, a depth in metres, or solid. One change is one undo step.
import type { Stair } from '../core/spec.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { componentFields } from './component-logic.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';

export type Under = 'open' | 'closed' | 'solid';
/** How thick closed steps are to begin with, in metres; another depth in the file is kept. */
export const CLOSED = 0.2;

export const underLabels = (): [Under, string][] => [['open', t('Open|under steps')], ['closed', t('Closed|under steps')], ['solid', t('Solid|under steps')]];
export const underOf = (under: Stair['under'] | null): Under => (under == null ? 'open' : under === 'solid' ? 'solid' : 'closed');

interface Held { src: string; now: Under; fixed: boolean }

/** The selected stairs; none when something else is selected too. `fixed`: its component gives it something under the steps. */
function held(ed: Editor, all: Selection[]): Held[] {
  if (!all.length || !all.every((s) => s.kind === 'stair' && s.src)) return [];
  return all.map((s) => {
    const own = ed.doc!.get(s.path) as any, from = componentFields(ed.raw, own, 'stair').find((c) => c.key === 'under');
    return { src: s.src!, now: underOf(own?.under ?? (from as { value?: Stair['under'] } | undefined)?.value), fixed: !!from };
  });
}

/** The commands that give each of the stairs `to`; those that have it already are left as they are. */
export const underCommands = (stairs: { src: string; now: Under }[], to: Under): EditCommand[] => stairs.filter((s) => s.now !== to)
  .map((s) => ({ op: 'stair.set', stair: s.src, under: to === 'open' ? null : to === 'closed' ? CLOSED : 'solid' }) as unknown as EditCommand);

function setUnder(ed: Editor, stairs: Held[], to: Under): void {
  const commands = underCommands(stairs, to);
  if (commands.length) ed.edit((d) => { applyCommands(d, commands); });
}

/** The row for the selected stairs; null when they are not all stairs. */
export function underRow(ed: Editor, all: Selection[], row: (label: string, ...controls: (Node | string)[]) => HTMLElement): HTMLElement | null {
  const stairs = held(ed, all);
  if (!stairs.length) return null;
  const el = document.createElement('select'), mixed = stairs.some((s) => s.now !== stairs[0]!.now);
  el.id = 'stair-under';
  if (mixed) el.append(Object.assign(new Option(t('Mixed'), ''), { disabled: true }));
  // open would only bring back what the component has there
  el.append(...underLabels().filter(([v]) => v !== 'open' || !stairs.some((s) => s.fixed)).map(([v, label]) => new Option(label, v)));
  el.value = mixed ? '' : stairs[0]!.now;
  el.onchange = () => setUnder(ed, stairs, el.value as Under);
  return row(t('Under the steps'), el);
}

/** The same three choices for Search. */
export function underActions(ed: Editor): { id: string; label: string; reason: string; run(): void }[] {
  const stairs = ed.doc ? held(ed, ed.selected) : [];
  return underLabels().map(([v, label]) => ({ id: `under:${v}`, label: t('Under the steps: {n}', { n: label }),
    reason: !stairs.length ? t('Select a stair first') : stairs.every((s) => s.now === v) ? t('It is like that already') : v === 'open' && stairs.some((s) => s.fixed) ? t('Its component has something under the steps') : '',
    run: () => setUnder(ed, stairs, v) }));
}
