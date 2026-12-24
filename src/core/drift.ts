// K12 · Drift: what changed between the house model, Home Assistant and the published build. Pure: a model, confirmed
// links, an HA snapshot (K1), optionally the build the house would produce now and the deployed manifest (E7) go in;
// classified findings come out. No files, network or clock (`now` is an input, else the snapshot's own time).
// Two kinds of drift, kept apart:
//   HA side     ok | renamed | removed | new | stale | temporarily-unavailable   (a binding or entity vs the registries)
//   model side  unpublished-model-change                                        (the house vs the deployed build)
// A rename is matched by registry identity: the entity registry id or unique_id (+platform) the link (or an earlier
// snapshot) recorded for the old entity_id; `unique_id` on a ConfirmedLink is optional and read when present.
import type { ConfirmedLink, GraphModel } from './home-graph.ts';
import { planPublish, type BuildManifest, type PublishPlan } from './publish-plan.ts';
import { STALE_AFTER_MS } from './troubleshoot.ts';
import { replacementFor } from './installs.ts';

export type DriftCategory = 'ok' | 'renamed' | 'removed' | 'new' | 'stale' | 'temporarily-unavailable' | 'unpublished-model-change';
export type DriftTarget = 'health' | 'commission' | 'publish';
export type DriftSource = 'model' | 'link' | 'deployed' | 'snapshot';
export interface DriftLink extends ConfirmedLink { unique_id?: string; platform?: string; registry_id?: string }

export interface DriftFinding {
  id: string;
  category: Exclude<DriftCategory, 'ok'>;
  severity: 'warning' | 'info';
  /** The model node (or the confirmed link's `from`) that holds the binding; null for an unbound entity. */
  subject: string | null;
  entity: string;
  /** renamed: the new entity_id. */
  to?: string;
  /** removed: a new entity of the same kind in the same HA area that may be the device now in its place (#319). Only a
   *  suggestion: `home-studio replace`, then `confirm`, applies it. */
  replacement?: { entity: string; reason: string };
  role?: string;
  source: DriftSource;
  evidence: string[];
  action: { target: DriftTarget; text: string };
}
export interface ModelDrift {
  status: 'in-sync' | 'changed' | 'not-deployed' | 'unknown';
  deployed: string | null;
  draft: string | null;
  files: { added: string[]; changed: string[]; removed: string[] };
  bindings: { added: string[]; removed: string[] };
}
export interface DriftReport {
  version: 1;
  counts: Record<DriftCategory, number>;
  findings: DriftFinding[];
  model: ModelDrift;
  /** What could not be judged, in words (a registry that was not read, a stale snapshot). */
  notes: string[];
}
export interface DriftInput {
  model: GraphModel;
  links?: DriftLink[];
  /** K1's snapshot (home-studio/ha-snapshot), read loosely. */
  snapshot: any;
  /** An earlier snapshot: gives the registry identity of an entity_id that has since changed. */
  previous?: any;
  /** The build the house would give now (publish draft manifest) and the one deployed. */
  draft?: BuildManifest | null;
  deployed?: BuildManifest | null;
  now?: number;
  staleAfterMs?: number;
}

const DEVICE_DOMAINS = new Set(['light', 'cover', 'lock', 'binary_sensor', 'switch']);
const key = (e: { platform?: string | null; unique_id?: string | null }) => (e.unique_id ? `${e.platform ?? ''}:${e.unique_id}` : null);
const ent = (snap: any): any[] => snap?.entities ?? [];

