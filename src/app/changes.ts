import { uidKey, uids } from '../core/normalize.ts';
import type { Editor, Selection } from './editor.ts';
import { msg, t } from './i18n.ts';
import { stepWords } from './history-words.ts';
import { historyRows, savedPos } from './history-list.ts';

export interface Change {
  label: string;
  /** the change in plain words, for the history list (#583) */
  words?: string;
  target?: { floor: string; list: string; index: number; uid?: string };
  // Later insertions, removals and reorders can invalidate positional references.
  shifted: string[];
  /** Taken from the file on disk (#473), not made here. */
  disk?: boolean;
}

// the kinds named in a change; the fields that changed keep the house file's own words
const LISTS: Record<string, string> = {
  walls: msg('walls|change'), openings: msg('openings|change'), rooms: msg('rooms|change'), furniture: msg('furniture|change'), devices: msg('devices|change'),
  stairs: msg('stairs|change'), roofs: msg('roofs|change'), floors: msg('floors|change'), materials: msg('materials|change'), site: msg('plot|change'),
};
const named = (key: string) => (Object.hasOwn(LISTS, key) ? t(LISTS[key]!) : key);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const keys = (a: any, b: any) => new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);

export function describeChange(before: any, after: any): Change {
  const shifted: string[] = [];
  const labels: string[] = [];
  let target: Change['target'];
  try {
    const floors = (after.floors ?? []).map((f: any) => String(f.id));
    if (new Set(floors).size !== floors.length || floors.includes('site')) {
      return { label: t('Edited YAML'), shifted: ['*'] };
    }
    const ids = uids(after);
    const oldIds = uids(before);
    const section = (floor: string, a: any, b: any) => {
      for (const list of keys(a, b)) {
        const x = a?.[list], y = b?.[list];
        if (same(x, y)) continue;
        const prefix = floor + ' · ';
        if (!Array.isArray(x ?? []) || !Array.isArray(y ?? [])) {
          labels.push(prefix + t('Changed {what}', { what: named(list) }));
          continue;
        }
        const left = x ?? [], right = y ?? [];
        const changed = Array.from({ length: Math.max(left.length, right.length) }, (_, i) => i)
          .filter(i => !same(left[i], right[i]));
        const delta = right.length - left.length;
        if (delta || changed.length !== 1 || changed.some(i =>
          left[i]?.id !== right[i]?.id || left[i]?.key !== right[i]?.key
        )) shifted.push(floor + '.' + list);
        // Match a single insertion/removal in the middle without counting the shifted tail.
        if (Math.abs(delta) === 1 && same(left.slice(changed[0] + Number(delta < 0)), right.slice(changed[0] + Number(delta > 0)))) {
          changed.length = 1;
        }
        for (const index of changed) {
          const prev = left[index], next = right[index];
          const removed = delta < 0 && changed.length === 1 || next === undefined;
          const added = delta > 0 && changed.length === 1 || prev === undefined;
          const item = removed ? prev : next;
          const uid = (removed ? oldIds : ids).get(uidKey(floor, list, index));
          const id = uid ?? item?.key ?? item?.id ?? '[' + index + ']';
          const fields = [...keys(prev, next)].filter(k => !same(prev?.[k], next?.[k]));
          const what = { list: named(list), id };
          labels.push(prefix + (removed ? t('Removed {list} {id}', what) : added ? t('Added {list} {id}', what) : t('Changed {fields} on {list} {id}', { ...what, fields: fields.join(', ') })));
          if (!removed && !fields.includes('openings') && (uid || ['walls', 'rooms', 'stairs', 'roofs'].includes(list))) {
            target = { floor, list, index, uid };
          }
        }
      }
    };
    for (const key of keys(before, after)) {
      if (same(before[key], after[key])) continue;
      if (key === 'site') section('site', before.site, after.site);
      else if (key === 'floors') {
        const a = before.floors ?? [], b = after.floors ?? [];
        if (!same(a.map((f: any) => f.id), b.map((f: any) => f.id))) {
          labels.push(t('Changed {what}', { what: named('floors') }));
          shifted.push('*');
        } else b.forEach((f: any, i: number) => section(String(f.id), a[i], f));
      } else labels.push(t('Changed {what}', { what: named(key) }));
    }
    const label = (labels[0] ?? t('Edited YAML')) + (labels.length > 1 ? ' (+' + (labels.length - 1) + ')' : '');
    return { label, words: stepWords(before, after), shifted, target: labels.length === 1 ? target : undefined };
  } catch {
    return { label: t('Edited YAML'), shifted: ['*'] };
  }
}

function resolve(ed: Editor, t: Change['target'], shifted: Set<string>): Selection | null {
  if (!t || shifted.has('*') || shifted.has(t.floor + '.' + t.list)) return null;
  try {
    const s = ed.selectionFrom(t.uid ? { uid: t.uid } : { src: t.floor + '.' + t.list + '[' + t.index + ']' });
    if (!s || s.uid !== t.uid || s.path.at(-1) !== t.index || s.path.at(-2) !== t.list) return null;
    const floor = s.path[0] === 'site' ? 'site' : ed.doc?.get(['floors', s.path[1], 'id']);
    return floor === t.floor && ed.doc?.get(s.path) !== undefined ? s : null;
  } catch { return null; }
}

export function showChanges(ed: Editor, go: (s: Selection) => void): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-dialog changes';
  dialog.setAttribute('aria-label', t('Changes'));
  dialog.innerHTML = `<header><strong>${t('Changes')}</strong><button>${t('Close')}</button></header>`;
  dialog.querySelector('button')!.onclick = () => dialog.close();
  dialog.onkeydown = e => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  const changes = ed.history.changes;
  const shifted = new Set<string>();
  // the changes since saving come first; a line says where the saved ones begin (#757)
  const saved = ed.doc ? savedPos(historyRows(ed.history, ed.doc.toString(), ed.savedSource)) : undefined;
  const kept = saved === undefined ? -1 : changes.length - saved;
  if (!changes.length) dialog.append(t('No edits to undo.'));
  changes.forEach((change, i) => {
    if (i === kept) dialog.append(Object.assign(document.createElement('p'), { className: 'saved-here', textContent: i ? t('Saved here: the changes below are saved.') : t('Everything is saved, also the changes below.') }));
    const row = document.createElement('div');
    const link = document.createElement('button');
    link.textContent = change?.label ?? t('Edited YAML');
    const selection = resolve(ed, change?.target, shifted);
    link.disabled = !selection;
    link.title = selection ? t('Select and frame') : t('No unique current target');
    link.onclick = () => {
      dialog.close();
      if (selection && ed.history.changes[0] === changes[0]) go(selection);
    };
    const undo = document.createElement('button');
    undo.textContent = i ? t('Undo {n} edits', { n: i + 1 }) : t('Undo');
    undo.title = t('Undo this edit and all newer edits');
    undo.onclick = () => {
      dialog.close();
      if (ed.history.changes[0] === changes[0]) ed.undo(i + 1);
    };
    row.append(link, undo);
    dialog.append(row);
    for (const key of change?.shifted ?? ['*']) shifted.add(key);
  });
  document.body.append(dialog);
  dialog.showModal();
}
