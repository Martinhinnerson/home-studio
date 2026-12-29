// O3 (task #318): how complete is the house model as a digital twin of the real home? Pure: the model and one HA
// snapshot go in, a report comes out; nothing is read from or written to HA or the house file.
// Per category (lamps, motion, leak, climate, switches, media, cameras, windows, doors, rooms, HA areas, devices):
//   modelled     things of the house in that category
//   bound        modelled and bound to an entity (room: an area) the snapshot has
//   unbound      modelled, nothing bound, not marked
//   unresolved   modelled and bound, but the snapshot has no such entity or area (a dead binding)
//   excluded     modelled and marked `ha: none` (known to have no HA twin): complete, never reported as missing
//   haOnly       HA entities (areas) of the category no house thing binds (unplaced); with the raw house given, the
//                "where to put them" step uses the placement guide's room suggestion (#367) instead of its own grouping
//   ambiguous    unbound things whose best HA candidate is a near tie or contested (from commission)
// score = (bound + excluded) / (modelled + haOnly), overall and per category. `nextSteps` ranks the five best fixes.
import { isOwnEntity } from './own-entities.ts';
import type { GraphModel, ModelNode } from './home-graph.ts';
import type { HaSnapshotV1, SnapEntity } from '../ha/snapshot.ts';
import { commission } from './commission.ts';
import { buildGuide } from './placement-guide.ts';

export const CATEGORIES = ['lamps', 'motion', 'leak', 'climate', 'switches', 'media', 'cameras', 'windows', 'doors', 'rooms', 'areas', 'devices'] as const;
export type Category = (typeof CATEGORIES)[number];

export interface CategoryReport {
  category: Category;
  modelled: number; bound: number; unbound: number; unresolved: number; excluded: number; haOnly: number; ambiguous: number;
  /** The ids and entities behind the counts, sorted, so a reader can act on them. */
  ids: { unbound: string[]; unresolved: string[]; excluded: string[]; haOnly: string[]; ambiguous: string[] };
  /** 0..100: (bound + excluded) / (modelled + haOnly); 100 for an empty category. */
  score: number;
}
export interface NextStep { text: string; category: Category; weight: number; ids: string[] }
export interface CompletenessReport {
  version: 1;
  instance: string;
  categories: CategoryReport[];
  total: { modelled: number; bound: number; unbound: number; unresolved: number; excluded: number; haOnly: number; ambiguous: number };
  /** 0..100 over all categories. */
  score: number;
  nextSteps: NextStep[];
  warnings: string[];
}

const NOISE = new Set(['automation', 'script', 'scene', 'update', 'person', 'zone', 'sun', 'weather', 'tts', 'stt', 'conversation', 'event', 'tag', 'todo', 'calendar']);
const LABEL: Record<Category, [string, string]> = {
  lamps: ['light', 'lights'], motion: ['motion sensor', 'motion sensors'], leak: ['leak sensor', 'leak sensors'], climate: ['climate entity', 'climate entities'],
  switches: ['switch', 'switches'], media: ['media player', 'media players'], cameras: ['camera', 'cameras'], windows: ['window contact', 'window contacts'],
  doors: ['door contact', 'door contacts'], rooms: ['room', 'rooms'], areas: ['HA area', 'HA areas'], devices: ['device', 'devices'],
};
const plural = (c: Category, n: number) => `${n} ${LABEL[c][n === 1 ? 0 : 1]}`;

/** The category of an HA entity, or null when the twin does not track that kind of entity. */
export function entityCategory(entityId: string, deviceClass?: string | null): Category | null {
  const domain = entityId.split('.')[0], dc = deviceClass ?? '';
  if (domain === 'light') return 'lamps';
  if (domain === 'switch') return 'switches';
  if (domain === 'media_player') return 'media';
  if (domain === 'camera') return 'cameras';
  if (domain === 'climate') return 'climate';
  if (domain === 'sensor' && (dc === 'temperature' || dc === 'humidity')) return 'climate';
  if (domain === 'binary_sensor') {
    if (['motion', 'occupancy', 'presence', 'moving'].includes(dc)) return 'motion';
    if (['moisture', 'water'].includes(dc)) return 'leak';
    if (dc === 'window') return 'windows';
    if (['door', 'garage_door', 'opening'].includes(dc)) return 'doors';
  }
  return null;
}

