// Window frames, skirting and door frames have one colour for the whole house: the material `frame` or `trim` (#1009).
// A click on one with Paint offers to change it there, after a question. The house's own material of that id is changed,
// or made when the house has none. One undo step. Fetched with the first such click.
import { materialUses } from '../core/ops/material.ts';
import { LIBRARY, Materials } from '../geom/materials.ts';
import { askConfirm } from './ask-dialog.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { materialName } from './inherited-field.ts';
import { builtInName } from './material-names.ts';
import { undoStep } from './paint-shown.ts';
import type { WholeHouse } from './paint-target.ts';
import { t, tn } from './i18n.ts';

/** The commands that give the house's `id` this look; '' is back to the usual one. Its name and roughness stay with a
 *  plain colour. Nothing when it looks like that already. */
export function houseColourCommands(raw: any, id: WholeHouse['house'], material: string): EditCommand[] {
  const own = raw?.materials?.[id], mats = new Materials(raw?.materials ?? {}, true), now = mats.get(id);
  if (!material) {
    if (!own) return [];
    if (!materialUses(raw, id).length) return [{ op: 'material.delete', id } as EditCommand];
  }
  if (material === id) return [];
  const m = material ? mats.get(material) : null, plain = material.startsWith('#'), paint = material ? raw?.materials?.[material]?.paint : undefined;
  const look = { color: m?.color ?? LIBRARY[id]![1], pattern: m?.extras.pattern ?? null, scale: m?.extras.scale ?? null, paint: paint ?? null };
  if (m && plain && now.color === look.color && !now.extras.pattern) return [];
  const rest = plain ? {} : { rough: m?.rough ?? null, metal: m?.metal || null };
  const fields = Object.fromEntries(Object.entries({ ...look, ...rest }).filter(([k, v]) => v !== null || own?.[k] !== undefined));
  if (own) return [{ op: 'material.set', id, ...fields, ...(own.like !== undefined ? { like: null } : {}) } as EditCommand];
  return [{ op: 'material.add', id, name: builtInName(id) ?? LIBRARY[id]![0], ...fields } as EditCommand];
}

/** Ask, and do it. True when the house was changed. */
export async function offerHouseColour(ed: Editor, to: WholeHouse, material: string): Promise<boolean> {
  const { raw } = ed, commands = houseColourCommands(raw, to.house, material), was = ed.doc!.toString();
  if (!commands.length) { ed.toast(material ? t('They have that colour already.') : t('They have their original colour.')); return false; }
  const name = material ? materialName(raw, material) : t('Original|colour'), more = materialUses(raw, to.house).length;
  const title = to.house === 'frame' ? t('Change the colour of all window frames?') : t('Change the colour of all skirting and door frames?');
  const text = t('They have one colour in the whole house. The new one is {material}.', { material: name })
    + (more ? ' ' + tn(more, '{n} other place in the house has the same material and changes too.', '{n} other places in the house have the same material and change too.') : '');
  if (!await askConfirm(title, text, t('Change all')) || ed.doc?.toString() !== was) return false;
  if (!ed.edit((d) => { applyCommands(d, commands); })) return false;
  ed.toast(to.house === 'frame' ? t('Painted all window frames') : t('Painted all skirting and door frames'), undoStep(ed));
  return true;
}
