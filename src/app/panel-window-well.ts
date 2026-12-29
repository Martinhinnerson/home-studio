// "Window well" in the Properties of a window or door (#890): on or off and its measures. Offered where the ground outside
// is above the opening's lower edge, and always where there is one. Every change is one opening.set, so one undo step.
import { lenText } from '../core/display-units.ts';
import { openingSrc } from '../core/ops/window-well.ts';
import { WELL_DEFAULTS, WELL_LIMITS, type WellField } from '../core/window-well.ts';
import { buriedOpenings, type BuriedOpening } from '../geom/window-wells.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { fmt } from './inspector.ts';
import type { PieceUi } from './panel-pieces.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

const srcOf = (s: Selection) => `${s.wall}.openings[${s.index}]`;

/** The selected window or door when the ground outside covers its lower edge, else null. */
function buriedAt(ed: Editor, s: Selection): BuriedOpening | null {
  const src = srcOf(s);
  if (!ed.house) return null;
  return buriedOpenings(ed.house, { doors: true, wall: s.wall }).find((b) => openingSrc(ed.raw, b.wall, b.op) === src) ?? null;
}
/** Whether Properties shows the block: for the command in Search. */
export function offersWell(ed: Editor, s: Selection | undefined): boolean {
  const v = s?.kind === 'opening' ? ed.doc?.get(s.path) as { type?: string; window_well?: unknown } | undefined : undefined;
  return !!v && v.type !== 'open' && (!!v.window_well || !!buriedAt(ed, s!));
}

export function windowWellSection(ui: PieceUi, s: Selection, v: any): void {
  if (v.type === 'open') return;
  const { ed, row, seg } = ui, kind = v.type === 'door' ? 'door' : 'window', has = !!v.window_well;
  const buried = has ? null : buriedAt(ed, s);
  if (!has && !buried) return;
  const own: Record<string, any> = has && typeof v.window_well === 'object' ? v.window_well : {}, usual = WELL_DEFAULTS[kind];
  const send = (window_well: Record<string, unknown> | true | null) => {
    const done = ed.edit((d) => { applyCommands(d, [{ op: 'opening.set', opening: srcOf(s), window_well } as unknown as EditCommand]); });
    if (done) ed.select(ed.openingSel(s.wall!, s.index!));       // it stays selected, as with the opening's other rows
    return editRefusal(ed, done);
  };
  const num = (label: string, key: keyof typeof WELL_LIMITS & WellField) => row(label, ...numberField({
    id: `well-${key}`, label, unit: 'm', min: WELL_LIMITS[key][0], max: WELL_LIMITS[key][1], value: own[key], placeholder: fmt(usual[key]), commit: (n) => send({ [key]: n ?? null }) }).nodes);
  const onOff = (on: boolean, pick: (on: boolean) => void) => seg([['', t('Off')], ['on', t('On')]], on ? 'on' : '', (k) => pick(k === 'on'));
  const first = row(t('Window well'), onOff(has, (on) => { send(on ? true : null); }));
  first.dataset.windowWell = '';
  ui.add(t('Window well'), first,
    !!buried && h('small', { 'data-well-hint': '' }, t('The ground outside is {height} above its lower edge.', { height: lenText(buried.ground - buried.sill) })),
    has && num(t('Out from the wall'), 'depth'),
    has && num(t('Room at the sides'), 'sides'),
    has && num(kind === 'door' ? t('Floor below the threshold') : t('Floor below the sill'), 'below'),
    has && num(t('Edge above the ground'), 'rise'),
    has && num(t('Edge thickness'), 'thickness'),
    has && row(t('Edge material'), ...ui.material(typeof own.material === 'string' ? own.material : '', usual.material, (m) => { send({ material: m }); })),
    has && row(t('Grating'), onOff(!!own.grating, (on) => { send({ grating: on ? true : null }); })));
}
