// Which Home Assistant (#817). A house remembers the one it was last sent to or fetched from. An address alone does not tell:
// one Home Assistant has several (a name, an address at home, one from outside), and another may get the same one. The
// Home Studio integration therefore gives a random id of its own with the draft. Pure: no file, no network.

/** The integration's id for its Home Assistant, and the name a person gave that Home Assistant. */
export interface HaInstance { id: string; name: string }
/** What is known of one Home Assistant: its address, and its id when the integration has given one. */
export interface HaIdentity { url: string; instance?: string; name?: string }
/** `other`: certainly another one. `unknown`: another address, and no ids to compare; it may well be the same. */
export type InstanceMatch = 'same' | 'other' | 'unknown';
/** The Home Assistant of the last sync, where the one asked now is not known to be the same. */
export interface OtherInstance { match: 'other' | 'unknown'; url: string; name?: string }

const ID = /^[0-9a-f]{32}$/;
export const cleanInstanceId = (v: unknown): string | undefined => (typeof v === 'string' && ID.test(v) ? v : undefined);
/** One short line, for a terminal too. */
export const cleanInstanceName = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 60) : '');
/** What the integration answered; undefined for one from before the id, or an answer that is not one. */
export function cleanInstance(v: unknown): HaInstance | undefined {
  const o = v as { id?: unknown; name?: unknown } | null | undefined, id = cleanInstanceId(o?.id);
  return id ? { id, name: cleanInstanceName(o!.name) } : undefined;
}

/** By their ids when both have one, whatever the address; else by the address, which says "the same" or nothing. */
export function matchInstance(last: HaIdentity, now: HaIdentity): InstanceMatch {
  if (last.instance && now.instance) return last.instance === now.instance ? 'same' : 'other';
  return last.url === now.url ? 'same' : 'unknown';
}
export function otherThan(last: HaIdentity | null | undefined, now: HaIdentity): OtherInstance | undefined {
  const match = last ? matchInstance(last, now) : 'same';
  return match === 'same' ? undefined : { match, url: last!.url, ...(last!.name ? { name: last!.name } : {}) };
}

const called = (x: { url: string; name?: string }) => (x.name ? `"${x.name}" at ${x.url}` : x.url);
/** What a person has to know before anything goes to or comes from this one, in English. */
export function otherWords(o: OtherInstance, now: { url: string; name?: string }): string {
  if (o.match === 'unknown') return `the last sync was with Home Assistant at another address (${called(o)}). It cannot be told if ${called(now)} is the same one: ask the owner`;
  if (o.url === now.url) return `another Home Assistant answers at ${called(now)} than at the last sync${o.name ? `, when it was "${o.name}"` : ''}; it may have been set up anew`;
  return `the last sync was with another Home Assistant, ${called(o)}. This one is ${called(now)}`;
}
