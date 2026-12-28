// One step of undo in plain words (#583): "Moved Sofa", "Added Door and 2 more". Pure, from the raw house before
// and after; undefined when there is nothing better to say than the change's own label.
import { diffHouse, type Altered, type Thing } from './history-diff.ts';
import { t, tn } from './i18n.ts';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Sofa", "Lamp": the kind in the editor's language. Words are listed both ways round (words.ts). */
function kindWord(kind: string): string {
  const english = cap(kind.replace(/_/g, ' '));
  const whole = t(english);
  return whole !== english ? whole : cap(t(kind.replace(/_/g, ' ')));
}

function nameOf(thing: Thing): string {
  const raw = thing.raw ?? {};
  const name = raw.name ?? raw.door?.name;
  if (name) return String(name);
  switch (thing.list) {
    case 'walls': return t('Wall');
    case 'openings': return raw.type === 'door' ? t('Door') : raw.type === 'open' ? t('Opening') : t('Window');
    case 'rooms': return raw.key ? cap(String(raw.key)) : t('Room');
    case 'lamps': return t('Lamp');
    case 'stairs': return t('Stairs');
    case 'voids': return t('Floor opening');
    case 'chimneys': return t('Chimney');
    case 'roofs': return t('Roof');
    case 'electrical': return t('Electrical point');
  }
  const kind = raw.kind ?? raw.type;
  return kind ? kindWord(String(kind)) : t('Item');
}

type Verb = 'added' | 'removed' | 'moved' | 'turned' | 'resized' | 'renamed' | 'material' | 'changed';
const FIELDS: [Verb, RegExp][] = [
  ['moved', /^(at|from|to|offset|z)$/],
  ['turned', /^(rot|dir|swing|hinge)$/],
  ['resized', /^(size|width|height|depth|length|thickness|radius|sill|head)$/],
  ['renamed', /^name$/],
  ['material', /^(material|materials|floor|finish|facade|color|colour|paint)$/],
];

const length = (w: any) => Math.hypot(w.to?.[0] - w.from?.[0], w.to?.[1] - w.from?.[1]) || 0;

function verbOf(c: Altered): Verb {
  if (c.kind !== 'altered') return c.kind;
  const a = c.before!.raw ?? {}, b = c.after!.raw ?? {};
  const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== 'openings' && k !== 'electrical' && !same(a[k], b[k]));
  // a wall's ends: it moved if it is as long as before, else it was made longer or shorter
  if (fields.length && fields.every((f) => f === 'from' || f === 'to') && Math.abs(length(a) - length(b)) > 1e-6) return 'resized';
  return FIELDS.find(([, re]) => fields.length && fields.every((f) => re.test(f)))?.[0] ?? 'changed';
}

function sentence(verb: Verb, what: string): string {
  switch (verb) {
    case 'added': return t('Added {what}', { what });
    case 'removed': return t('Removed {what}', { what });
    case 'moved': return t('Moved {what}', { what });
    case 'turned': return t('Turned {what}', { what });
    case 'resized': return t('Resized {what}', { what });
    case 'renamed': return t('Renamed {what}', { what });
    case 'material': return t('Changed the material of {what}', { what });
    default: return t('Changed {what}', { what });
  }
}

/** One change in plain words: "Moved Sofa". */
export const changeWords = (c: Altered): string => sentence(verbOf(c), nameOf((c.after ?? c.before)!));

const isRoom = (c: Altered) => (c.after ?? c.before)!.list === 'rooms';
/** What the person did comes first: something put in or taken out (a new room before its walls), then what moved
 *  before what was only stretched to stay joined to it. */
export function weight(c: Altered): number {
  if (c.kind !== 'altered') return isRoom(c) ? 0 : 1;
  return verbOf(c) === 'resized' ? 3 : 2;
}

export function stepWords(before: any, after: any): string | undefined {
  try {
    const floors = (raw: any): any[] => (Array.isArray(raw?.floors) ? raw.floors : []).filter((f: any) => f?.kind !== 'roof');
    const was = floors(before), is = floors(after);
    const extra = (a: any[], b: any[]) => a.filter((f) => !b.some((g) => g?.id === f?.id));
    const added = extra(is, was), gone = extra(was, is);
    if (added.length !== gone.length) {
      const f = (added[0] ?? gone[0]);
      return sentence(added.length > gone.length ? 'added' : 'removed', String(f?.name ?? f?.id));
    }
    let list = diffHouse(before, after);
    // a room that only followed its walls is not another thing that was done
    const own = list.filter((c) => !(c.kind === 'altered' && isRoom(c)));
    if (own.length) list = own;
    list.sort((a, b) => weight(a) - weight(b));
    if (!list.length) {
      const floor = is.find((f, i) => !same(f, was[i]));
      if (floor) return t('Changed the settings of {what}', { what: String(floor.name ?? floor.id) });
      if (!same(before?.materials, after?.materials)) return t('Changed materials');
      if (!same(before?.site, after?.site)) return t('Changed the plot');
      return same(before, after) ? undefined : t('Changed house settings');
    }
    const verb = verbOf(list[0]!), first = (list[0]!.after ?? list[0]!.before)!;
    if (list.length === 1) return sentence(verb, nameOf(first));
    if (list.every((c) => verbOf(c) === verb)) return sentence(verb, tn(list.length, '{n} thing', '{n} things'));
    return t('{what} and {n} more', { what: sentence(verb, nameOf(first)), n: list.length - 1 });
  } catch {
    return undefined;
  }
}