export function drift(inp: DriftInput): DriftReport {
  const snap = inp.snapshot, staleMs = inp.staleAfterMs ?? STALE_AFTER_MS;
  const t = Date.parse(String(snap?.updatedAt ?? snap?.fetchedAt ?? ''));
  const now = inp.now ?? (Number.isFinite(t) ? t : Date.now());
  const notes: string[] = [];
  const findings: DriftFinding[] = [];
  const counts: Record<DriftCategory, number> = { ok: 0, renamed: 0, removed: 0, new: 0, stale: 0, 'temporarily-unavailable': 0, 'unpublished-model-change': 0 };
  const caps = snap?.capabilities ?? {};
  const registryRead = !caps.entities || caps.entities.status === 'available';
  if (!registryRead) notes.push(`the entity registry was not read (${caps.entities.status}): renamed, removed and new cannot be judged`);
  if (snap?.stale || (snap?.connection && snap.connection.status !== 'connected')) notes.push(`the snapshot is the last known data (connection ${snap?.connection?.status ?? 'stale'}): re-take it before acting on removed or unavailable`);

  const cur = new Map<string, any>(ent(snap).map((e) => [String(e.entity_id), e]));
  const states = new Map<string, any>((snap?.states ?? []).map((s: any) => [String(s.entity_id), s]));
  const byRegId = new Map<string, any>(), byUnique = new Map<string, any>();
  for (const e of cur.values()) { if (e.id) byRegId.set(String(e.id), e); const k = key(e); if (k) byUnique.set(k, e); }
  const prevBy = new Map<string, any>(ent(inp.previous).map((e) => [String(e.entity_id), e]));
  const add = (f: Omit<DriftFinding, 'id' | 'severity'> & { severity?: 'warning' | 'info' }) => {
    const sev = f.severity ?? (f.category === 'new' || f.category === 'temporarily-unavailable' ? 'info' : 'warning');
    findings.push({ ...f, severity: sev, id: `drift-${f.category}:${f.subject ?? '-'}:${f.entity}` });
    counts[f.category]++;
  };

  /** Where did this (missing) entity_id go? Matched by registry id or unique_id, never by name. */
  const renamedTo = (entity: string, link?: DriftLink): any | null => {
    const old = prevBy.get(entity);
    const cand = [link?.registry_id ? byRegId.get(link.registry_id) : null, old?.id ? byRegId.get(String(old.id)) : null,
      link?.unique_id ? byUnique.get(`${link.platform ?? old?.platform ?? ''}:${link.unique_id}`) ?? [...byUnique.values()].find((e) => e.unique_id === link.unique_id && (!link.platform || e.platform === link.platform)) : null,
      key(old ?? {}) ? byUnique.get(key(old)!) : null];
    return cand.find((e) => e && e.entity_id !== entity) ?? null;
  };
  const ageText = (ms: number) => ms >= 3600e3 ? `${(ms / 3600e3).toFixed(1)} h` : `${Math.max(1, Math.round(ms / 60e3))} min`;
  const deployedBind = new Set(inp.deployed?.bindings ?? []);

  // the bindings: the house file's (model) and the owner's confirmed links
  const binds: { subject: string; entity: string; role?: string; source: 'model' | 'link'; link?: DriftLink }[] = [];
  for (const n of inp.model.nodes) for (const b of n.entities ?? []) binds.push({ subject: n.id, entity: b.entity, ...(b.role ? { role: b.role } : {}), source: 'model' });
  for (const l of inp.links ?? []) binds.push({ subject: l.from.replace(/^model:/, ''), entity: l.entity, source: 'link', link: l });
  const seen = new Set<string>(), bound = new Set<string>(), boundDevices = new Map<string, string>();
  for (const b of binds) {
    const k = `${b.subject}|${b.entity}|${b.role ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k); bound.add(b.entity);
    const base = { subject: b.subject, entity: b.entity, ...(b.role ? { role: b.role } : {}), source: b.source as DriftSource };
    const pub = deployedBind.has(b.entity) ? [`the deployed build ${inp.deployed!.version} also binds ${b.entity}`] : [];
    const e = cur.get(b.entity), st = states.get(b.entity);
    if (!e && !st) {
      if (!registryRead) continue;
      const to = renamedTo(b.entity, b.link);
      if (to) {
        bound.add(to.entity_id);
        add({ ...base, category: 'renamed', to: to.entity_id, evidence: [`${b.entity} is gone, but registry ${to.id ? `id ${to.id}` : `unique_id ${to.unique_id}`} is now ${to.entity_id}`, ...pub],
          action: { target: 'commission', text: `Rebind ${b.subject} from ${b.entity} to ${to.entity_id} (commission proposal).` } });
      } else {
        add({ ...base, category: 'removed', evidence: [`${b.entity} is in neither the entity registry nor the states of the snapshot`, 'no registry id or unique_id matches a renamed entity', ...pub],
          action: { target: 'commission', text: `Rebind ${b.subject} to another entity, or unbind it.` } });
      }
      continue;
    }
    if (e?.device_id) boundDevices.set(String(e.device_id), b.entity);
    if (e?.disabled && !st) {
      add({ ...base, category: 'removed', evidence: [`${b.entity} is disabled in the entity registry and has no state`, ...pub], action: { target: 'commission', text: `Enable ${b.entity} in Home Assistant, or rebind ${b.subject}.` } });
      continue;
    }
    const state = st?.state ?? (e?.has_state === false ? 'unavailable' : undefined);
    const last = Date.parse(String(st?.last_changed ?? ''));
    if (state === 'unavailable' || state === 'unknown') {
      const age = Number.isFinite(last) ? now - last : null;
      if (age !== null && age <= staleMs) add({ ...base, category: 'temporarily-unavailable', evidence: [`${b.entity} is ${state} since ${ageText(age)}, under the ${ageText(staleMs)} stale limit`, ...pub], action: { target: 'health', text: 'Wait and take a fresh snapshot; nothing to change in the model.' } });
      else add({ ...base, category: 'stale', evidence: [age !== null ? `${b.entity} has been ${state} for ${ageText(age)}, over the ${ageText(staleMs)} stale limit` : `${b.entity} is ${state} and since when is not known`, ...pub], action: { target: 'health', text: `Check the device or integration behind ${b.entity}; if it is gone, rebind ${b.subject}.` } });
      continue;
    }
    // a sensor that has not reported for a long time while "available"
    const dom = b.entity.slice(0, b.entity.indexOf('.')), rep = Date.parse(String(st?.last_reported ?? st?.last_updated ?? st?.last_changed ?? ''));
    if (st && (dom === 'sensor' || (dom === 'binary_sensor' && st.last_reported)) && Number.isFinite(rep) && now - rep > staleMs) {
      add({ ...base, category: 'stale', evidence: [`${b.entity} last reported ${ageText(now - rep)} ago, over the ${ageText(staleMs)} stale limit`, ...pub], action: { target: 'health', text: `Check the device behind ${b.entity}.` } });
      continue;
    }
    counts.ok++;
  }

  // removed: a new entity of the same kind in the same area may be a replaced device (#319), never applied here
  if (registryRead) {
    const nodes = new Map(inp.model.nodes.map((n) => [n.id, n]));
    const areaOf = (id: string) => { let n = nodes.get(id); while (n && n.kind !== 'room') n = n.parent ? nodes.get(n.parent) : undefined; return n?.area ?? null; };
    const fresh = ent(snap).filter((e) => !bound.has(String(e.entity_id)) && (!inp.previous || !prevBy.has(String(e.entity_id))));
    const used = new Set<string>();
    for (const f of findings) {
      if (f.category !== 'removed' || !f.subject || f.source === 'deployed') continue;
      const old = prevBy.get(f.entity);
      const r = replacementFor({ entity: f.entity, area: old?.area_id ?? areaOf(f.subject), device_class: old?.device_class ?? old?.original_device_class ?? null }, fresh.filter((e) => !used.has(e.entity_id)));
      if (!r) continue;
      used.add(r.entity);
      f.replacement = { entity: r.entity, reason: r.reason };
      f.evidence.push(r.reason);
      f.action = { target: 'commission', text: `Possibly replaced: \`home-studio replace <house> ${f.subject} --entity ${r.entity}\`, then \`confirm\` once checked. Or rebind or unbind ${f.subject}.` };
    }
  }

  // a deployed binding the house no longer holds, and that Home Assistant no longer has: published cards show nothing
  if (registryRead) for (const b of deployedBind) {
    if (bound.has(b) || cur.has(b) || states.has(b)) continue;
    const to = renamedTo(b);
    if (to) add({ subject: null, entity: b, to: to.entity_id, category: 'renamed', source: 'deployed', evidence: [`the deployed build ${inp.deployed!.version} binds ${b}, now ${to.entity_id} in registry`], action: { target: 'publish', text: `Bind ${to.entity_id} in the house and publish.` } });
    else add({ subject: null, entity: b, category: 'removed', source: 'deployed', evidence: [`the deployed build ${inp.deployed!.version} binds ${b}, which Home Assistant no longer has`], action: { target: 'publish', text: `Remove or replace the binding in the house and publish.` } });
  }

  // new: an entity nothing binds, in a device or area that does
  if (registryRead) {
    const areaRooms = new Map<string, string>();
    for (const n of inp.model.nodes) if (n.kind === 'room' && n.area) areaRooms.set(n.area, n.id);
    for (const e of ent(snap)) {
      if (bound.has(e.entity_id) || e.hidden || e.disabled || e.entity_category) continue;
      const via = e.device_id ? boundDevices.get(String(e.device_id)) : undefined;
      const dom = String(e.domain ?? e.entity_id.slice(0, e.entity_id.indexOf('.')));
      const room = e.area_id ? areaRooms.get(e.area_id) : undefined;
      if (via) add({ subject: null, entity: e.entity_id, category: 'new', source: 'snapshot', evidence: [`${e.entity_id} is on the same device as ${via}, which the house binds`], action: { target: 'commission', text: `Consider binding ${e.entity_id} (commission).` } });
      else if (room && DEVICE_DOMAINS.has(dom)) add({ subject: room, entity: e.entity_id, category: 'new', source: 'snapshot', evidence: [`${e.entity_id} is in HA area ${e.area_id}, the area of room ${room}, and nothing binds it`], action: { target: 'commission', text: `Consider binding ${e.entity_id} (commission).` } });
    }
  }

  // model side
  const model: ModelDrift = { status: 'unknown', deployed: inp.deployed?.version ?? null, draft: inp.draft?.version ?? null, files: { added: [], changed: [], removed: [] }, bindings: { added: [], removed: [] } };
  if (inp.draft !== undefined || inp.deployed !== undefined) {
    if (!inp.draft) notes.push('no draft build given: the house was not compared with the deployed build');
    else if (!inp.deployed) model.status = 'not-deployed';
    else {
      const p: PublishPlan = planPublish(inp.draft, inp.deployed);
      model.files = { added: p.files.added.map((f) => f.path), changed: p.files.changed.map((f) => f.path), removed: p.files.removed.map((f) => f.path) };
      model.bindings = p.bindings;
      // the version names the file list's hashes, so equal versions are equal builds
      model.status = inp.draft.version === inp.deployed.version ? 'in-sync' : 'changed';
      if (model.status === 'changed') {
        const what = [...model.files.added.map((f) => `+${f}`), ...model.files.changed.map((f) => `~${f}`), ...model.files.removed.map((f) => `-${f}`)];
        add({ subject: null, entity: '', category: 'unpublished-model-change', source: 'model', severity: 'warning',
          evidence: [`the house builds ${inp.draft.version}, the deployed build is ${inp.deployed.version}`, ...(what.length ? [`files: ${what.join(', ')}`] : []),
            ...model.bindings.added.map((e) => `binding added: ${e}`), ...model.bindings.removed.map((e) => `binding removed: ${e}`)],
          action: { target: 'publish', text: 'Review with `publish plan`, then apply.' } });
      }
    }
  }
  findings.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'warning' ? -1 : 1) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { version: 1, counts, findings, model, notes };
}

