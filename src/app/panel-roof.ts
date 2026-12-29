// What Properties shows of a selected roof beside its shape (tool-roof.ts roofSection), #858: **Look** (the covering,
// the gables, the boards along the eaves and the gables, the gutters). Each change is one roof.set and one undo step.
import { roofInfo } from '../core/ops/roof.ts';
import { PARAPET } from '../core/normalize.ts';
import { rawRoofs, roofPart, roofRef } from '../core/roof-level.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import type { PieceUi } from './panel-pieces.ts';
import { docHouse, roofOfSelection } from './tool-roof.ts';

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The Look section of a whole roof (a dormer or roof window has none of its own). */
export function roofLook(ui: PieceUi, s: Selection): void {
  const ed = ui.ed, at = roofOfSelection(s), house = docHouse(ed), roof = at && house?.site.roofs[at.i];
  if (!at || !house || !roof || roofPart(s.path)) return;
  const raw = rawRoofs(ed.raw)[at.i] ?? {}, ref = roofRef(house, at.i);
  const set = (f: Record<string, unknown>) => { if (!ed.edit((d) => { applyCommands(d, [{ op: 'roof.set', roof: ref, ...f } as EditCommand]); })) ed.toast(ed.refusal); };
  const mat = (label: string, key: 'material' | 'gables' | 'fascia' | 'barge' | 'gutters', otherwise: string) =>
    ui.row(label, ...ui.material(text(raw[key]), otherwise, (m) => set({ [key]: m })));
  const floor = house.floors.find((f) => f.id === roofInfo(house, at.i)?.floor), pitched = roof.type === 'gable' || roof.type === 'gambrel' || roof.type === 'half-hip' || roof.type === 'shed';
  const has = roof.gutters !== null;
  const box = h('input', { type: 'checkbox', id: 'roof-gutters' }) as HTMLInputElement;
  box.checked = has;
  box.onchange = () => set({ gutters: box.checked ? null : false });
  ui.add(t('Look'),
    mat(t('Covering|roof'), 'material', 'roof_tiles'),
    !!roof.parapet && ui.row(t('Capping'), ...ui.material(text(raw.parapet?.cap), PARAPET.cap, (m) => set({ parapet: { cap: m || null } }))),
    pitched && mat(t('Gables'), 'gables', floor?.facade || 'brick'),
    roof.type !== 'flat' && mat(t('Fascia'), 'fascia', has ? roof.gutters ?? 'roof_metal' : t('none')),
    pitched && mat(t('Barge boards'), 'barge', t('none')),
    roof.type !== 'flat' && h('label', { class: 'check' }, box, ' ' + t('Gutters and downpipes')),
    roof.type !== 'flat' && has && mat(t('Gutters'), 'gutters', 'roof_metal'));
}
