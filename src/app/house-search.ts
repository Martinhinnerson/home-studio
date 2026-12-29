// The things of the house as the Ctrl/⌘+K box searches them (#331): an index built once per version of the house, and
// the ranking. Every typed word must fit a thing's name, what it is (English and Swedish), its room or its floor.
// Records (records.yaml) are not read. No DOM: test/house-search.test.ts.
import { treeKind, type TreeKind } from '../core/tree-kind.ts';
import { houseElements, type Element } from '../core/spatial-filter.ts';
import { chimneyRect } from '../core/chimneys.ts';
import { roofRef } from '../core/roof-level.ts';
import { usedMaterialIds } from '../core/material-catalogue.ts';
import { LIBRARY } from '../geom/materials.ts';
import type { House, Item, P2, Rect } from '../core/spec.ts';
import { CATALOGUE } from './catalogue.ts';
import { fold, wordScore } from './command-search.ts';
import { builtInName, searchWords } from './material-names.ts';
import { msg, t } from './i18n.ts';
import { itemWord } from './words.ts';
import { words as SV } from '#swedish';

export const GROUPS = {
  rooms: msg('Rooms'), things: msg('Things'), openings: msg('Doors and windows'), building: msg('Roofs and stairs'),
  garden: msg('Garden'), materials: msg('Materials'), ha: msg('Home Assistant'),
} as const;
export type GroupKey = keyof typeof GROUPS;

export interface Entry {
  /** unique; for what Find also lists, the element's id */
  id: string;
  group: GroupKey;
  title: string;
  /** "Kitchen · Ground floor" */
  place: string;
  /** a floor's id, 'site' or 'roof' */
  level?: string;
  /** the id of the room it is in (the Contents tab, #215) */
  room?: string;
  /** what choosing it selects: an item's uid or a place in the file */
  ref?: string;
  /** what to frame, in plan */
  box?: Rect;
  material?: string;
  entity?: string;
  names: string[];
  kinds: string[];
  where: string[];
}
export interface Index { entries: Entry[]; byId: Map<string, Entry> }
export interface Found { entry: Entry; score: number; /** every typed word is in its own name */ named: boolean;
  /** a guess: a typed word fits only with letters left out */ guess: boolean }

const split = (s: string): string[] => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const spoken = (s: string): string => s.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

/** A tree is found by its kind too (#782). */
const TREE_WORDS: Record<TreeKind, string> = { round: 'deciduous lövträd', birch: 'birch björk', conifer: 'spruce conifer gran', pine: 'pine tall' };

/** Other words by kind: English and Swedish, never shown. */
const SYNONYMS: Record<string, string> = {
  room: 'room rooms rum', lamp: 'lamp lamps light lights lampa lampor belysning', door: 'door doors dörr dörrar', window: 'window windows fönster',
  opening: 'opening openings öppning', furniture: 'furniture möbel möbler', device: 'device devices enhet enheter apparat', outdoor: 'garden outdoor trädgård utomhus',
  sensor: 'sensor sensors givare', motion: 'motion presence movement rörelse närvaro', leak: 'leak water läckage vattenlarm', power: 'power energy effekt el',
  temperature: 'temperature temperatur termometer', humidity: 'humidity fukt luftfuktighet', smoke: 'smoke alarm brandvarnare rök', contact: 'contact magnet kontakt',
  switch: 'switch strömbrytare brytare', outlet: 'outlet socket uttag eluttag vägguttag', data: 'data network nätverk', tv: 'tv television', thermostat: 'thermostat termostat',
  electrical: 'electrical el elpunkt', roof: 'roof tak', chimney: 'chimney fireplace skorsten murstock eldstad', stairs: 'stairs stair trappa trappor', void: 'floor opening hole bjälklagsöppning lucka',
  lawn: 'lawn grass gräsmatta', paving: 'paving stenläggning', deck: 'deck trädäck altan', terrace: 'terrace patio terrass altan', bed: 'flower bed rabatt', water: 'water pond damm vatten',
  pool: 'pool bassäng', path: 'path gång stig', road: 'road väg', driveway: 'driveway uppfart infart', kerb: 'kerb curb kantsten', edging: 'edging rabattkant', fence: 'fence staket',
  hedge: 'hedge häck', wall: 'garden wall mur', rail: 'rail handrail ledstång', railing: 'railing balustrade räcke balkongräcke', ramp: 'ramp', planting: 'planting plants växter plantering', terrain: 'terrain ground height heights level terräng mark markhöjd höjd höjder', spot: 'höjdpunkt', contour: 'höjdkurva höjdkurvor nivåkurva', pad: 'markplatta platå', material: 'material finish',
};
const synonyms = (...kinds: (string | undefined)[]): string => kinds.map((k) => (k ? SYNONYMS[k] ?? '' : '')).join(' ');

