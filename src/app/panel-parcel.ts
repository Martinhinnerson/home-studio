// The property line in House settings (#384, #868): its area, its sides, and what stands over it or
// inside a setback (the same check as `health`). The changes are made with the Property line tool.
import { showArea, showLength } from '../core/display-units.ts';
import { setbackGuide } from '../geom/setbacks.ts';
import type { Editor } from './editor.ts';
import { leaveHouseSettings, onThePlot } from './house-settings-ways.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import { bringInParcel } from './parcel-import.ts';
import { flags, parcelArea, sides } from './parcel-logic.ts';
import { parcelView } from './parcel-view.ts';
import { editSurveyPoints, surveySummary } from './survey-points.ts';
import { sideText } from './tool-parcel.ts';

export function parcelSection(ed: Editor): HTMLElement | null {
  const house = parcelView(ed).house;
  if (!house) return null;
  const parcel = house.site.parcel, box = h('div', { class: 'room-list' });
  const button = (text: string, act: string, run: () => void) => {
    const b = h('button', { 'data-parcel-act': act }, text) as HTMLButtonElement;
    b.onclick = run;
    return b;
  };
  const survey = () => [h('div', { class: 'sub', 'data-survey-summary': '' }, surveySummary(house.site.registration)),
    button(t('Survey points…'), 'points', () => { leaveHouseSettings(); editSurveyPoints(ed); })];
  if (!parcel) {
    box.append(h('div', { class: 'sub' }, t('Not drawn yet. It starts with no setback: the local rules decide how close to it you may build.')),
      button(t('Draw the property line'), 'edit', () => onThePlot(() => parcelView(ed).open(null))),
      button(t('Bring in from a file…'), 'import', () => onThePlot(() => bringInParcel(ed))), ...survey());
    return box;
  }
  const list = sides(house);
  box.append(h('div', { class: 'sub', 'data-parcel-area': '' }, t('Area {area}', { area: showArea(parcelArea(house), (a) => `${Math.round(a)} m²`) })));
  for (const side of list) {
    const b = button('', 'side', () => onThePlot(() => parcelView(ed).open({ kind: 'side', index: side.index })));
    b.append(h('span', {}, t('Side {n}', { n: side.index + 1 })), h('span', {}, sideText(side.length, side.setback)));
    box.append(b);
  }
  const bad = flags(house);
  for (const f of bad) {
    const who = f.building ?? String(ed.raw?.house ?? t('House'));
    box.append(h('div', { class: 'sub parcel-bad', 'data-parcel-status': '' }, f.over ? t('{what}: over the property line', { what: who })
      : t('{what}: {length} inside the setback', { what: who, length: showLength(f.short, (m) => `${m.toFixed(2)} m`) })));
  }
  if (!bad.length) box.append(h('div', { class: 'sub', 'data-parcel-status': '' }, list.some((s) => s.setback > 0) ? t('No building is over the line or inside a setback.') : t('No building is over the line.')));
  if (list.every((s) => !s.setback)) box.append(h('div', { class: 'sub' }, t('No setback is set. The local rules decide how close to the line you may build.')));
  else if (!setbackGuide(parcel)) box.append(h('div', { class: 'sub' }, t('The setbacks leave no room inside the line, so no inner line is drawn.')));
  box.append(button(t('Edit the property line'), 'edit', () => onThePlot(() => parcelView(ed).open(null))),
    button(t('Bring in from a file…'), 'import', () => onThePlot(() => bringInParcel(ed))), ...survey());
  return box;
}
