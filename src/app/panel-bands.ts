// "Tiles and bands" in a wall's Properties (#860): each face's bands with their material, heights above the floor
// and place along the wall. Every change is one wall.set of that face's finish, one undo step.
import { addBand, bandHeights, faceParts, newBand, removeBand, setBand, setBase, wallFaces, type Face } from './band-logic.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, type Refusal } from './controls.ts';
import { fieldUnit } from '../core/display-units.ts';
import { fmt } from './inspector.ts';
import { msg, t } from './i18n.ts';
import { h } from './panel.ts';
import type { PieceUi } from './panel-pieces.ts';
import type { Selection } from './editor.ts';

const FACES: Record<string, string> = { n: msg('North face'), s: msg('South face'), e: msg('East face'), w: msg('West face'), left: msg('Left face'), right: msg('Right face') };

export function bandSection(ui: PieceUi, s: Selection, v: any, height: number): HTMLElement {
  const sec = h('div', { class: 'sec', 'data-bands': '' }, h('h4', {}, t('Tiles and bands')));
  for (const { side, key, value } of wallFaces(v)) {
    const face = t(FACES[side]!), { base, bands } = faceParts(value);
    const put = (next: Face | null): Refusal | undefined =>
      editRefusal(ui.ed, ui.ed.edit((d) => { applyCommands(d, [{ op: 'wall.set', wall: s.src!, finish: { [key]: next } } as EditCommand]); }));
    const metres = (id: string, label: string, n: number | undefined, placeholder: string, apply: (n: number | null) => Refusal | undefined) => {
      const field = numberField({ unit: 'm', id, label, value: n === undefined ? '' : fmt(n), placeholder, min: 0,
        commit: (x) => (x === (n ?? null) ? undefined : apply(x)) });
      return ui.row(label, h('span', { class: 'unit' }, field.input, h('i', {}, fieldUnit())), field.nodes[field.nodes.length - 1]!);
    };
    if (bands.length) sec.append(ui.row(t('{face}, under the bands', { face }), ...ui.material(base, '', (m) => put(setBase(value, m)))));
    bands.forEach(({ at, band }, i) => {
      const id = `band-${side}-${i}`, set = (patch: Record<string, unknown>) => put(setBand(value, at, patch));
      const del = h('button', { type: 'button', 'data-band-remove': `${side}-${i}` }, t('Remove band')) as HTMLButtonElement;
      del.onclick = () => put(removeBand(value, at));
      sec.append(h('div', { 'data-band': `${side}-${i}` },
        h('h5', {}, t('{face}, band {n}', { face, n: i + 1 })),
        ui.row(t('Material'), ...ui.material(band.material, band.material, (m) => { if (m) set({ material: m }); })),
        metres(`${id}-from`, t('From height'), band.z?.[0], fmt(0), (n) => set({ z: bandHeights(band, 0, n, height) })),
        metres(`${id}-to`, t('To height'), band.z?.[1], fmt(height), (n) => set({ z: bandHeights(band, 1, n, height) })),
        metres(`${id}-offset`, t('From the start'), band.offset, fmt(0), (n) => set({ offset: n })),
        metres(`${id}-width`, t('Width'), band.width, t('to the end'), (n) => set({ width: n })),
        del));
    });
    const add = h('button', { type: 'button', 'data-band-add': side }, t('Add a band: {face}', { face })) as HTMLButtonElement;
    add.onclick = () => put(addBand(value, newBand(height)));
    sec.append(add);
  }
  return sec;
}
