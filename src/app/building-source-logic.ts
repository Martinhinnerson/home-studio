// A placed building's link to its house file in the editor (#641), DOM-free: whether the file can be read and has
// changed since, and the words of the change building.refresh would make, for the dialog before it is applied.
import type { ReadFile } from '../io/contracts.ts';
import { textHash } from '../core/ops/building-import.ts';
import { sourceOfBuilding } from '../core/ops/building-refresh.ts';
import type { BuildingSource } from '../core/ops/building-import.ts';
import { t } from './i18n.ts';

export { sourceOfBuilding };

export type SourceState = { state: 'current' | 'changed'; text: string } | { state: 'unreadable' };

/** Reads the link's file through the house's own reader (files relative to the house file). */
export async function readSource(read: ReadFile | undefined, link: BuildingSource): Promise<SourceState> {
  if (!read || !/\.ya?ml$/i.test(link.file)) return { state: 'unreadable' };
  try {
    const text = new TextDecoder().decode(await read(link.file));
    return { state: textHash(text) === link.hash ? 'current' : 'changed', text };
  } catch { return { state: 'unreadable' }; }
}

const name = (key: string) => key.endsWith('/floor') ? key.slice(0, -'/floor'.length) : key.split('/').pop()!;
const few = (keys: readonly string[], n = 12) => { const l = [...new Set(keys.map(name))]; return l.length > n ? `${l.slice(0, n).join(', ')} …` : l.join(', '); };

/** The paragraphs of the dialog for building.refresh's change. */
export function refreshSummary(c: Record<string, any>): string[] {
  const out: string[] = [];
  const add: string[] = c.added ?? [], rem: string[] = c.removed ?? [], chg: string[] = c.changed ?? [];
  if (!add.length && !rem.length && !chg.length) out.push(t('Nothing in the file differs from the building here.'));
  if (add.length) out.push(t('New from the file ({n}): {list}', { n: add.length, list: few(add) }));
  if (chg.length) out.push(t('Changed ({n}): {list}', { n: chg.length, list: few(chg) }));
  if (rem.length) out.push(t('Removed ({n}): {list}', { n: rem.length, list: few(rem) }));
  for (const k of (c.conflicts ?? []) as { id: string; quantity?: string; here?: string; file?: string; removed_in_file?: true }[]) {
    out.push(k.removed_in_file
      ? t('Kept: {id} is confirmed here, and the file no longer has it.', { id: k.id })
      : t('Kept: {id} {quantity} is confirmed here as {here}; the file says {file}.', { id: k.id, quantity: k.quantity ?? '', here: k.here ?? '', file: k.file ?? '' }));
  }
  const over: string[] = c.overwritten ?? [];
  if (over.length) out.push(t('Edits made here that the file replaces ({n}): {list}', { n: over.length, list: few(over) }));
  if (c.warning) out.push(t('Edits made here since it was placed are replaced by the file, except confirmed measurements.'));
  return out;
}
