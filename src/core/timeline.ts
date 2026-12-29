// Q6 (#328) · The physical timeline of a house: when it was built, what changed since and what is planned, and the house
// as it physically was or will be at a date. Sources, nothing invented:
//   - `timeline.built` in the house file (original construction), and `timeline.events` (dated changes known only as a
//     note: no geometry, so the house before them is reported unknown);
//   - renovation alternatives (B8/H1) with `status: done` and a `date`: already in the house file, undone (their change
//     merged back, alt -> base) to reconstruct the house before them;
//   - `installs:` histories (#319): the device in each place at the date;
//   - alternatives with `status: scheduled|approved|proposed` and `planned`: future phases, taken on (base -> alt) in date
//     order; everything they add is tagged with its phase and status, so views and drawings style proposals apart.
// The house file is the present. Anything not recorded is assumed to have stood since it was built. Pure: texts in, a
// house out; nothing is written, so the house file, its build and what is published stay exactly as they are.
import { parse } from 'yaml';
import { diffElements, elements, mergeAlt } from './alternatives.ts';
import { HouseDocument, type Path } from './document.ts';
import { loadHouse, problemText } from './index.ts';
import { UNKNOWN_DATE, dateOf, installsOf } from './installs.ts';
import { LISTS } from './normalize.ts';
import { renovation, type PhaseMarks } from './renovation.ts';
import type { House } from './spec.ts';

export type PhaseStatus = 'done' | 'scheduled' | 'approved' | 'proposed';
export const PHASE_STATUSES: PhaseStatus[] = ['done', 'scheduled', 'approved', 'proposed'];
/** An alternative as the timeline needs it: its base text and its own text (ops replayed). */
export interface TimelinePhase { name: string; status?: PhaseStatus; date?: string; planned?: string; base: string; text: string }

export interface TimelineEvent {
  date: string | null;                         // YYYY[-MM[-DD]]; null: not dated (listed last)
  kind: 'built' | 'change' | 'note' | 'install' | 'removed' | 'phase';
  status: PhaseStatus;                         // done for everything in the past
  what: string;
  alt?: string; src?: string; entity?: string;
}
export interface Unknown { date?: string; what: string }
export interface Tag { alt: string; status: Exclude<PhaseStatus, 'done'>; planned: string }
export interface HouseAt {
  at: string;
  built: string | null;
  exists: boolean;                             // false before the house was built (text and house are then the present ones)
  text: string;                                // the house file as it was / will be (never written anywhere)
  house: House;
  undone: string[];                            // done phases taken back (latest first)
  applied: Tag[];                              // future phases taken on (in date order)
  /** What the future phases add (marks on `house`) and remove (marks on the present house), for drawing --phase. */
  added: PhaseMarks; removed: PhaseMarks;
  /** Every added element by its mark id (wall src, `<wall src>:<i>`, `<floor>/<room key>`, item src): its phase. */
  tags: Record<string, Tag>;
  /** The added elements of phases that are only `proposed` (not approved or scheduled): drawn dashed. */
  proposals: PhaseMarks;
  unknowns: Unknown[];
}

export class TimelineError extends Error {}

const DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
/** A date as written (a YAML number or Date too), checked. */
export function timelineDate(v: unknown, what = 'date'): string {
  const d = typeof v === 'number' ? String(v) : dateOf(v);
  if (!d || !DATE.test(d)) throw new TimelineError(`${what}: YYYY, YYYY-MM or YYYY-MM-DD, not '${v}'`);
  return d;
}
const loose = (v: unknown): string | null => { try { return v == null ? null : timelineDate(v); } catch { return null; } };
/** The first and the last moment a date stands for, as comparable strings ("2031-06" -> 2031-06-00 .. 2031-06-99). */
const start = (d: string) => (d + '-00-00').slice(0, 10);
const end = (d: string) => (d + '-99-99').slice(0, 10);
/** Something dated `d` has happened by the end of `at`. */
const by = (d: string, at: string) => start(d) <= end(at);

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const empty = (): PhaseMarks => ({ walls: [], openings: [], rooms: [], items: [] });

/** Every element of the raw house with an `installs:` list, by its path. */
function withInstalls(raw: unknown): { path: Path; el: Obj }[] {
  const out: { path: Path; el: Obj }[] = [];
  const walk = (v: unknown, p: Path) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...p, i]));
    else if (isObj(v)) {
      if (Array.isArray(v.installs)) out.push({ path: p, el: v });
      for (const [k, x] of Object.entries(v)) if (k !== 'installs' && (isObj(x) || Array.isArray(x))) walk(x, [...p, k]);
    }
  };
  walk(raw, []);
  return out;
}
const pathText = (raw: any, p: Path) => {
  let s = '', rest = p;
  if (p[0] === 'floors' && typeof p[1] === 'number') { s = String(raw?.floors?.[p[1]]?.id ?? p[1]); rest = p.slice(2); }
  for (const k of rest) s += typeof k === 'number' ? `[${k}]` : (s ? '.' : '') + k;
  return s;
};

