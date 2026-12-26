// The person's saved houses (#748) as the editor uses them: read from the local server (houses-api.ts), saved from a
// building of the open house, and offered when a house is tried. Placing one copies it into the house file, so the
// house does not need the library.
import { houseFileOf } from '../core/tryout.ts';
import { askText } from './ask-dialog.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import type { MyHouse } from './houses-api.ts';
import { fetchFeatures } from './hosted.ts';

let entries: MyHouse[] = [];
let on = false;
export const myHouses = (): readonly MyHouse[] => entries;
/** The server keeps a library (not on the public demo page, nor inside Home Assistant). */
export const hasMyHouses = (): boolean => on;

export async function loadMyHouses(changed: () => void): Promise<void> {
  try {
    const f = await fetchFeatures();
    if (!f.ok || (await f.json()).library !== true) return;      // asked for only where there is one: no failed request
    const r = await fetch('api/library/houses');
    if (!r.ok) return;
    entries = (await r.json()).houses ?? [];
    on = true;
    changed();
  } catch { /* no server: no library */ }
}

/** Save one building of `text` (null: its main house) under a name the person gives. */
export async function keepHouse(ed: Editor, text: string, building: string | null, suggested: string, changed: () => void): Promise<void> {
  const name = await askText(t('Save to My houses'), t('Name'), suggested, t('Save'), undefined,
    [Object.assign(document.createElement('p'), { textContent: t('It is kept on this computer, not in this house, and can be tried in any house.') })]);
  if (name === null) return;
  try {
    const stem = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'house';
    let id = stem;
    for (let n = 2; entries.some((e) => e.id === id); n++) id = `${stem}-${n}`;
    const r = await fetch(`api/library/houses/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: name.slice(0, 80), made: new Date().toISOString(), text: houseFileOf(text, building, name) }) });
    const body = await r.json().catch(() => null);
    if (!r.ok) throw new Error(body?.error ?? `HTTP ${r.status}`);
    entries = [...entries, body];
    ed.toast(t('“{name}” is saved to My houses.', { name }));
    changed();
  } catch (e) { ed.toast(t('It could not be saved: {n}', { n: (e as Error).message })); }
}

export async function forgetHouse(ed: Editor, id: string, changed: () => void): Promise<void> {
  try {
    const r = await fetch(`api/library/houses/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    entries = entries.filter((e) => e.id !== id);
    changed();
  } catch (e) { ed.toast(t('It could not be removed: {n}', { n: (e as Error).message })); }
}