/** One line and counts for `publish status`. */
export function driftSummary(r: DriftReport): { clean: boolean; counts: Partial<Record<DriftCategory, number>>; model: ModelDrift['status']; text: string } {
  const counts: Partial<Record<DriftCategory, number>> = {};
  for (const [k, v] of Object.entries(r.counts)) if (v && k !== 'ok') counts[k as DriftCategory] = v;
  const parts = Object.entries(counts).map(([k, v]) => `${v} ${k}`);
  const text = `${r.counts.ok} binding(s) ok${parts.length ? '; ' + parts.join(', ') : ''}${r.model.status === 'unknown' ? '' : `; model ${r.model.status}`}`;
  return { clean: !r.findings.some((f) => f.severity === 'warning'), counts, model: r.model.status, text };
}

/** The findings as D6 health issues (source `drift`). */
export function driftHealth(r: DriftReport): { code: string; message: string; ids: string[]; action: string; severity: 'warning' | 'info' }[] {
  return r.findings.map((f) => ({
    code: `drift-${f.category}`, severity: f.severity, ids: [f.subject, f.entity, f.to].filter((x): x is string => !!x),
    message: f.category === 'unpublished-model-change' ? `the house differs from the deployed build: ${f.evidence[0]}` : `${f.entity}${f.subject ? ` (${f.subject})` : ''}: ${f.category}${f.to ? ` -> ${f.to}` : ''}; ${f.evidence[0]}`,
    action: f.action.text,
  }));
}

