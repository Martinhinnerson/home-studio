// Choosing coordinate systems, and saying what is done with them, in the survey points', the property line's and the
// ground heights' dialogs (#674). Nothing is converted unless both systems are known, and a hint is only ever said.
import { inDegrees, sameSystem, systemName, systemOf, SYSTEMS } from '../io/crs.ts';
import { conversion, type Registration, type SystemHint } from '../io/registration.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';

const label = (id: string): string => (inDegrees(systemOf(id)) ? t('Latitude and longitude ({system})', { system: systemName(id) }) : systemName(id));

/** A list of the systems under a first choice of none. `degrees`: latitude and longitude are among them. */
export function systemSelect(id: string, none: string, value: string, degrees: boolean): HTMLSelectElement {
  const select = h('select', { id }, h('option', { value: '' }, none)) as HTMLSelectElement;
  const listed = SYSTEMS.filter((s) => degrees || s.tm), other = value && !listed.some((s) => s.id === value) ? [value] : [];
  for (const s of [...listed.map((x) => x.id), ...other]) select.append(h('option', { value: s }, label(s)));
  select.value = value;
  return select;
}

/** The system of a file, as it is chosen in its dialog: '' is that of the survey points. */
export interface FileSystem { field: HTMLElement; select: HTMLSelectElement }
/** The choice for a file, set to what the file names; null when the survey points do not say theirs. `was`: the
 *  person's own choice, before the survey points were changed. */
export function fileSystem(id: string, reg: Registration | null, named: string | undefined, was?: string): FileSystem | null {
  const points = systemOf(reg?.crs), file = systemOf(named);
  if (!points) return null;
  const value = was ?? (file && !sameSystem(file, points) ? file.id : '');
  const select = systemSelect(id, t('The same as the survey points ({system})', { system: points.name }), value, true);
  return { select, field: h('label', {}, t('Coordinate system of the file'), select) };
}

/** What is done with the file's coordinates, once it is placed. */
export function systemWords(reg: Registration, from: string, named: string | undefined): { text: string; alert?: boolean }[] {
  const points = systemOf(reg.crs), file = systemOf(named), c = conversion(reg, from);
  const says = named ? t('The file says {system}.', { system: file ? `${file.name} (${file.id})` : named }) : '';
  if (!points) return [{ text: [says, choose(reg)].filter(Boolean).join(' ') }];
  if (c) {
    const out: { text: string; alert?: boolean }[] = [{ text: t('Converted from {file} to {points}, which the survey points are in.', { file: label(c.from), points: points.name })
      + (file && sameSystem(file, systemOf(c.from)!) ? '' : says && ` ${says}`) }];
    if (/WGS 84/.test(systemName(c.from))) out.push({ text: t('Positions in WGS 84 can lie up to a metre off.') });
    return out;
  }
  if (named && !file) return [{ text: `${says} ${t('That system cannot be converted here. The file is taken to be in {points}, as the survey points are.', { points: points.name })}`, alert: true }];
  if (file && !sameSystem(file, points)) return [{ text: `${says} ${t('It is taken to be in {points}, as the survey points are, because you chose so.', { points: points.name })}`, alert: true }];
  return [{ text: file ? t('The file and the survey points are both in {points}.', { points: points.name })
    : t('The file does not say which coordinate system it is in. It is taken to be in {points}, as the survey points are. If it is in another, choose it above.', { points: points.name }) }];
}
const sayYours = (reg: Registration) => (reg.crs ? t('The survey points are in {system}, which cannot be converted here: the file must be in the same coordinate system.', { system: reg.crs })
  : t('The file and the survey points must be in the same coordinate system. Nothing is converted, as the house does not say which one its points are in.'));
const choose = (reg: Registration) => (reg.crs ? sayYours(reg) : `${sayYours(reg)} ${t('Choose it under “Survey points”.')}`);

/** Why the file lands far away, and what would put it right. */
export function farWords(reg: Registration, hint: SystemHint | null): string {
  if (!hint) return t('Check the coordinate systems of the file and of the survey points, the unit, and that east comes before north.') + (systemOf(reg.crs) ? '' : ` ${choose(reg)}`);
  if (hint.kind === 'swapped') return t('It would land near the plot with east and north the other way round. Ask for the file with east first.');
  const system = label(hint.system), first = systemOf(reg.crs) ? '' : `${sayYours(reg)} `;
  return first + (hint.kind === 'file' ? t('It would land near the plot if the file is in {system}. If that is so, choose it above.', { system })
    : t('It would land near the plot if the survey points are in {system}. If they are, choose it under “Survey points”.', { system }));
}
export const degreeWords = (reg: Registration | null): string => (systemOf(reg?.crs) ? t('The file is in latitude and longitude. Choose that above as its coordinate system, and it is converted.') : '');