function nodeCategory(n: ModelNode, cls: (e: string) => Category | null): Category | null {
  if (n.kind === 'room') return 'rooms';
  if (n.kind === 'opening') return n.type === 'door' ? 'doors' : n.type === 'window' ? 'windows' : null;
  if (n.kind !== 'item') return null;
  if (n.type === 'lamp') return 'lamps';
  if (n.type === 'motion') return 'motion';
  if (n.type === 'leak') return 'leak';
  const bound = (n.entities ?? []).map(b => cls(b.entity)).find(Boolean);
  if (n.type === 'device') return bound ?? 'devices';
  return bound ?? null;   // furniture and the like only count once bound to something the twin tracks
}

const byStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `raw` (the house document) is optional: with it, next steps for unplaced entities name the room the placement guide suggests. */
export function completeness(model: GraphModel, snap: HaSnapshotV1, raw?: any): CompletenessReport {
  const warnings: string[] = [];
  const caps = snap.capabilities ?? ({} as HaSnapshotV1['capabilities']);
  const entitiesRead = (snap.entities ?? []).length > 0 || caps.entities?.status === 'available';
  const areasRead = (snap.areas ?? []).length > 0 || caps.areas?.status === 'available';
  if (!entitiesRead) warnings.push('the snapshot has no entity registry: dead bindings and unplaced entities cannot be judged');
  if (!areasRead) warnings.push('the snapshot has no areas: room areas cannot be judged');
  if (snap.stale) warnings.push(`the snapshot is stale (${snap.connection?.status}): counts are from the last known data`);

  const entities = new Map((snap.entities ?? []).map(e => [e.entity_id, e]));
  const areas = new Map((snap.areas ?? []).map(a => [a.area_id, a]));
  const deviceArea = new Map((snap.devices ?? []).map(d => [d.id, d.area_id ?? null]));
  const cls = (id: string) => { const e = entities.get(id); return entityCategory(id, e?.device_class); };

  const rows = new Map<Category, CategoryReport>(CATEGORIES.map(c => [c, { category: c, modelled: 0, bound: 0, unbound: 0, unresolved: 0, excluded: 0, haOnly: 0, ambiguous: 0,
    ids: { unbound: [], unresolved: [], excluded: [], haOnly: [], ambiguous: [] }, score: 100 }]));
  const nodeById = new Map(model.nodes.map(n => [n.id, n]));
  const roomOf = (n: ModelNode) => { let p = n.parent ? nodeById.get(n.parent) : undefined; while (p && p.kind !== 'room') p = p.parent ? nodeById.get(p.parent) : undefined; return p; };
  const boundEntities = new Set<string>(), claimedAreas = new Set<string>();

  for (const n of model.nodes) for (const b of n.entities ?? []) boundEntities.add(b.entity);
  const unplacedBy = new Map<string, { category: Category; id: string }>();   // unbound node id -> category, for the steps

  for (const n of model.nodes) {
    const c = nodeCategory(n, cls);
    if (!c) continue;
    const row = rows.get(c)!;
    row.modelled++;
    if (n.kind === 'room') {
      if (n.area) {
        if (!areasRead || areas.has(n.area)) { row.bound++; claimedAreas.add(n.area); }
        else { row.unresolved++; row.ids.unresolved.push(n.id); }
      } else if (n.uninstrumented) { row.excluded++; row.ids.excluded.push(n.id); }
      else { row.unbound++; row.ids.unbound.push(n.id); unplacedBy.set(n.id, { category: c, id: n.id }); }
      continue;
    }
    const ents = n.entities ?? [];
    if (ents.length) {
      if (!entitiesRead || ents.some(b => entities.has(b.entity))) row.bound++;
      else { row.unresolved++; row.ids.unresolved.push(n.id); }
    } else if (n.uninstrumented) { row.excluded++; row.ids.excluded.push(n.id); }
    else { row.unbound++; row.ids.unbound.push(n.id); unplacedBy.set(n.id, { category: c, id: n.id }); }
  }

  // HA only: entities of a tracked kind that no house thing binds
  const placed: { category: Category; area: string | null; id: string }[] = [];
  if (entitiesRead) for (const e of snap.entities as SnapEntity[]) {
    if (e.disabled || e.hidden || e.entity_category || NOISE.has(e.domain) || boundEntities.has(e.entity_id) || isOwnEntity(e)) continue;
    const c = entityCategory(e.entity_id, e.device_class);
    if (!c) continue;
    const area = e.area_id ?? (e.device_id ? deviceArea.get(e.device_id) ?? null : null);
    rows.get(c)!.haOnly++; rows.get(c)!.ids.haOnly.push(e.entity_id);
    placed.push({ category: c, area, id: e.entity_id });
  }
  if (areasRead) {
    const row = rows.get('areas')!;
    for (const a of snap.areas) if (!claimedAreas.has(a.area_id)) { row.haOnly++; row.ids.haOnly.push(a.area_id); }
    row.modelled = claimedAreas.size; row.bound = claimedAreas.size;
  }

  // ambiguous: unbound things whose best candidate is a near tie or contested
  const ambiguousTargets: { id: string; to: string; score: number }[] = [];
  if (entitiesRead || areasRead) {
    try {
      const r = commission(model, snap);
      for (const t of r.targets) {
        const top = t.candidates[0];
        if (!top || !top.flags.some(f => f === 'ambiguous' || f === 'contested' || f === 'tied-name')) continue;
        const c = nodeCategory(nodeById.get(t.id)!, cls);
        if (!c) continue;
        rows.get(c)!.ambiguous++; rows.get(c)!.ids.ambiguous.push(t.id);
        ambiguousTargets.push({ id: t.id, to: top.id, score: top.score });
      }
    } catch { /* a snapshot commission cannot read leaves ambiguity unjudged */ }
  }

  const categories = [...rows.values()];
  for (const r of categories) {
    for (const k of Object.keys(r.ids) as (keyof CategoryReport['ids'])[]) r.ids[k].sort(byStr);
    const denom = r.modelled + r.haOnly;
    r.score = denom ? Math.round(((r.bound + r.excluded) / denom) * 100) : 100;
  }
  const sum = (k: 'modelled' | 'bound' | 'unbound' | 'unresolved' | 'excluded' | 'haOnly' | 'ambiguous') => categories.reduce((s, r) => s + r[k], 0);
  const total = { modelled: sum('modelled'), bound: sum('bound'), unbound: sum('unbound'), unresolved: sum('unresolved'), excluded: sum('excluded'), haOnly: sum('haOnly'), ambiguous: sum('ambiguous') };
  const denom = total.modelled + total.haOnly;
  const score = denom ? Math.round(((total.bound + total.excluded) / denom) * 100) : 100;

  // next steps
  const steps: NextStep[] = [];
  const areaName = (id: string | null) => (id ? areas.get(id)?.name ?? id : null);
  const nodeName = (id: string) => { const n = nodeById.get(id); const room = n ? roomOf(n) : undefined; return { n, room }; };
  const groups = new Map<string, { category: Category; area: string | null; room?: string; ids: string[] }>();
  // where to put an entity: the placement guide's room (by area or name) when it has one, else the entity's HA area
  const guideRoom = new Map<string, string>();
  if (raw) try { const gd = buildGuide(raw, snap); for (const en of [...gd.queue, ...gd.skipped]) if (en.suggest) for (const x of en.entities) guideRoom.set(x, en.suggest.roomName); } catch { /* the guide cannot read this snapshot */ }
  for (const p of placed) {
    const room = guideRoom.get(p.id), k = `${p.category}|${room ? 'room:' + room : p.area ?? ''}`;
    const g = groups.get(k) ?? { category: p.category, area: p.area, room, ids: [] as string[] }; g.ids.push(p.id); groups.set(k, g);
  }
  for (const g of groups.values()) {
    if (g.category === 'areas') continue;
    const where = g.room ? ` in the ${g.room}` : g.area ? ` in the ${areaName(g.area)}` : ' with no HA area';
    const verb = g.category === 'windows' || g.category === 'doors' ? 'bind' : 'place';
    steps.push({ text: `${verb} ${plural(g.category, g.ids.length)}${where}`, category: g.category, weight: g.ids.length, ids: g.ids.sort(byStr) });
  }
  const unplacedAreas = rows.get('areas')!.ids.haOnly;
  if (unplacedAreas.length) steps.push({ text: `give ${unplacedAreas.length === 1 ? 'a room' : `${unplacedAreas.length} rooms`} the HA area${unplacedAreas.length === 1 ? '' : 's'} ${unplacedAreas.slice(0, 3).map(a => areaName(a)).join(', ')}${unplacedAreas.length > 3 ? ', ...' : ''}`, category: 'areas', weight: unplacedAreas.length, ids: unplacedAreas });
  const unboundByRoom = new Map<string, { category: Category; room: string; ids: string[] }>();
  for (const [id, u] of unplacedBy) {
    const { n, room } = nodeName(id);
    if (!n) continue;
    if (u.category === 'rooms') { steps.push({ text: `set an HA area on the ${n.name ?? id} room (or mark it \`ha: none\`)`, category: 'rooms', weight: 2, ids: [id] }); continue; }
    if (u.category === 'windows' || u.category === 'doors') {
      const label = u.category === 'windows' ? 'window' : 'door';
      steps.push({ text: `bind the ${room?.name ? room.name + ' ' : ''}${label} contact${n.name && n.name !== n.src ? ` (${n.name})` : ''} (or mark it \`ha: none\`)`, category: u.category, weight: 2, ids: [id] });
      continue;
    }
    const k = `${u.category}|${room?.id ?? ''}`; const g = unboundByRoom.get(k) ?? { category: u.category, room: room?.name ?? 'the house', ids: [] }; g.ids.push(id); unboundByRoom.set(k, g);
  }
  for (const g of unboundByRoom.values()) steps.push({ text: `bind ${plural(g.category, g.ids.length)} in ${g.room} (or mark ${g.ids.length === 1 ? 'it' : 'them'} \`ha: none\`)`, category: g.category, weight: g.ids.length, ids: g.ids.sort(byStr) });
  for (const r of categories) for (const id of r.ids.unresolved) {
    const { n } = nodeName(id);
    const room = n ? roomOf(n) : undefined, label = n?.kind === 'opening' && (!n.name || n.name === n.src) ? `the ${room?.name ? room.name + ' ' : ''}${n.type}` : n?.name ?? id;
    steps.push({ text: `fix ${label}: its ${n?.kind === 'room' ? 'area' : 'entity'} is no longer in Home Assistant`, category: r.category, weight: 3, ids: [id] });
  }
  for (const a of ambiguousTargets) steps.push({ text: `choose the entity for ${nodeById.get(a.id)?.name ?? a.id}: ${a.to} is a near tie with another`, category: nodeCategory(nodeById.get(a.id)!, cls)!, weight: 2, ids: [a.id, a.to] });
  steps.sort((a, b) => b.weight - a.weight || byStr(a.text, b.text));
  return { version: 1, instance: snap.instance?.id ?? '', categories, total, score, nextSteps: steps.slice(0, 5), warnings };
}

