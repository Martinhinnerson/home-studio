// What the Paint tool tells the person (#723): the plan draws no floor or wall colours, so a message names what was
// painted with what, with Undo; furniture shows its own colour in the plan on the screen (plan-items.ts).
import type { House, Item } from '../core/spec.ts';
import { Materials } from '../geom/materials.ts';
import { CATALOGUE } from './catalogue.ts';
import type { Editor } from './editor.ts';
import { msg, t } from './i18n.ts';

const FACES: Record<string, [part: string, whole: string]> = {
  n: [msg('Painted the wall’s north face in {room} with {material}'), msg('Painted the wall’s whole north face with {material}')],
  s: [msg('Painted the wall’s south face in {room} with {material}'), msg('Painted the wall’s whole south face with {material}')],
  e: [msg('Painted the wall’s east face in {room} with {material}'), msg('Painted the wall’s whole east face with {material}')],
  w: [msg('Painted the wall’s west face in {room} with {material}'), msg('Painted the wall’s whole west face with {material}')],
};

/** "Painted the wall's north face in Kitchen with Sage": `room` is what the painted part looks into, if anything. */
export function wallWords(side: string, whole: boolean, room: string | null, material: string, outer = false): string {
  const words = FACES[side];
  if (!whole && room) return words ? t(words[0], { room, material }) : t('Painted the wall in {room} with {material}', { room, material });
  if (whole && words) return t(words[1], { material });
  return whole ? t('Painted the wall’s whole face with {material}', { material }) : outer ? t('Painted the outside of the wall with {material}', { material }) : t('Painted the wall with {material}', { material });
}
export const floorWords = (room: string, material: string): string => t('Painted the floor in {room} with {material}', { room, material });
export const ceilingWords = (room: string, material: string): string => t('Painted the ceiling in {room} with {material}', { room, material });
export const itemWords = (item: Pick<Item, 'type'> & { name?: unknown }, material: string): string => {
  const kind = CATALOGUE.find((e) => e.type === item.type)?.name;
  return t('Painted {name} with {material}', { name: String(item.name ?? (kind ? t(kind) : item.type)), material });
};

/** "Undo" for the step just made. It takes back that step only: once something newer is on top it says so. */
export function undoStep(ed: Editor): { label: string; run: () => void } {
  const step = ed.history.top;
  return { label: t('Undo'), run: () => { if (ed.history.top === step) ed.undo(); else ed.toast(t('Something else has changed since. Use Undo at the top.')); } };
}

/** The colour the screen's plan tints a piece of furniture with: the item's own material; undefined when it has none. */
export function itemTint(house: House): (it: Item) => string | undefined {
  const materials = new Materials(house.materials, true);
  return (it) => (typeof it.material === 'string' && it.material && materials.has(it.material) ? materials.get(it.material).color : undefined);
}
