// Plain words for the things the Related list, the history and "What is missing from the twin" show (#316, #318).
// No DOM.
import type { House, Item } from '../core/spec.ts';
import { msg, t } from './i18n.ts';
import { itemWord } from './words.ts';

const DEVICE_WORDS: Record<string, string> = { listening: msg('Listening place') };
/** "Lamp", "Listening place", "Sofa": what kind of thing an item is. */
export function typeWord(list: string, it: { kind?: unknown; type?: unknown }): string {
  if (list === 'lamps' || it.type === 'lamp') return t('Lamp');
  const kind = String((list === 'devices' ? it.kind ?? it.type : it.type) ?? '');
  if (!kind) return t('Item');
  if (list !== 'devices' || !it.kind) return itemWord(kind);
  const word = DEVICE_WORDS[kind] ? t(DEVICE_WORDS[kind]!) : t(kind).replace(/_/g, ' ');
  return word.charAt(0).toUpperCase() + word.slice(1);
}

const LISTS = ['furniture', 'devices', 'lamps'] as const;
export function findUid(house: House, uid: string): { it: Item; list: string; floor: string } | null {
  for (const f of house.floors) for (const list of LISTS) {
    const it = f[list].find((x) => x.uid === uid);
    if (it) return { it, list, floor: f.id };
  }
  const it = house.site.outdoor.find((x) => x.uid === uid);
  return it ? { it, list: 'outdoor', floor: 'site' } : null;
}

/** A thing's own name, else what it is. `id` is its home-graph id: a uid, "floor/room", an opening's or a sensor's. */
export function thingWord(house: House, raw: any, n: { id: string; kind: string; type?: string; name?: string; src?: string }): string {
  if (n.kind === 'room') return String(n.name ?? n.id);
  if (n.kind === 'opening') return n.name && n.name !== n.src ? n.name : n.type === 'door' ? t('Door') : n.type === 'window' ? t('Window') : t('Opening');
  const found = findUid(house, n.id);
  if (found) return String(found.it.name ?? typeWord(found.list, found.it));
  const sensor = /:(motion|leak|power):\d+$/.exec(n.id);
  if (sensor) {
    const label = sensor[1] === 'power' ? (raw?.floors ?? []).flatMap((f: any) => (f.id === n.id.split(':')[0] ? [f.power?.[+n.id.split(':')[2]!]?.label] : []))[0] : undefined;
    return String(label ?? (sensor[1] === 'motion' ? t('Motion sensor') : sensor[1] === 'leak' ? t('Leak sensor') : t('Power sensor')));
  }
  return String(n.name ?? n.id);
}