export function completenessText(r: CompletenessReport): string {
  const pad = (s: string | number, n: number) => String(s).padStart(n);
  const lines = [`Digital twin completeness: ${r.score}%${r.instance ? ` (${r.instance})` : ''}`, '',
    'category   modelled  bound  unbound  unresolved  excluded  HA-only  ambiguous  score'];
  for (const c of r.categories) if (c.modelled || c.haOnly) lines.push(`${c.category.padEnd(10)} ${pad(c.modelled, 8)} ${pad(c.bound, 6)} ${pad(c.unbound, 8)} ${pad(c.unresolved, 11)} ${pad(c.excluded, 9)} ${pad(c.haOnly, 8)} ${pad(c.ambiguous, 10)} ${pad(c.score + '%', 6)}`);
  const t = r.total;
  lines.push(`${'total'.padEnd(10)} ${pad(t.modelled, 8)} ${pad(t.bound, 6)} ${pad(t.unbound, 8)} ${pad(t.unresolved, 11)} ${pad(t.excluded, 9)} ${pad(t.haOnly, 8)} ${pad(t.ambiguous, 10)} ${pad(r.score + '%', 6)}`);
  if (r.nextSteps.length) { lines.push('', 'Next steps:'); r.nextSteps.forEach((s, i) => lines.push(`  ${i + 1}. ${s.text}`)); }
  if (r.warnings.length) lines.push('', ...r.warnings.map(w => `note: ${w}`));
  return lines.join('\n');
}

/** The health issue lines for the report (source `completeness`), only when something is missing. */
export function completenessHealth(r: CompletenessReport): { code: string; message: string; ids: string[]; action: string; severity: 'info' }[] {
  if (r.score >= 100 && !r.total.unresolved) return [];
  return [{ code: 'twin-completeness', message: `digital twin ${r.score}% complete: ${r.total.unbound} unbound, ${r.total.unresolved} dead binding(s), ${r.total.haOnly} HA-only, ${r.total.excluded} marked ha: none`,
    ids: r.nextSteps.flatMap(s => s.ids).slice(0, 10), action: r.nextSteps[0] ? `Start with: ${r.nextSteps[0].text}. Details: completeness <house> --snapshot <file>.` : 'Run completeness <house> --snapshot <file>.', severity: 'info' }];
}
