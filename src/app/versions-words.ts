// What differs between an earlier version and the open house (diffSnapshots, core/snapshots.ts), in words (#424):
// no element keys, only what a person calls the things.

import { parse } from 'yaml';
import { elements, floorOfKey, wallOfKey } from '../core/alternatives.ts';
import type { SnapshotDiff, SnapshotEntry, SnapshotReason } from '../core/snapshots.ts';
import { lang, msg, t, tn } from './i18n.ts';

/** Where an automatic (or unnamed) version came from. */
export const REASON: Record<SnapshotReason, string> = {
  manual: msg('Saved version'), 'before-save': msg('Before saving'), 'before-import': msg('Before an import'), 'before-agent': msg('Before an AI change'),
  'before-publish': msg('Before publishing'), 'before-migrate': msg('Before moving to a project folder'), 'before-adopt': msg('Before adopting an alternative'),
  'before-ha-pull': msg('Before taking the Home Assistant draft'), saved: msg('Saved by you'), 'before-outside': msg('Your version, before the file’s was used'), 'before-command': msg('Before a change from the command line'),
  'replaced-ha-draft': msg('Home Assistant’s draft, before it was replaced'),
};

/** A version's name, or where it came from; and when it was kept. */
export const versionTitle = (e: SnapshotEntry): string => (e.named ? e.name : t(REASON[e.reason] ?? 'Saved version'));
export const versionTime = (at: string): string => new Date(at).toLocaleString(lang === 'sv' ? 'sv' : [], { dateStyle: 'medium', timeStyle: 'short' });
/** "21:40"; with the day when it is not today's. */
export const shortTime = (at: number, now = Date.now()): string => new Date(at).toLocaleString(lang === 'sv' ? 'sv' : [], new Date(at).toDateString() === new Date(now).toDateString() ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' });

type Noun = [one: string, many: string];
/** The lists of a floor (and of the site) that people add to. */
const NOUNS: Record<string, Noun> = {
  walls: [msg('{n} wall'), msg('{n} walls')], rooms: [msg('{n} room'), msg('{n} rooms')], doors: [msg('{n} door'), msg('{n} doors')],
  window: [msg('{n} window'), msg('{n} windows')], door: [msg('{n} door'), msg('{n} doors')], open: [msg('{n} wall opening'), msg('{n} wall openings')],
  furniture: [msg('{n} piece of furniture'), msg('{n} pieces of furniture')], lamps: [msg('{n} lamp'), msg('{n} lamps')], devices: [msg('{n} device'), msg('{n} devices')],
  stairs: [msg('{n} staircase'), msg('{n} staircases')], motion: [msg('{n} motion sensor'), msg('{n} motion sensors')], leaks: [msg('{n} leak sensor'), msg('{n} leak sensors')],
  other: [msg('{n} other object'), msg('{n} other objects')],
};
/** The keys of the house file that are one thing each. */
export const TOP: Record<string, string> = {
  house: msg('The name of the house'), site: msg('The garden and plot'), defaults: msg('The standard measurements'), materials: msg('Materials'),
  views: msg('Saved views'), sections: msg('Section cuts'), models: msg('Own furniture models'), roof_level: msg('The roof level'), roofs: msg('The roofs'),
};

export interface DiffWords { added: string[]; changed: string[]; removed: string[]; other: string[] }

/** `version` and `open` are the two house texts; the diff goes from the version to the open house. */
export function describeDiff(diff: SnapshotDiff, version: string, open: string): DiffWords {
  const raw = (text: string): any => { try { return parse(text) ?? {}; } catch { return {}; } };
  const a = raw(version), b = raw(open), was = elements(a), is = elements(b, a);
  const floorName = (id: string) => String([...(b.floors ?? []), ...(a.floors ?? [])].find((f: any, i: number) => String(f?.id ?? `#${i}`) === id)?.name ?? '');
  const out: DiffWords = { added: [], changed: [], removed: [], other: [] };
  const groups = new Map<string, { list: string[]; noun: Noun; floor: string; names: string[]; count: number }>();
  for (const { key, op, ids } of diff.changes) {
    if (ids) continue;                                   // it only got an id: nothing a person changed
    const list = op === 'add' ? out.added : op === 'remove' ? out.removed : out.changed;
    const parts = key.split('/'), value: any = (op === 'remove' ? was : is).get(key)?.value;
    if (parts[0] === 'top') { list.push(t(TOP[parts[1]!] ?? msg('Other settings'))); continue; }
    if (parts[1] === 'floor') {
      const name = String(value?.name ?? value?.id ?? floorOfKey(key));
      list.push(op === 'change' ? t('Settings of the floor “{name}”', { name }) : t('The floor “{name}”', { name }));
      continue;
    }
    const kind = wallOfKey(key) ? String(value?.kind ?? value?.type ?? 'open') : parts[1]!;
    const noun = NOUNS[kind] ?? NOUNS.other!, floor = floorName(floorOfKey(key) ?? ''), id = `${op} ${noun[0]} ${parts[0]}`;
    const group = groups.get(id) ?? { list, noun, floor, names: [], count: 0 };
    group.count++;
    if (typeof value?.name === 'string' && value.name) group.names.push(value.name);
    groups.set(id, group);
  }
  for (const g of groups.values()) {
    const names = g.names.length ? ` (${g.names.slice(0, 3).join(', ')}${g.names.length > 3 ? ' …' : ''})` : '';
    const where = g.floor ? ` · ${g.floor}` : '';
    g.list.push(tn(g.count, g.noun[0], g.noun[1]) + names + where);
  }
  const count = (d: SnapshotDiff['alts']) => d.added.length + d.removed.length + d.changed.length;
  if (count(diff.assets)) out.other.push(tn(count(diff.assets), '{n} model or picture file differs', '{n} model or picture files differ'));
  if (count(diff.alts)) out.other.push(tn(count(diff.alts), '{n} design alternative differs', '{n} design alternatives differ'));
  return out;
}

/** One line for the list. */
export function shortDiff(diff: SnapshotDiff, sameText: boolean): string {
  const parts = [diff.added && tn(diff.added, '{n} thing added', '{n} things added'), diff.changed && tn(diff.changed, '{n} thing changed', '{n} things changed'),
    diff.removed && tn(diff.removed, '{n} thing removed', '{n} things removed')].filter(Boolean);
  if (parts.length) return t('Since then: {what}', { what: parts.join(', ') });
  const files = [diff.alts, diff.assets].some((d) => d.added.length || d.removed.length || d.changed.length);
  if (files) return t('Since then: files changed');
  return sameText ? t('Same as the open house') : t('Only the writing of the file differs');
}
