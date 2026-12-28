import { lenRaw } from './display-units.ts';
// D6 · One project health report. Pure: the checks' plain results go in, one list of issues comes out, so the CLI
// (`health`) and a later editor Problems list show the same thing. Nothing here reads files or the clock.
// Each issue: a stable id (to tell new from old), severity, the affected ids, a suggested action and a Go-to target.

export type Severity = 'error' | 'warning' | 'info';
export type HealthSource = 'load' | 'strict' | 'geometry' | 'clearance' | 'asset' | 'terrain' | 'ha' | 'troubleshoot' | 'publish' | 'drift' | 'completeness';
/** Where the editor or an agent should look: an item/wall/room id, a floor, a file, or a YAML path. */
export interface GoTo { kind: 'id' | 'floor' | 'file' | 'yaml'; id?: string; floor?: string; path?: string }
export interface HealthIssue {
  id: string;                    // stable across runs for the same problem: code + affected ids (or message)
  source: HealthSource;
  severity: Severity;
  code: string;
  message: string;
  ids: string[];                 // affected item/wall/room/asset ids, sorted
  action: string;
  goto: GoTo;
}

/** The slice of each existing check the report reads (structural, so the real results fit). */
export interface HealthInput {
  /** loadHouse warnings; the same ones `check --strict` turns into a failure. */
  warnings?: string[];
  /** unknownMaterials() as text lines; `check --strict` fails on these too. */
  unknownMaterials?: { text: string; at: string }[];
  /** `query violations` matches. */
  violations?: {
    floor: string;
    overlaps?: { a: string; b: string; depth: number }[];
    doors?: { door: string; name?: string; by: { id: string; zone: string; depth: number }[] }[];
    outside?: { id: string; kind: string }[];
    inWalls?: { id: string; wall: string; depth: number }[];
    walls?: { code: string; severity: string; walls: string[]; message: string }[];
  }[];
  /** inventory() result. */
  inventory?: {
    assets: { path: string; usedAt: string[]; status: 'ok' | 'missing' | 'unsafe'; duplicateOf?: string[] }[];
    library: { model: string; usedAt: string[]; found: boolean }[];
    unused: string[];
  };
  /** findProblems() of the home graph; only given when an HA snapshot was. */
  graph?: {
    ambiguous: { from: string; to: string; type: string; ambiguity?: { reason: string; candidates: string[] } }[];
    unresolved: { from: string; to: string; type: string }[];
    stale: string[];
    warnings: string[];
  };
  /** troubleshoot() of the same snapshot (H8, #267): problem devices and shared incidents. Only given when an HA snapshot was. */
  troubleshoot?: {
    incidents: { id: string; cause: string; confidence: string; summary: string; evidence: string[]; devices: string[] }[];
    devices: { device: string; name: string; place: { floor: string | null; room: string | null }; observations: { entity: string; kind: string; text: string }[]; causes: { cause: string; confidence: string; incident?: string }[] }[];
  };
  /** Parcel setback check (`site.parcel`, #253): each building's status against the parcel and its setbacks. */
  parcel?: { building: string | null; status: 'ok' | 'setback' | 'outside'; minDistance: number; nearestEdge: number; short: number; setback: number }[];
  /** The owner's limits (site.limits, #687) not met, not checkable or naming a building that is not there. */
  limits?: { code: 'limit-not-met' | 'limit-unknown' | 'limit-no-building'; message: string; ids: string[] }[];
  /** Paths and driveways steeper than their profile's max_slope (#380): the chainage range and the slope found (percent). */
  slopes?: { id: string; name: string; type: string; from: number; to: number; slope: number; limit: number }[];
  /** K12 drift findings (core/drift.ts driftHealth); only given with a snapshot. */
  drift?: { code: string; message: string; ids?: string[]; action: string; severity: Severity }[];
  /** O3 twin completeness (core/completeness.ts completenessHealth); only given with a snapshot. */
  completeness?: { code: string; message: string; ids?: string[]; action: string; severity: Severity }[];
  /** stairwellProblems() (core/overlay.ts, #226): a stair and its opening on the floor above out of line. */
  stairwells?: { stair: string; floor: string; upper: string; offset: number; message: string }[];
  /** houseChecks() (core/house-checks.ts, #580): things far off, floors in the same height. */
  checks?: { code: string; message: string; ids: string[]; floor?: string }[];
  /** sameOutlines() (core/house-checks.ts, #862): rooms of one floor with the same outline. */
  sameRooms?: { floor: string; message: string; ids: string[] }[];
  /** openingOverlaps() (core/house-checks.ts, #625): openings in one wall that overlap in span and height. */
  openingOverlaps?: { floor: string; wall: string; message: string; ids: string[] }[];
  /** doorFormIssues() (core/door-form-checks.ts, #357): sliding, pocket and double doors that do not fit well. */
  doorForms?: { code: string; floor: string; id: string; message: string }[];
  /** Layout and terrain-pad findings (what `check` prints as warnings): blocked doors, door swings that hit each other, covered windows. */
  layout?: { message: string; ref: string }[];
  /** Publishing readiness: no check exists yet, so the CLI passes nothing. */
  publish?: { code: string; message: string; ids?: string[]; action: string; severity: Severity }[];
}