function timelineOf(raw: any): { built: string | null; notes: { date: string; note: string }[] } {
  const t = isObj(raw?.timeline) ? raw.timeline : {};
  const notes = (Array.isArray(t.events) ? t.events : []).flatMap((e: unknown) => {
    const d = isObj(e) ? loose(e.date) : null;
    return d && typeof (e as Obj).note === 'string' ? [{ date: d, note: (e as Obj).note as string }] : [];
  });
  return { built: loose(t.built), notes };
}
const phaseDate = (p: TimelinePhase) => loose(p.status === 'done' ? p.date : p.planned);

/** Every dated event, oldest first (undated ones last): built, recorded changes, devices, future phases. */
export function timelineEvents(text: string, phases: TimelinePhase[]): TimelineEvent[] {
  const raw = parse(text), { built, notes } = timelineOf(raw), out: TimelineEvent[] = [];
  out.push({ date: built, kind: 'built', status: 'done', what: built ? 'built' : 'built (date not recorded: timeline.built)' });
  for (const n of notes) out.push({ date: n.date, kind: 'note', status: 'done', what: n.note });
  for (const p of phases) {
    if (!p.status) continue;
    const d = phaseDate(p);
    out.push({ date: d, kind: p.status === 'done' ? 'change' : 'phase', status: p.status, alt: p.name,
      what: `${p.name}: ${diffElements(parse(p.base), parse(p.text)).length} element change(s)${d ? '' : p.status === 'done' ? ' (no date)' : ' (not planned yet)'}` });
  }
  for (const { path, el } of withInstalls(raw)) {
    const src = pathText(raw, path), list = installsOf(el.installs);
    for (const i of list) {
      if (i.from) out.push({ date: i.from, kind: 'install', status: 'done', src, entity: i.entity, what: `${src}: ${i.device ?? i.entity} installed${i.confirmed === false ? ' (not confirmed)' : ''}` });
      if (i.to && !list.some((j) => j !== i && j.from === i.to)) out.push({ date: i.to === UNKNOWN_DATE ? null : i.to, kind: 'removed', status: 'done', src, entity: i.entity, what: `${src}: ${i.device ?? i.entity} removed` });
    }
  }
  const key = (e: TimelineEvent) => (e.date == null ? '~' : start(e.date));
  const rank = { built: 0, note: 1, change: 1, removed: 2, install: 3, phase: 4 };
  return out.map((e, i) => ({ e, i })).sort((a, b) => (key(a.e) < key(b.e) ? -1 : key(a.e) > key(b.e) ? 1 : rank[a.e.kind] - rank[b.e.kind] || a.i - b.i)).map((x) => x.e);
}

/** The installs of every place as they were at `at`: the device then in place becomes the current, confirmed one. */
function installsAt(text: string, at: string, unknowns: Unknown[]): string {
  const doc = HouseDocument.parse(text), raw = doc.raw();
  let changed = false;
  for (const { path, el } of withInstalls(raw)) {
    const list = installsOf(el.installs);
    if (!list.length) continue;
    const then = list.filter((i) => !i.from || by(i.from, at));
    // one removed at an unknown date gives way to any that is not
    const ended = (i: { to?: string }) => (i.to === UNKNOWN_DATE ? 0 : 1);
    const live = then.filter((i) => !(i.to && i.to !== UNKNOWN_DATE && by(i.to, at))).sort((a, b) => ended(a) - ended(b) || (start(a.from ?? '') < start(b.from ?? '') ? -1 : 1)).at(-1);
    const next = then.map((i) => {
      const o: Obj = { ...i };
      if (i === live) { delete o.to; delete o.confirmed; }
      return o;
    });
    if (!then.length) {
      const first = list.map((i) => i.from!).sort()[0];
      unknowns.push({ date: first, what: `${pathText(raw, path)}: no device recorded before ${first}` });
    }
    if (canon(next) === canon(installsOf(el.installs))) continue;
    changed = true;
    doc.set([...path, 'installs'], next);
    if (live) doc.set([...path, 'entity'], live.entity);
    else if ('entity' in el) doc.remove([...path, 'entity']);
  }
  return changed ? doc.toString() : text;
}

function load(text: string, dir?: string): House {
  const l = loadHouse(text, { dir, lenient: true });
  if (l.problems.length) throw new TimelineError(problemText(l.problems));
  return l.house;
}

/** A mark ("g.walls[4]", "g.walls[4]:0", "g.lamps[2]") as what it stands for, by geometry or uid: a mark holds a place in
 *  a list, and the places shift when a later phase takes something out. */
function sameThing(house: House): (mark: string) => string {
  const by = new Map<string, string>();
  for (const f of house.floors) {
    for (const w of f.walls) {
      const wall = JSON.stringify([f.id, w.line ?? w.rect, w.origin ?? null, w.angle ?? null, w.length ?? null, w.material, w.height ?? w.top ?? null]);
      by.set(w.src, wall);
      w.ops.forEach((o, i) => by.set(`${w.src}:${i}`, wall + JSON.stringify([o.a, o.b, o.kind, o.sill ?? null, o.head ?? null])));
    }
    for (const l of LISTS) for (const it of ((f as any)[l] ?? []) as any[]) by.set(it.src, `item ${it.uid}`);
  }
  return (mark) => by.get(mark) ?? mark;
}

