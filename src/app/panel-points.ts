// The points of a selected garden thing in Properties (#848), and turning it (#850): for garden features, ramps, contour
// lines and pads alike. What they do is in tool-site.ts, behind point-edit.ts.
import { numberField } from './controls.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import type { SiteUi } from './panel-site.ts';
import { onPointChosen, pointEdit } from './point-edit.ts';

/** #848, #850: the points of what is selected (a garden feature, a ramp, a contour line or pad) and turning it: what the
 *  handles on the drawing do, by buttons and a field, so it needs neither a modifier key nor a steady hand. */
export function pointRows(ui: SiteUi): HTMLElement[] {
  const ed = ui.ed, edit = pointEdit(ed), now = edit?.points();
  if (!edit || !now) return [];
  const button = (act: string, label: string, title: string, run: () => void) => {
    const b = h('button', { type: 'button', 'data-act': act, title }, label) as HTMLButtonElement;
    b.onclick = run;
    return b;
  };
  const count = h('span', { class: 'ro', 'data-point-count': '' });
  const remove = button('remove-point', t('Remove point'), t('Take the chosen point away (Delete)'), () => edit.remove());
  const add = button('add-point', t('Add point'), t('A new point in the middle of the edge after the chosen point, or of the longest edge'), () => edit.add());
  const show = () => {
    const p = edit.points();
    count.textContent = !p ? '' : p.chosen === null ? String(p.count) : t('{n} of {count} chosen', { n: p.chosen + 1, count: p.count });
    remove.disabled = !p || p.chosen === null || p.count <= p.min;
  };
  show();
  onPointChosen(ed, () => { if (!count.isConnected) return false; show(); });
  const rows = [ui.row(t('Points'), count, add, remove),
    h('div', { class: 'sub' }, t('On the drawing: click a point to choose it, then Delete removes it. Click a + to add a point there, or drag the + to move the edge.'))];
  if (edit.turnable()) {
    const by = numberField({ unit: '°', id: 'turn-by', label: t('Turn by'), value: '', placeholder: '0',
      commit: (n) => { if (n && n % 360 && !edit.turn(n)) return { message: ed.refusal || t('the change was refused'), revert: true as const }; return undefined; } });
    by.input.title = t('Degrees, + anticlockwise, about its middle');
    rows.push(ui.row(t('Turn by'), h('span', { class: 'unit' }, by.input, h('i', {}, '°')), by.nodes[by.nodes.length - 1]!,
      button('turn-90', '90°', t('Turn 90°') + ' (R)', () => edit.turn(90)), button('turn-back-90', '−90°', t('Turn −90°'), () => edit.turn(-90))));
  }
  return rows;
}