/** Rebind proposals for renamed and removed bindings, as E2's edit commands (commission.bindingOps format). */
export interface DriftProposal { subject: string; kind: 'rename' | 'remove'; from: string; to?: string; ops: Record<string, unknown>[]; undo: Record<string, unknown>[]; note?: string;
  /** A removed binding whose device may have been replaced (#319): the install command to run, never applied here. */
  replace?: { entity: string; command: Record<string, unknown> } }
export function driftProposals(r: DriftReport, model: GraphModel): DriftProposal[] {
  const nodes = new Map(model.nodes.map((n) => [n.id, n]));
  const out: DriftProposal[] = [];
  for (const f of r.findings) {
    if ((f.category !== 'renamed' && f.category !== 'removed') || !f.subject) continue;
    const kind = f.category === 'renamed' ? 'rename' : 'remove';
    const base = { subject: f.subject, kind, from: f.entity, ...(f.to ? { to: f.to } : {}),
      ...(f.replacement ? { replace: { entity: f.replacement.entity, command: { op: 'install.replace', id: f.subject, entity: f.replacement.entity } } } : {}) } as const;
    const n = nodes.get(f.subject);
    if (f.source === 'link' || !n || f.role) { out.push({ ...base, ops: [], undo: [], note: f.source === 'link' ? 'a confirmed link: replace it in the links file, not in the house' : 'only the primary entity of a lamp, device or door has an edit command yet' }); continue; }
    const set = (entity: string | null) => n.type === 'lamp' ? { op: 'lamp.set', id: n.id, entity } : n.type === 'door' && n.src ? { op: 'opening.set', opening: n.src, door: { entity } } : n.kind === 'item' && n.type === 'device' ? { op: 'device.set', id: n.id, entity } : null;
    const fwd = set(f.to ?? null), back = set(f.entity);
    if (!fwd || !back) { out.push({ ...base, ops: [], undo: [], note: `no edit command for a ${n.type ?? n.kind} yet` }); continue; }
    out.push({ ...base, ops: [{ ...fwd, ...(f.to ? {} : { drop_refs: true }) }], undo: [back] });
  }
  return out;
}

export function driftText(r: DriftReport): string {
  const L = [driftSummary(r).text];
  for (const f of r.findings) L.push(`${f.severity.toUpperCase().padEnd(7)} ${f.category}: ${f.entity || 'model'}${f.to ? ` -> ${f.to}` : ''}${f.replacement ? ` (replaced by ${f.replacement.entity}?)` : ''}${f.subject ? `  (${f.subject})` : ''}\n          ${f.evidence.join('; ')}\n          -> [${f.action.target}] ${f.action.text}`);
  for (const n of r.notes) L.push(`note: ${n}`);
  return L.join('\n');
}