/** Words that say nothing here; kept when they are all that was typed. */
const STOP = new Set('the a an in on at of to and i pa en ett och som'.split(' '));

const FEATURES: Record<string, string> = {
  lawn: msg('Lawn'), paving: msg('Paving'), deck: msg('Deck'), terrace: msg('Terrace'), bed: msg('Flower bed'), water: msg('Water'), pool: msg('Pool'),
  path: msg('Path'), road: msg('Road'), driveway: msg('Driveway'), kerb: msg('Kerb'), edging: msg('Edging'), fence: msg('Fence'), hedge: msg('Hedge'),
  wall: msg('Garden wall'), rail: msg('Rail'), railing: msg('Railing'),
};
const POINTS: Record<string, string> = {
  switch: msg('Switch'), outlet: msg('Outlet'), sensor: msg('Sensor'), data: msg('Data socket'), tv: msg('TV'), thermostat: msg('Thermostat'),
};
const SENSORS: Record<string, string> = {
  motion: msg('Motion sensor'), leak: msg('Leak sensor'), power: msg('Power sensor'), temperature: msg('Temperature sensor'), humidity: msg('Humidity sensor'),
};

const around = (pts: P2[]): Rect => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const isEntity = (v: unknown): v is string => typeof v === 'string' && /^[a-z_]+\.[a-z0-9_]+$/.test(v);

interface Making extends Partial<Entry> { id: string; group: GroupKey; title: string }

