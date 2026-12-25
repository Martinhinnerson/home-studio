// The properties and links the card's information panel shows for a door, window, floor or zone (#396, inventory row
// 13): register.json, `items.<id>.props` {name: value} and `items.<id>.links` [{label, url}]. Pure: no files. Every
// other key of the register and of an entry (notes, layers, sizes, wishes, zones) is kept as it is.

export interface CardLink { label: string; url: string }
export interface CardInfo { id: string; props: Record<string, string>; links: CardLink[] }

export class CardInfoError extends Error {
  constructor(readonly code: 'not-found' | 'invalid', message: string) { super(message); }
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : null);
const reserved = new Set(['__proto__', 'constructor', 'prototype']);
/** The ids the Home Assistant integration accepts. */
const ID = /^[a-z]+:[a-z0-9:_\-]{1,120}$/;
/** The addresses the card shows as links (its safeUrl). */
export const cardUrl = (url: string): boolean => /^(https?:|mailto:|tel:|\/)/i.test(url);

const items = (register: unknown): Json => {
  if (register === null || register === undefined) return {};
  const top = obj(register);
  if (!top) throw new CardInfoError('invalid', 'the register is not an object');
  if (top.items !== undefined && !obj(top.items)) throw new CardInfoError('invalid', 'the register\'s items are not an object');
  return (top.items as Json) ?? {};
};

function entry(register: unknown, id: string): Json | null {
  const all = items(register);
  if (!Object.hasOwn(all, id)) return null;
  const e = obj(all[id]);
  if (!e) throw new CardInfoError('invalid', `the register's entry for ${id} is not an object`);
  if (e.props !== undefined && !obj(e.props)) throw new CardInfoError('invalid', `the properties of ${id} are not an object`);
  if (e.links !== undefined && !Array.isArray(e.links)) throw new CardInfoError('invalid', `the links of ${id} are not a list`);
  return e;
}

const infoOf = (id: string, e: Json): CardInfo => ({ id,
  props: Object.fromEntries(Object.entries(obj(e.props) ?? {}).map(([k, v]) => [k, String(v)])),
  links: (Array.isArray(e.links) ? e.links : []).flatMap((l) => (obj(l) ? [{ label: String((l as Json).label ?? ''), url: String((l as Json).url ?? '') }] : [])) });

/** The entry's properties and links, or null when the register has nothing under `id`. */
export function cardInfo(register: unknown, id: string): CardInfo | null {
  const e = entry(register, id);
  return e && infoOf(id, e);
}

/** Every entry with a property or a link, by id. */
export function cardInfos(register: unknown): CardInfo[] {
  return Object.keys(items(register)).sort().map((id) => infoOf(id, obj(items(register)[id]) ?? {}))
    .filter((i) => Object.keys(i.props).length || i.links.length);
}

/** Is `id` already something in the register: an entry, or a zone drawn on a floor? */
export function inRegister(register: unknown, id: string): boolean {
  const zones = obj(register)?.zones;
  return Object.hasOwn(items(register), id) || (Array.isArray(zones) && zones.some((z) => obj(z)?.id === id));
}

export interface CardChange { props?: [string, string | null][]; links?: [string, string | null][] }   // null: remove

/** A copy of the register with the change made to `id`. A link is found by its text (or, to remove it, its address).
 *  `changed` false: it already was so. Removing what is not there throws. `updated`: the time written into the entry,
 *  as the card's server does. */
export function changeCardInfo(register: unknown, id: string, change: CardChange, updated: string): { register: Json; changed: boolean; info: CardInfo } {
  const old = entry(register, id);
  if (!old && !inRegister(register, id) && (!ID.test(id) || reserved.has(id))) throw new CardInfoError('invalid', `not an element id: ${id} (they look like door:front-door)`);
  const copy = structuredClone(obj(register) ?? { version: 1 }) as Json;
  const all = (copy.items ??= {}) as Json;
  const e = structuredClone(old ?? {}) as Json;
  const props = { ...(obj(e.props) ?? {}) };
  let links = [...(e.links as unknown[] ?? [])];
  let changed = false;
  for (const [name, value] of change.props ?? []) {
    if (!name.trim() || reserved.has(name)) throw new CardInfoError('invalid', 'a property needs a name');
    if (value === null) {
      if (!Object.hasOwn(props, name)) throw new CardInfoError('not-found', `${id} has no property "${name}"`);
      delete props[name]; changed = true;
    } else {
      if (!value.trim()) throw new CardInfoError('invalid', `"${name}" needs a value (remove takes it away)`);
      if (!Object.hasOwn(props, name) || props[name] !== value.trim()) { props[name] = value.trim(); changed = true; }
    }
  }
  for (const [label, url] of change.links ?? []) {
    let i = links.findIndex((l) => String(obj(l)?.label ?? '') === label);
    if (url === null) {
      if (i < 0) i = links.findIndex((l) => obj(l)?.url === label);
      if (i < 0) throw new CardInfoError('not-found', `${id} has no link "${label}"`);
      links.splice(i, 1); changed = true;
    } else {
      if (!cardUrl(url.trim())) throw new CardInfoError('invalid', `the card shows no link to "${url}": start it with https://`);
      // without a text, the same address is the same link
      if (!label) i = links.findIndex((l) => obj(l)?.url === url.trim());
      const next = { ...(obj(links[i]) ?? {}), label: label || String(obj(links[i])?.label ?? ''), url: url.trim() };
      if (i < 0) { links.push(next); changed = true; }
      else if (obj(links[i])!.url !== next.url) { links[i] = next; changed = true; }
    }
  }
  if (change.props?.length) { if (Object.keys(props).length) e.props = props; else delete e.props; }
  if (change.links?.length) { if (links.length) e.links = links; else delete e.links; }
  if (changed) {
    if (Object.keys(e).every((k) => k === 'updated')) delete all[id];
    else all[id] = { ...e, updated };
  }
  return { register: copy, changed, info: infoOf(id, e) };
}