/** The house as it physically was or will be at `at` (YYYY, YYYY-MM or YYYY-MM-DD: the end of that period). */
export function houseAt(text: string, phases: TimelinePhase[], at: string, opts: { dir?: string } = {}): HouseAt {
  at = timelineDate(at, 'at');
  const raw = parse(text), { built, notes } = timelineOf(raw), unknowns: Unknown[] = [];
  const result = (o: Partial<HouseAt> & { text: string }): HouseAt => ({ at, built, exists: true, house: load(o.text, opts.dir), undone: [], applied: [],
    added: empty(), removed: empty(), tags: {}, proposals: empty(), unknowns, ...o });
  if (built && end(at) < start(built)) {
    unknowns.push({ date: built, what: `the house was built in ${built}; nothing stood there before (as far as the file knows)` });
    return result({ text, exists: false });
  }
  if (!built) unknowns.push({ what: 'the construction date is not recorded (timeline.built)' });

  // the past: take back every done phase dated after `at`, latest first
  let cur = text;
  const undone: string[] = [];
  const done = phases.filter((p) => p.status === 'done');
  for (const p of done) if (!phaseDate(p)) unknowns.push({ what: `${p.name}: done, but no date: assumed before ${at}` });
  const later = done.filter((p) => phaseDate(p) && !by(phaseDate(p)!, at)).sort((a, b) => (start(phaseDate(b)!) < start(phaseDate(a)!) ? -1 : 1));
  for (const p of later) {
    const d = phaseDate(p)!, changes = diffElements(parse(p.base), parse(p.text)), B = elements(parse(p.base)), C = elements(parse(cur), parse(p.base));
    if (changes.length && changes.every((c) => canon(C.get(c.key)?.value) === canon(B.get(c.key)?.value))) { unknowns.push({ date: d, what: `${p.name}: marked done, but its changes are not in the house file (adopt it?): nothing taken back` }); continue; }
    const m = mergeAlt(p.text, p.base, cur);
    if (m.mode === 'conflict' || m.text == null) {
      unknowns.push({ date: d, what: `${p.name}: changed again after ${d} (${m.conflicts.map((c) => c.key).join(', ')}), so the house before ${d} is unknown; shown as after it` });
      break;
    }
    cur = m.text; undone.push(p.name);
  }
  for (const n of notes) if (!by(n.date, at)) unknowns.push({ date: n.date, what: `${n.note} (${n.date}): no geometry recorded, so the house before it is shown as after it` });

  // devices: the one in each place at `at`
  cur = installsAt(cur, at, unknowns);

  // the future: take on every planned phase dated by `at`, oldest first
  const future = phases.filter((p) => p.status && p.status !== 'done' && phaseDate(p) && by(phaseDate(p)!, at))
    .sort((a, b) => (start(phaseDate(a)!) < start(phaseDate(b)!) ? -1 : 1));
  const before = cur, applied: Tag[] = [], steps: { p: TimelinePhase; added: Record<keyof PhaseMarks, Set<string>> }[] = [];
  for (const p of future) {
    const m = mergeAlt(p.base, p.text, cur);
    if (m.mode === 'conflict' || m.text == null) { unknowns.push({ date: phaseDate(p)!, what: `${p.name}: conflicts with the house as it then stands (${m.conflicts.map((c) => c.key).join(', ')}): left out` }); continue; }
    const step = renovation(cur, m.text, opts), same = sameThing(step.proposed);
    steps.push({ p, added: { walls: new Set(step.added.walls.map(same)), openings: new Set(step.added.openings.map(same)), rooms: new Set(step.added.rooms), items: new Set(step.added.items.map(same)) } });
    cur = m.text; applied.push({ alt: p.name, status: p.status as Tag['status'], planned: phaseDate(p)! });
  }
  if (!applied.length) return result({ text: cur, undone });
  const r = renovation(before, cur, opts), tags: Record<string, Tag> = {}, proposals = empty(), same = sameThing(r.proposed);
  for (const kind of ['walls', 'openings', 'rooms', 'items'] as const) {
    for (const id of r.added[kind]) {
      const s = [...steps].reverse().find((x) => x.added[kind].has(kind === 'rooms' ? id : same(id))) ?? steps.find((x) => x.p.status === 'proposed') ?? steps.at(-1)!;
      tags[id] = { alt: s.p.name, status: s.p.status as Tag['status'], planned: phaseDate(s.p)! };
      if (s.p.status === 'proposed') proposals[kind].push(id);
    }
  }
  return result({ text: cur, house: r.proposed, undone, applied, added: r.added, removed: r.demolish, tags, proposals });
}