/** `entityNames`: Home Assistant's own names, when it has been asked. */
export function buildIndex(house: House, raw: any, els: Element[] = houseElements(house, raw), entityNames: ReadonlyMap<string, string> = new Map()): Index {
  const entries: Entry[] = [], byId = new Map<string, Entry>();
  const floorNames = new Map(house.floors.map((f) => [f.id, String(f.name || f.id)] as const));
  floorNames.set('site', t('Whole plot'));
  if (house.roofLevel) floorNames.set('roof', house.roofLevel.name !== 'Roof' ? house.roofLevel.name : t('Roof'));
  const rooms = new Map(els.filter((e) => e.kind === 'room').map((e) => [e.id, e] as const));
  const items = new Map<string, Item>();
  for (const f of house.floors) for (const list of [f.furniture, f.devices, f.lamps]) for (const it of list) items.set(it.uid, it);
  for (const it of house.site.outdoor) items.set(it.uid, it);
  const bound: { entity: string; to: Entry }[] = [];

  const add = (m: Making, opts: { kinds?: string; room?: string; entities?: unknown[]; names?: string } = {}): Entry => {
    const room = opts.room && opts.room !== m.id ? rooms.get(opts.room)?.name : undefined;
    const floor = m.level ? floorNames.get(m.level) ?? m.level : undefined;
    const e: Entry = {
      ...m, ...(opts.room && opts.room !== m.id && rooms.has(opts.room) ? { room: opts.room } : {}), place: m.place ?? [room, floor].filter(Boolean).join(' · '),
      names: split(`${m.title} ${opts.names ?? ''}`), kinds: split(opts.kinds ?? ''), where: split(`${room ?? ''} ${floor ?? ''} ${m.level === 'site' ? 'site tomt trädgård' : ''}`),
    };
    entries.push(e);
    byId.set(e.id, e);
    for (const x of opts.entities ?? []) if (isEntity(x)) bound.push({ entity: x, to: e });
    return e;
  };

  // rooms, doors, windows and everything placed (the same elements Find runs on)
  for (const e of els) {
    const base = { id: e.id, level: e.floor, box: [e.at[0], e.at[1], e.at[0], e.at[1]] as Rect };
    if (e.kind === 'room') {
      add({ ...base, group: 'rooms', title: e.name, ref: e.src, box: e.bounds ?? base.box }, { kinds: `${synonyms('room')} ${t('Room')}` });
      continue;
    }
    const it = items.get(e.id);
    const type = it ? String(it.type) : '';
    const known = CATALOGUE.find((c) => c.type === type)?.name;
    const sensor = e.kinds.find((k) => SENSORS[k]);
    const lampKind = e.kind === 'lamp' && it?.kind ? String(it.kind) : '';
    // never an entity or an internal id as a name
    const own = it ? String(it.name || (it as any).label || '') : e.name !== e.id && !isEntity(e.name) && e.kind !== 'sensor' ? e.name : '';
    const word = e.kind === 'door' ? t('Door') : e.kind === 'window' ? t('Window') : e.kind === 'opening' ? t('Opening')
      : e.kind === 'lamp' ? t('Lamp') : sensor && (!it || !known) ? t(SENSORS[sensor]!) : known ? t(known) : type ? itemWord(type) : t('Device');
    const title = own || (!it && e.kind === 'sensor' ? String((byPower(house, e) ?? word)) : word);
    const group: GroupKey = e.kind === 'door' || e.kind === 'window' || e.kind === 'opening' ? 'openings' : e.floor === 'site' ? 'garden' : 'things';
    // a room's own temperature or humidity binding is chosen as its room
    const ref = it ? e.id : e.src?.replace(/(\.rooms\[\d+\])\..*$/, '$1');
    const extra = [type.replaceAll('_', ' '), known ?? '', known ? SV[known] ?? '' : '', lampKind.replaceAll('_', ' '), type === 'tree' ? TREE_WORDS[treeKind(it as { shape?: unknown })] : ''].join(' ');
    add({ ...base, group, title, ref }, { room: e.room, entities: e.entities, kinds: `${synonyms(e.kind, ...e.kinds)} ${extra} ${word}` });
  }

  for (const f of house.floors) {
    const roomAt = (p: number[]) => [...rooms.values()].find((r) => r.floor === f.id && r.bounds && p[0]! >= r.bounds[0] && p[0]! <= r.bounds[2] && p[1]! >= r.bounds[1] && p[1]! <= r.bounds[3])?.id;
    for (const p of f.electrical ?? []) {
      const word = t(POINTS[p.type] ?? msg('Electrical point'));
      const at: P2 = [p.at[0], p.at[1]];
      add({ id: p.src, group: 'things', title: p.name || word, level: f.id, ref: p.src, box: [...at, ...at] }, { room: roomAt(at), entities: [p.entity], kinds: `${synonyms(p.type, 'electrical')} ${word}` });
    }
    f.stairs.forEach((s) => add({ id: s.src, group: 'building', title: String((s as any).name || t('Stairs')), level: f.id, ref: s.src, box: s.rect }, { kinds: synonyms('stairs') }));
    for (const c of f.chimneys ?? []) add({ id: c.src, group: 'things', title: c.name || t('Chimney'), level: f.id, ref: c.src, box: chimneyRect(c) }, { kinds: synonyms('chimney') });
    for (const v of f.voids ?? []) add({ id: v.src, group: 'building', title: v.name || t('Floor opening'), level: f.id, ref: v.src, box: around(v.rects.flatMap((r) => [[r[0], r[1]], [r[2], r[3]]] as P2[])) }, { kinds: synonyms('void') });
  }

  house.site.roofs.forEach((roof, i) => {
    if (!house.roofLevel) return;
    const ref = roofRef(house, i);
    add({ id: ref, group: 'building', title: roof.name || t('Roof'), level: 'roof', ref, ...(roof.rect ? { box: roof.rect } : {}) }, { kinds: `${synonyms('roof')} ${roof.type}` });
  });
  const site = (ref: string, title: string, kind: string, pts: P2[], word: string, entities: unknown[] = []) =>
    add({ id: ref, group: 'garden', title, level: 'site', ref, ...(pts.length ? { box: around(pts) } : {}) }, { entities, kinds: `${synonyms(kind, 'outdoor')} ${word}` });
  for (const f of house.site.features ?? []) {
    const word = t(FEATURES[f.type] ?? spoken(f.type));
    // the core names an unnamed feature after its type, in English: only the file's own name is kept
    const named = raw?.site?.features?.[Number(/\[(\d+)\]$/.exec(f.src)?.[1])]?.name;
    site(f.src, named ? String(named) : word, f.type, f.points, word, [f.entity, ...(f.gates ?? []).map((g) => g.entity)]);
  }
  for (const r of house.site.ramps ?? []) site(r.src, r.name || t('Ramp'), 'ramp', r.points, t('Ramp'));
  (house.site.plantings ?? []).forEach((p, i) => {
    const pts = ((p as any).area ?? (p as any).stroke?.points ?? []) as P2[];
    site(`site.plantings[${i}]`, String((p as any).name || t('Planting')), 'planting', pts, t('Planting'));
  });

  // the points and lines that shape the ground (#868); like a feature's, only the file's own name is kept
  const ground = house.site.terrain, given = (list: 'points' | 'lines', i: number) => raw?.site?.terrain?.[list]?.[i]?.name;
  ground?.points.forEach((p, i) => site(`site.terrain.points[${i}]`, String(given('points', i) || t('Point {n}', { n: i + 1 })), 'terrain', [p.at], `${t('Spot height')} ${synonyms('spot')}`));
  ground?.lines.forEach((l, i) => site(`site.terrain.lines[${i}]`, String(given('lines', i) || (l.flat ? t('Pad {n}', { n: i + 1 }) : t('Line {n}', { n: i + 1 }))), 'terrain', l.points, l.flat ? `${t('Pad')} ${synonyms('pad')}` : `${t('Contour line')} ${synonyms('contour')}`));

  const own: Record<string, any> = raw?.materials ?? {};
  for (const id of usedMaterialIds(raw)) {
    const spec = own[id], base = LIBRARY[spec?.like ?? id];
    if (!spec && !base) continue;
    const name = String(spec?.name ?? (base && !spec?.color ? builtInName(spec?.like ?? id) : spoken(id)));
    const paint = spec?.paint;
    add({ id: `material:${id}`, group: 'materials', title: name, material: id, place: '' }, {
      names: `${id.replaceAll('_', ' ')} ${base?.[0] ?? ''} ${paint ? `${paint.vendor} ${paint.code} ${paint.name ?? ''}` : ''}`,
      kinds: `${synonyms('material')} ${searchWords(spec ? '' : id, spec?.color ?? base?.[1] ?? '')}`,
    });
  }

  const seen = new Set<string>();
  for (const { entity, to } of bound) {
    const id = `ha:${entity}@${to.ref ?? to.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const friendly = entityNames.get(entity);
    const e: Entry = {
      id, group: 'ha', title: friendly && friendly !== entity ? friendly : entity, entity, place: [to.title, to.place].filter(Boolean).join(' · '),
      level: to.level, ref: to.ref, box: to.box, names: split(`${entity} ${friendly ?? ''}`), kinds: [], where: [],
    };
    entries.push(e);
    byId.set(id, e);
  }
  number(entries);
  return { entries, byId };
}

/** A power sensor's own label. */
function byPower(house: House, e: Element): string | undefined {
  const m = /^(.+):power:(\d+)$/.exec(e.id);
  return m ? house.floors.find((f) => f.id === m[1])?.power[Number(m[2])]?.label : undefined;
}

/** "Lamp (2)": two things that would read the same, on the same floor and room. */
function number(entries: Entry[]): void {
  const same = new Map<string, Entry[]>();
  for (const e of entries) {
    const key = `${e.group}|${e.title}|${e.place}`;
    (same.get(key) ?? same.set(key, []).get(key)!).push(e);
  }
  for (const list of same.values()) if (list.length > 1) list.forEach((e, i) => { e.title = `${e.title} (${i + 1})`; });
}

const WEIGHT: Partial<Record<GroupKey, number>> = { materials: 0.9, ha: 0.8 };

/** The entries every typed word fits, best first. */
export function search(index: Index, query: string): Found[] {
  const all = split(query), said = all.filter((w) => !STOP.has(w)), tokens = said.length ? said : all;
  if (!tokens.length) return [];
  const typed = all.join(' ');
  // the same words come back on many things: each is scored once per typed word
  const scores = tokens.map(() => new Map<string, number>());
  const best = (i: number, words: string[]): number => {
    let out = 0;
    for (const w of words) {
      let s = scores[i]!.get(w);
      if (s === undefined) scores[i]!.set(w, s = wordScore(tokens[i]!, w));
      if (s > out) out = s;
    }
    return out;
  };
  const found: Found[] = [];
  for (const entry of index.entries) {
    let sum = 0, named = true, fits = true, guess = false;
    for (let i = 0; i < tokens.length && fits; i++) {
      const name = best(i, entry.names), kind = best(i, entry.kinds), where = best(i, entry.where);
      const s = Math.max(name, kind * 0.7, where * 0.5);
      if (Math.max(name, kind, where) < 40) guess = true;
      if (!name) named = false;
      if (!s) fits = false; else sum += s;
    }
    if (!fits) continue;
    const whole = split(entry.title).join(' ');
    const score = (sum / tokens.length + (whole === typed ? 100 : whole.startsWith(typed) ? 60 : 0) - whole.length / 20) * (WEIGHT[entry.group] ?? 1);
    found.push({ entry, score, named, guess });
  }
  const sure = found.some((f) => !f.guess);      // guesses only when there is nothing else (#750)
  return found.filter((f) => !sure || !f.guess).sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title) || a.entry.id.localeCompare(b.entry.id));
}

/** Grouped for reading: the group with the best match first, each group best first. */
export function grouped(found: readonly Found[]): { key: GroupKey; rows: Found[] }[] {
  const out = new Map<GroupKey, Found[]>();
  for (const f of [...found].sort((a, b) => b.score - a.score)) (out.get(f.entry.group) ?? out.set(f.entry.group, []).get(f.entry.group)!).push(f);
  return [...out].map(([key, rows]) => ({ key, rows }));
}
