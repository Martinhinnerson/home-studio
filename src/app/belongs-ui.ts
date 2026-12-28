// "Belongs to" (#857): the choice on a garden thing and a garden feature, and the offer when a new one is drawn or
// placed against a building's wall. What is chosen goes with the building when it is moved, copied or saved.
import { againstBuilding } from '../core/belongs-against.ts';
import { buildingNamesOf, HOUSE } from '../core/belongs.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';
import { hasMyHouses } from './my-houses.ts';
import { h } from './panel.ts';

const label = (b: string) => (b === HOUSE ? t('The house') : b);

/** Write what a feature or a garden thing belongs to (null: nothing), one step of undo. */
function write(ed: Editor, uid: string, building: string | null): void {
  const i = ed.doc?.house().site.features?.findIndex((f) => f.uid === uid) ?? -1;
  const command = i >= 0 ? { op: 'feature.set', feature: `site.features[${i}]`, building } : { op: 'item.set', id: uid, building };
  ed.edit((d) => { applyCommands(d, [command as unknown as EditCommand]); });
}

/** The row in the inspector; null for what is not a garden thing or feature. */
export function belongsSection(ed: Editor, s: Selection): HTMLElement | null {
  const [site, list, i] = s.path;
  if (s.path.length !== 3 || site !== 'site' || (list !== 'features' && list !== 'outdoor') || !ed.doc) return null;
  const raw = ed.doc.raw() as any, entry = raw.site?.[list]?.[i as number];
  const uid = list === 'outdoor' ? s.uid : ed.doc.house().site.features?.[i as number]?.uid;
  if (!entry || !uid) return null;
  const value = typeof entry.building === 'string' ? entry.building : '';
  const choices = [HOUSE, ...buildingNamesOf(raw)];
  const select = h('select', { 'data-belongs': '', 'aria-label': t('Belongs to') },
    h('option', { value: '' }, t('None')), ...choices.map((b) => h('option', { value: b }, label(b))),
    ...(value && !choices.includes(value) ? [h('option', { value }, value)] : [])) as HTMLSelectElement;
  select.value = value;
  select.onchange = () => write(ed, uid, select.value || null);
  return h('div', { class: 'sec' }, h('div', { class: 'f' }, h('label', {}, t('Belongs to')), select),
    h('div', { class: 'sub' }, t('It goes with the building when that is moved, turned, copied or saved to My houses.')));
}

/** After something new was drawn or placed outdoors: offer to mark it when it stands against a building's wall. */
export function offerBelongs(ed: Editor, uid: string): void {
  let b: string | null = null;
  try { const house = ed.doc?.house(); b = house ? againstBuilding(house, uid) : null; } catch { return; }
  // the house itself is never moved or copied: it matters only where houses are saved
  if (!b || (b === HOUSE && !hasMyHouses())) return;
  ed.toast(b === HOUSE ? t('It stands against a wall of the house. Should it go with the house when that is saved to My houses?')
    : t('It stands against a wall of {name}. Should it go with it when that is moved or copied?', { name: b }),
    { label: b === HOUSE ? t('Belongs to the house') : t('Belongs to {name}', { name: b }), run: () => write(ed, uid, b) });
}