export interface HealthReport {
  version: 1;
  counts: { error: number; warning: number; info: number; total: number };
  /** `check --strict` would fail: a loader (incl. terrain) warning or an unknown material. */
  strictFails: boolean;
  issues: HealthIssue[];
}

const model = (id: string) => id.replace(/^model:/, '').replace(/^ha:[^:]*:\w+:/, '');
const yamlPath = (m: string) => /^[\w.[\]]+/.exec(m)?.[0] ?? '';
const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export function healthReport(input: HealthInput): HealthReport {
  const out: HealthIssue[] = [];
  const add = (source: HealthSource, severity: Severity, code: string, message: string, ids: string[], action: string, goto: GoTo, key?: string) => {
    const sorted = [...new Set(ids)].sort();
    out.push({ id: `${code}:${code.startsWith('limit-') ? message : sorted.join(',') || key || message}`, source, severity, code, message, ids: sorted, action, goto });
  };

  for (const w of input.warnings ?? []) {
    const p = yamlPath(w);
    if (/terrain/i.test(w)) add('terrain', 'warning', 'terrain-warning', w, [], 'Fix or move the terrain control lines or points named, then run check again.', { kind: 'yaml', path: p }, w);
    else add('load', 'warning', 'load-warning', w, [], 'Fix the key named (it is not read, or is doubtful), then run check --strict.', { kind: 'yaml', path: p }, w);
  }
  for (const c of input.checks ?? []) add('geometry', 'warning', c.code, c.message, c.ids, c.code === 'far-off' ? 'Move it back, or delete it.' : 'Raise the upper floor, or lower the height of the floor below.', c.ids[0] && c.floor ? { kind: 'id', id: c.ids[0], floor: c.floor } : { kind: 'floor', floor: c.ids[c.ids.length - 1] ?? '' }, c.message);
  for (const r of input.sameRooms ?? []) add('geometry', 'warning', 'same-room-outline', r.message, r.ids, 'Delete the room that is not meant, or give it its own outline.', { kind: 'id', id: r.ids[r.ids.length - 1]!, floor: r.floor }, r.message);
  for (const o of input.openingOverlaps ?? []) add('geometry', 'error', 'opening-overlap', o.message, o.ids, 'Move or resize one of the openings, or raise one above the other.', { kind: 'id', id: o.wall, floor: o.floor }, o.message);
  for (const d of input.doorForms ?? []) add('geometry', 'warning', d.code, d.message, [d.id], 'Slide it the other way, move the door or the other opening, or choose another door style.', { kind: 'id', id: d.id, floor: d.floor }, d.message);
  for (const l of input.layout ?? []) add('geometry', 'warning', 'layout', l.message, [l.ref], 'Move the item or door, or change the swing; all of them: home-studio tour.', { kind: 'id', id: l.ref }, l.message);
  for (const m of input.unknownMaterials ?? []) add('strict', 'error', 'unknown-material', m.text, [], 'Use a builder material id or a "#rrggbb" colour, or add the material under materials:.', { kind: 'yaml', path: m.at }, m.text);

  for (const v of input.violations ?? []) {
    const f: GoTo = { kind: 'floor', floor: v.floor };
    for (const o of v.overlaps ?? []) add('clearance', 'warning', 'overlap', `${o.a} overlaps ${o.b} by ${lenRaw(o.depth)}`, [o.a, o.b], 'Move one of them apart or mark one as built in.', { kind: 'id', id: o.a, floor: v.floor });
    for (const d of v.doors ?? []) add('clearance', 'warning', 'door-blocked', `${d.name || d.door} swing or approach is blocked by ${d.by.map(b => b.id).join(', ')}`, [d.door, ...d.by.map(b => b.id)], 'Move the item out of the door zone.', { kind: 'id', id: d.door, floor: v.floor });
    for (const o of v.outside ?? []) add('geometry', 'warning', 'outside-rooms', `${o.id} (${o.kind}) is not inside any room`, [o.id], 'Move it into a room or add a room around it.', { kind: 'id', id: o.id, floor: v.floor });
    for (const w of v.inWalls ?? []) add('clearance', 'warning', 'in-wall', `${w.id} intrudes ${lenRaw(w.depth)} into wall ${w.wall}`, [w.id, w.wall], 'Move the item off the wall.', { kind: 'id', id: w.id, floor: v.floor });
    for (const w of v.walls ?? []) add('geometry', w.severity === 'error' ? 'error' : 'warning', `wall-${w.code}`, w.message, w.walls, 'Fix the wall endpoints or joins named.', w.walls[0] ? { kind: 'id', id: w.walls[0], floor: v.floor } : f, w.message);
  }

  for (const b of input.parcel ?? []) {
    if (b.status === 'ok') continue;
    const who = b.building ?? 'the house', id = `building:${b.building ?? 'house'}`;
    const msg = b.status === 'outside'
      ? `${who} crosses or lies outside the parcel boundary`
      : `${who} is ${lenRaw(b.minDistance)} from parcel edge ${b.nearestEdge}, ${lenRaw(b.short)} inside its ${lenRaw(b.setback)} setback`;
    add('geometry', b.status === 'outside' ? 'error' : 'warning', b.status === 'outside' ? 'parcel-outside' : 'setback-encroachment', msg, [id],
      'Move the building, or change site.parcel.setbacks. Details: query <house> setbacks.', { kind: 'yaml', path: 'site.parcel' });
  }

  for (const l of input.limits ?? []) add('geometry', 'warning', l.code, l.message, l.ids,
    l.code === 'limit-no-building' ? 'Build it, or change the limit (limit.set).' : l.code === 'limit-unknown' ? 'Give what is missing (the message says what), or check it by hand.' : 'Change the building, or change the limit (limit.set) if the rule is wrong.',
    { kind: 'yaml', path: 'site.limits' }, l.message);

  const slopeBy = new Map<string, NonNullable<HealthInput['slopes']>>();
  for (const v of input.slopes ?? []) slopeBy.set(v.id, [...(slopeBy.get(v.id) ?? []), v]);
  for (const [id, vs] of slopeBy) {   // one issue per path, every stretch in it
    const r = (x: number) => Math.round(x * 10) / 10;
    const parts = vs.map((v) => `${r(Math.abs(v.slope))} % ${v.slope > 0 ? 'uphill' : 'downhill'} from ${r(v.from)} to ${r(v.to)} m along it`);
    add('geometry', 'warning', 'path-too-steep', `${vs[0].type} ${vs[0].name} is steeper than its ${vs[0].limit} % limit: ${parts.join('; ')}`, [id],
      'Move its stations (profile.stations), lengthen the path, or add a landing; details: query <house> profile <id>.', { kind: 'id', id });
  }

  for (const s of input.stairwells ?? []) add('geometry', 'warning', 'stairwell-misaligned', s.message, [s.stair, s.upper], 'Move the stair, or the opening in the rooms of the floor above, until their edges line up.', { kind: 'id', id: s.stair, floor: s.floor });

  const inv = input.inventory;
  if (inv) {
    const seen = new Set<string>();
    for (const a of inv.assets) {
      const at = a.usedAt[0] ?? '';
      if (a.status === 'missing') add('asset', 'error', 'asset-missing', `${a.path} is missing`, [a.path], 'Put the file in the project, or relink the references to a file that exists.', { kind: 'yaml', path: at });
      else if (a.status === 'unsafe') add('asset', 'error', 'asset-unsafe', `${a.path} is not a safe project-relative path`, [a.path], 'Point the reference at a file inside the project folder.', { kind: 'yaml', path: at });
      else if (a.duplicateOf?.length) {
        const group = [a.path, ...a.duplicateOf].sort();
        if (seen.has(group.join())) continue;
        seen.add(group.join());
        add('asset', 'info', 'asset-duplicate', `${group.join(', ')} have identical content`, group, 'Relink the references to one file and delete the copies.', { kind: 'yaml', path: at });
      }
    }
    for (const l of inv.library) if (!l.found) add('asset', 'warning', 'library-model-unknown', `${l.model} is not in the library`, [l.model], 'Choose a model that is in the library.', { kind: 'yaml', path: l.usedAt[0] ?? '' });
    for (const u of inv.unused) add('asset', 'info', 'asset-unused', `${u} is not used by the house`, [u], 'Delete it, or use it.', { kind: 'file', path: u });
  }

  const g = input.graph;
  if (g) {
    for (const e of g.unresolved) add('ha', 'warning', 'ha-unknown-entity', `${model(e.from)} is bound to ${model(e.to)}, which is not in the Home Assistant snapshot`, [model(e.from), model(e.to)], 'Rebind it to an existing entity, or refresh the snapshot.', { kind: 'id', id: model(e.from) });
    for (const e of g.ambiguous) add('ha', 'warning', 'ha-ambiguous-link', `${model(e.from)} -> ${model(e.to)}: ${e.ambiguity?.reason ?? 'several targets fit'}`, [model(e.from), ...(e.ambiguity?.candidates ?? []).map(model)], 'Confirm the link by its id.', { kind: 'id', id: model(e.from) });
    for (const i of g.stale) add('ha', 'info', 'ha-stale', `Home Assistant instance ${i} is stale or offline in the snapshot`, [i], 'Take a fresh snapshot.', { kind: 'file', path: i });
    for (const w of g.warnings) add('ha', 'warning', 'ha-graph-warning', w, [], 'Check the snapshot and links named.', { kind: 'file', path: 'snapshot' }, w);
  }

  // troubleshooting: one issue per incident (not per device), one per problem device no incident explains. An entity the
  // graph already reports as missing from the snapshot (ha-unknown-entity) is not reported a second time.
  const t = input.troubleshoot;
  if (t) {
    const missing = new Set(out.filter(i => i.code === 'ha-unknown-entity').flatMap(i => i.ids));
    const byDevice = new Map(t.devices.map(d => [d.device, d]));
    const entitiesOf = (devs: string[]) => [...new Set(devs.flatMap(k => byDevice.get(k)?.observations.filter(o => o.kind !== 'battery' && o.kind !== 'signal').map(o => o.entity) ?? []))];
    const covered = new Set<string>();
    const goto = (devs: string[]): GoTo => { const p = byDevice.get(devs[0] ?? '')?.place; return p?.floor ? { kind: 'floor', floor: p.floor } : { kind: 'file', path: 'snapshot' }; };
    for (const inc of t.incidents) {
      inc.devices.forEach(k => covered.add(k));
      const ents = entitiesOf(inc.devices).filter(e => !missing.has(e));
      if (!ents.length && inc.devices.some(k => byDevice.has(k))) continue;
      add('troubleshoot', inc.confidence === 'high' ? 'warning' : 'info', 'ha-incident', `${inc.cause}: ${inc.summary} (${inc.confidence} confidence)`, ents.length ? ents : inc.devices,
        'Check the hub, router or integration named; details: troubleshoot <house> --snapshot <file>.', goto(inc.devices), inc.id);
    }
    for (const d of t.devices) {
      if (covered.has(d.device) || d.causes.some(c => c.incident)) continue;
      const ents = [...new Set(d.observations.filter(o => o.kind !== 'battery' && o.kind !== 'signal').map(o => o.entity))].filter(e => !missing.has(e));
      if (!ents.length) continue;
      add('troubleshoot', 'info', 'ha-device-problem', `${d.name}: ${d.observations.map(o => o.text).join('; ')}${d.causes[0] ? ` (likely: ${d.causes[0].cause})` : ''}`, ents,
        'Check the device; details: troubleshoot <house> --snapshot <file>.', goto([d.device]), d.device);
    }
  }

  // a binding the graph already reports as missing (ha-unknown-entity) is not reported again as drift-removed.
  const missingAll = new Set(out.filter(i => i.code === 'ha-unknown-entity').flatMap(i => i.ids));
  for (const p of input.drift ?? []) if (!(p.code === 'drift-removed' && (p.ids ?? []).some(x => missingAll.has(x)))) add('drift', p.severity, p.code, p.message, p.ids ?? [], p.action, { kind: 'id', id: p.ids?.[0] });
  for (const p of input.completeness ?? []) add('completeness', p.severity, p.code, p.message, p.ids ?? [], p.action, { kind: 'id', id: p.ids?.[0] });
  for (const p of input.publish ?? []) add('publish', p.severity, p.code, p.message, p.ids ?? [], p.action, { kind: 'id', id: p.ids?.[0] });

  const seenId = new Set<string>();
  const issues = out.filter(i => !seenId.has(i.id) && !!seenId.add(i.id))
    .sort((a, b) => order[a.severity] - order[b.severity] || (a.source < b.source ? -1 : a.source > b.source ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const n = (s: Severity) => issues.filter(i => i.severity === s).length;
  return { version: 1, counts: { error: n('error'), warning: n('warning'), info: n('info'), total: issues.length }, strictFails: issues.some(i => i.source === 'load' || i.source === 'terrain' || i.source === 'strict'), issues };
}

/** Issues whose id is not in `known` (the ids of an earlier report), and how many earlier ones are gone. */
export function newSince(report: HealthReport, known: readonly string[]): { issues: HealthIssue[]; resolved: number } {
  const had = new Set(known), now = new Set(report.issues.map(i => i.id));
  return { issues: report.issues.filter(i => !had.has(i.id)), resolved: known.filter(k => !now.has(k)).length };
}
