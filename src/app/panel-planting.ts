// The inspector for a planting (#448): which plants and how many of each, how close, the brush width, sizes; and
// the plantings in the Site level's overview. Every change is planting.set (one undo step each).

import { collapsible } from './panel-layout.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { SiteUi } from './panel-site.ts';
import type { Editor, Selection } from './editor.ts';
import { h } from './panel.ts';
import { textField } from './controls.ts';
import { SPECIES } from '../core/plantings.ts';
import { allPlants, houseNow, mixFields, mixName, plantingTitle, presetOf, PRESETS, SPECIES_LABELS, type Mix } from './planting-logic.ts';
import { t, tn } from './i18n.ts';

export function plantingSections(ui: SiteUi, s: Selection, v: any): boolean {
  const ed = ui.ed, i = s.path[2] as number;
  const house = houseNow(ed), g = house ? allPlants(house)[i] : undefined;
  if (!g) return false;
  const p = g.planting, id = p.id;
  const set = (fields: Record<string, unknown>) => void ed.edit((d) => { applyCommands(d, [{ op: 'planting.set', id, ...fields } as EditCommand]); });
  const num = (key: string, label: string, value: number | undefined, unit: string, min: number, max: number, commit: (x: number) => void, placeholder = '') =>
    ui.row(label, ...textField<number>({
      id: `planting-${key}`, label, value: value === undefined ? '' : String(value), placeholder,
      step: unit === 'm' ? 'm' : 'count', min, max,
      parse: (typed) => {
        const x = Number(typed.replace(',', '.'));
        return Number.isFinite(x) && x >= min && x <= max ? { ok: true, value: x } : { ok: false, message: t('A number from {min} to {max}', { min, max }) };
      },
      commit,
    }).nodes, unit);

  ui.add(t('Planting'),
    ui.row(t('Name'), ui.text([...s.path, 'name'], v.name, mixName(p.mix))),
    ui.row(t('Plants'), h('span', { class: 'ro', 'data-planting-count': '' }, tn(g.instances.length, '{n} plant', '{n} plants'))),
    g.left > 0 ? h('div', { class: 'sub' }, tn(g.left, '{n} place left out (house, paths, decks, water or other plants).', '{n} places left out (house, paths, decks, water or other plants).')) : null,
    g.warning ? h('div', { class: 'sub' }, t('Too many plants for one stroke, so they are spaced wider.')) : null);

  const now = presetOf(p.mix);
  const select = h('select', { id: 'planting-mix', 'aria-label': t('Mix') }) as HTMLSelectElement;
  select.append(...PRESETS.map((x) => new Option(t(x.label), x.id)), ...(now ? [] : [new Option(t('Own mix'), '')]));
  select.value = now?.id ?? '';
  select.onchange = () => { const x = PRESETS.find((q) => q.id === select.value); if (x) set(mixFields(x.mix)); };
  // each species' share: 0 leaves it out
  const share = (species: string) => p.mix.filter((m) => m.species === species).reduce((a, m) => a + m.weight, 0);
  const rows = Object.keys(SPECIES).map((species) => num(`share-${species}`, t(SPECIES_LABELS[species]!), share(species), '', 0, 1000, (x) => {
    const mix = Object.keys(SPECIES).map((k) => ({ species: k, weight: k === species ? x : share(k) })).filter((m) => m.weight > 0);
    if (mix.length) set(mixFields(mix)); else ed.toast(t('A planting keeps at least one kind of plant.'));
  }));
  const own = h('details', {}, h('summary', {}, t('Shares of each kind')), ...rows) as HTMLDetailsElement;
  collapsible(own, 'planting-shares', !now);
  ui.add(t('Mix'), ui.row(t('Plants'), select), own);

  ui.add(t('Layout'),
    num('density', t('Density'), Math.round(p.density * 100), '%', 0, 100, (x) => set({ density: x / 100 })),
    num('spacing', t('Spacing'), typeof v.spacing === 'number' ? v.spacing : undefined, 'm', 0.05, 100, (x) => set({ spacing: x }), String(p.spacing)),
    p.stroke ? num('width', t('Brush width'), p.stroke.width, 'm', 0.1, 100, (x) => set({ width: x })) : null,
    num('smallest', t('Smallest size'), Math.round(p.scale_range[0] * 100), '%', 10, Math.round(p.scale_range[1] * 100), (x) => set({ scale_range: [x / 100, p.scale_range[1]] })),
    num('largest', t('Largest size'), Math.round(p.scale_range[1] * 100), '%', Math.round(p.scale_range[0] * 100), 500, (x) => set({ scale_range: [p.scale_range[0], x / 100] })));

  const shuffle = h('button', { type: 'button', 'data-shuffle': '' }, t('Shuffle')) as HTMLButtonElement;
  shuffle.title = t('Grow the same planting another way');
  shuffle.onclick = () => set({ seed: p.seed + 1 });
  const changed = Object.keys(p.overrides).length;
  const restore = h('button', { type: 'button', 'data-restore': '' }, t('Bring back erased plants')) as HTMLButtonElement;
  restore.onclick = () => void ed.edit((d) => d.remove([...s.path, 'overrides']));
  ui.add(t('Actions'), h('div', { class: 'actions' }, shuffle, changed ? restore : ''),
    changed > 0 ? h('div', { class: 'sub' }, t('Erased plants are remembered by their place, so changing the mix or spacing can move the gaps.')) : null);
  return true;
}

/** The plantings in the Site level's overview. */
export function plantingList(ed: Editor): HTMLElement | null {
  const house = houseNow(ed);
  if (!house?.site.plantings?.length) return null;
  const list = h('section', { class: 'room-list', 'aria-label': t('Plantings') });
  list.append(h('h4', {}, t('Plantings') + ' · ' + house.site.plantings.length));
  allPlants(house).forEach((g, i) => {
    const b = h('button', { 'data-planting': g.planting.id }) as HTMLButtonElement;
    b.onclick = () => ed.select(ed.plantingSel(i));
    b.append(h('span', {}, plantingTitle(g.planting)), h('span', {}, tn(g.instances.length, '{n} plant', '{n} plants')));
    list.append(b);
  });
  return list;
}
