// The digital house handbook (Q7, #329): plans, rooms and finishes, devices and lamps, maintenance, renovation, electrical
// circuits, materials and photos of a house, as an offline HTML folder and one PDF. Owner and contractor copies.
//
// Three steps, all pure (files are named, never read here; the CLI copies them):
//   1. handbook(input)        builds the full content; every sensitive value carries tags (location, entity, ...).
//   2. redact(hb, rules)      the contractor copy: drops or blanks whatever a rule's tags name, then scrubs the text
//                             itself for entity ids, IP and MAC addresses that slipped past the tags.
//   3. handbookHtml / handbookPdf  write it: HTML pages with relative links only; PDF pages through pdf.ts.
import { floorTitle } from '../core/outbuild.ts';
import type { House, Item, Wall } from '../core/spec.ts';
import { areaValue, areaWord, lengthValue, lengthWord, showArea, showLength } from '../core/display-units.ts';
import { roomsSchedule, finishesSchedule } from '../core/schedules.ts';
import { circuitReport, findLamp, lampAt, pointLabel, wallAxis } from '../core/electrical.ts';
import { resolveInstalls, type InstallRecord } from '../core/installs.ts';
import { instanceInfo } from '../core/inventory.ts';
import { exportFilter, type ObjectRecord, type Records } from '../core/records.ts';
import type { Renovation } from '../core/renovation.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { roomFloorArea } from '../geom/stairwell.ts';
import { Materials } from '../geom/materials.ts';
import { drawingSet } from './drawing-set.ts';
import { sheetSet } from './sheets.ts';
import { textWidth } from './drawing.ts';
import { svgsToPdf } from './pdf.ts';

export type Sensitive = 'location' | 'people' | 'entity' | 'network' | 'code' | 'security' | 'private-file' | 'private-note' | 'private-record';
export const SECTION_IDS = ['plans', 'rooms', 'devices', 'maintenance', 'renovation', 'electrical', 'materials', 'photos'] as const;
export type SectionId = (typeof SECTION_IDS)[number];
export type Copy = 'owner' | 'contractor';

export interface Link { text: string; href: string; from?: string }       // from: a local file to copy to href
export interface Val { v: string; tags?: Sensitive[]; alt?: string; swatch?: string; links?: Link[] }
export interface Row { cells: Val[]; tags?: Sensitive[] }
export interface Table { title: string; columns: string[]; rows: Row[]; note?: string; num?: number[] }
export interface Fact { label: string; value: Val }
export interface Figure { file: string; caption: string; kind: 'plan' | 'photo'; svg?: string; from?: string; tags?: Sensitive[] }
export interface Section { id: SectionId; title: string; intro?: string; facts: Fact[]; tables: Table[]; figures: Figure[] }
export interface Handbook {
  title: string; date: string; copy: Copy; cover: Fact[]; sections: Section[];
  /** Contractor copy: what each rule removed (count of values, rows, figures, links). */
  redactions?: { rule: string; what: string; removed: number }[];
}

export interface HandbookInput {
  house: House; raw: any; date?: string; address?: string;
  records?: Records;
  /** Owner's own copy: every record field (serial, price, warranty, notes ...). Default: only the public subset (#391). */
  includePrivate?: boolean;
  renovations?: { name: string; r: Renovation }[];
  sections?: readonly SectionId[];
  /** A path the house file names (relative to it) as an absolute file and whether it is private, or null (missing,
   *  outside the project, or a URL). */
  resolveFile?: (p: string) => { abs: string; private: boolean } | null;
}

// ---- redaction rules --------------------------------------------------------------------------------------------------

export interface RedactionRule { id: string; tags: Sensitive[]; what: string }
/** What a contractor copy leaves out. Each rule removes the values, rows, figures and links carrying its tag. */
export const CONTRACTOR_RULES: RedactionRule[] = [
  { id: 'location', tags: ['location'], what: 'address, map position (site.geo, latitude/longitude) and neighbourhood context' },
  { id: 'people', tags: ['people'], what: 'people: person and device-tracker entities, owner, person and presence fields' },
  { id: 'ha-entities', tags: ['entity'], what: 'Home Assistant entity and device ids' },
  { id: 'network', tags: ['network'], what: 'IP and MAC addresses, host names, Wi-Fi names' },
  { id: 'codes', tags: ['code'], what: 'alarm, lock and door codes, PINs, passwords, tokens' },
  { id: 'security-devices', tags: ['security'], what: 'alarm, camera and lock devices: only "security device" and its room are kept' },
  { id: 'private-files', tags: ['private-file'], what: 'files in private/ (record photos, receipts, measure photos)' },
  { id: 'private-notes', tags: ['private-note'], what: 'free-text notes (things, install history, records), which may name people or codes' },
  { id: 'private-records', tags: ['private-record'], what: 'record fields no export may carry (serial, purchase, warranty, service, spares) and records not released (records exportFilter)' },
];

const DOMAINS = 'light|switch|sensor|binary_sensor|climate|media_player|cover|lock|alarm_control_panel|camera|person|device_tracker|fan|vacuum|input_boolean|input_number|input_select|input_text|automation|siren|valve|water_heater|lawn_mower|humidifier|remote|zone';
/** Text the contractor copy never carries, whatever its tags: matches are replaced with '—'. */
export const TEXT_SCRUB: { id: string; re: RegExp }[] = [
  { id: 'ha-entities', re: new RegExp(`\\b(?:${DOMAINS})\\.[a-z0-9_]+\\b`, 'g') },
  { id: 'network', re: /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/g },
  { id: 'network', re: /\b[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}\b/g },
];

const NETWORK_KEYS = /^_?(ip|ipv4|ipv6|mac|host|hostname|ssid|wifi|network)$/i;
const CODE_KEYS = /^_?(code|pin|password|passcode|alarm_code|door_code|lock_code|secret|token)$/i;
const PEOPLE_KEYS = /^_?(owner|person|people|user|presence)$/i;
const NOTE_KEYS = /^_?(note|notes)$/i;
const SECURITY = /camera|alarm|lock|siren|keypad|doorbell/i;
const PEOPLE_DOMAINS = /^(person|device_tracker)\./;

// ---- helpers ----------------------------------------------------------------------------------------------------------

/** A length / area as the table shows it: as it was in metres (`same`), else converted. */
const L = (same: number, m: number) => (lengthWord() === 'm' ? same : lengthValue(m));
const A = (same: number, m2: number) => (areaWord() === 'm²' ? same : areaValue(m2));
const U = (sep: string, w: string) => (w ? sep + w : '');
const r2 = (n: number) => Math.round(n * 100) / 100;
const val = (v: unknown, tags?: Sensitive[], extra: Partial<Val> = {}): Val => ({ v: v === undefined || v === null || v === '' ? '—' : String(v), ...(tags?.length ? { tags } : {}), ...extra });
const isUrl = (s: string) => /^[a-z][a-z0-9+.-]*:/i.test(s);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '') || 'file';
const domainOf = (e: unknown) => (typeof e === 'string' && e.includes('.') ? e.slice(0, e.indexOf('.')) : '');

interface RoomFinder { (fi: number, p: [number, number] | null): string }
function roomFinder(h: House): RoomFinder {
  const geos = h.floors.map((f) => f.rooms.map((room) => {
    let geo: ReturnType<typeof roomGeometry> | null = null;
    try { geo = roomGeometry({ rects: room.rects, points: room.points }); } catch { /* unusable outline */ }
    return { label: room.name || room.key, geo };
  }));
  return (fi, p) => (p ? geos[fi]?.find((r) => r.geo?.contains(p))?.label ?? '(no room)' : '(no room)');
}
const centre = (it: Item): [number, number] | null => it.at?.length ? [it.at[0], it.at[1]] : it.rect ? [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2] : lampAt(it);

/** A wall face's finish key: n/s/e/w, left/right on an angled wall (as `finish:` names them). */
function faceOf(w: Wall, left: boolean, u: [number, number]): string {
  if (w.angle !== undefined && !w.line) return left ? 'left' : 'right';
  if (w.horiz) return (left ? u[0] >= 0 : u[0] < 0) ? 'n' : 's';
  return (left ? u[1] >= 0 : u[1] < 0) ? 'w' : 'e';
}

// ---- building ---------------------------------------------------------------------------------------------------------

export function handbook(input: HandbookInput): Handbook {
  const { house: h, raw } = input;
  const date = input.date ?? new Date().toISOString().slice(0, 10);
  const want = new Set(input.sections ?? SECTION_IDS);
  const mats = new Materials(h.materials ?? {}, true);
  const matName = (id: string) => (id.startsWith('#') ? id : mats.get(id).name);
  const roomOf = roomFinder(h);
  const released = exportFilter(input.records ?? {});
  const records = input.includePrivate ? input.records ?? {} : released;
  const resolve = input.resolveFile ?? (() => null);
  const installs = new Map<string, InstallRecord>(resolveInstalls(raw).records.map((r) => [r.src, r]));
  const sections: Section[] = [];

  // cover
  const rooms = roomsSchedule(raw, h);
  const area = rooms.totals?.[2]?.v;
  const geo = raw?.site?.geo ?? (raw?.site?.latitude != null ? { lat: raw.site.latitude, lon: raw.site.longitude } : null);
  // rooms with a void or hatch in their floor (#475): the areas here are what is left, said as the inspector does
  const opened = h.floors.flatMap((f) => f.rooms.flatMap((room) => {
    const a = roomFloorArea(f, room);
    return a.open > 0.005 ? [`${floorTitle(f)}, ${room.name || room.key}: ${showArea(a.area)} outline, less ${showArea(a.open)} open (voids and hatches).`] : [];
  }));
  const cover: Fact[] = [
    ...(input.address ? [{ label: 'Address', value: val(input.address, ['location']) }] : []),
    ...(geo?.lat != null ? [{ label: 'Position', value: val(`${geo.lat}, ${geo.lon}`, ['location']) }] : []),
    { label: 'Floors', value: val(h.floors.map((f) => floorTitle(f)).join(', ')) },
    { label: 'Rooms', value: val(rooms.rows.length) },
    { label: 'Floor area', value: val(`${area} ${areaWord()}${opened.length ? ' (floor voids and hatches left out)' : ''}`) },
  ];

  // plans
  if (want.has('plans')) {
    const set = drawingSet(h, { raw, electrical: false, site: !!(h.site.outdoor?.length || (h.site as any).features?.length), date, title: h.name });
    const figures: Figure[] = set.pages.map((p, i) => ({ kind: 'plan', file: `assets/plans/${String(i + 1).padStart(2, '0')}-${slug(p.name)}.svg`, caption: `${p.name}${p.scale ? ` · 1:${p.scale}` : ''}`, svg: set.svgs[i] }));
    if (h.sheets?.length) {
      try { for (const s of sheetSet(h, raw, { date, title: h.name }).sheets) figures.push({ kind: 'plan', file: `assets/plans/sheet-${slug(s.number)}.svg`, caption: `Sheet ${s.number} ${s.title}`, svg: s.svg }); }
      catch { /* a sheet that cannot be composed is left out of the handbook; `sheets` reports it */ }
    }
    sections.push({ id: 'plans', title: 'Plans', intro: 'The measured plan of each floor, and the drawing sheets of the house file. Print the PDF at 100 %.', facts: [], tables: [], figures });
  }

  // rooms and finishes, a wall face at a time
  if (want.has('rooms')) {
    const roomTable: Table = { title: 'Rooms', columns: rooms.columns.slice(0, 6).map((x) => x.label), num: [2, 3, 4],
      rows: rooms.rows.map((r) => ({ cells: [val(r[0].v), val(r[1].v), val(r[2].v), val(r[3].v), val(r[4].v), val(r[5].v === '—' ? '—' : matName(String(r[5].v)))] })), note: [rooms.note, ...opened].join(' ') };
    const faces: Row[] = [];
    h.floors.forEach((f, fi) => f.walls.forEach((w) => {
      const { origin: a, u, length, thickness } = wallAxis(w);
      if (length <= 0.05) return;
      const nrm: [number, number] = [-u[1], u[0]];
      for (const left of [true, false]) {
        const side = faceOf(w, left, u as [number, number]), found = new Set<string>();
        for (let k = 0; k < 9; k++) {
          const s = length * (k + 0.5) / 9, d = (thickness / 2 + 0.06) * (left ? 1 : -1);
          const lab = roomOf(fi, [a[0] + u[0] * s + nrm[0] * d, a[1] + u[1] * s + nrm[1] * d]);
          if (lab !== '(no room)') found.add(lab);
        }
        if (!found.size) continue;
        const fin = w.finish?.[side as keyof typeof w.finish] ?? w.material;
        const bands = (w.bands?.[side as keyof typeof w.bands] ?? []).map((b) => `${matName(b.material)}${b.z0 != null || b.z1 != null ? (lengthWord() === 'm' ? ` ${r2(b.z0 ?? 0)}–${b.z1 != null ? r2(b.z1) : 'top'} m` : ` ${showLength(b.z0 ?? 0)}–${b.z1 != null ? showLength(b.z1) : 'top'}`) : ''}`);
        const paint = (raw?.materials?.[fin] as any)?.paint;
        faces.push({ cells: [val(floorTitle(f)), val([...found].join(', ')), val((w as any).id ?? w.src), val(side), val(matName(fin), undefined, { swatch: mats.get(fin).color }),
          val(paint ? `${paint.vendor} ${paint.code}${paint.name ? ` ${paint.name}` : ''}${paint.ncs ? ` (NCS ${paint.ncs})` : ''}` : ''), val(bands.join('; '))] });
      }
    }));
    sections.push({ id: 'rooms', title: 'Rooms and finishes', intro: 'Each room with its area and floor finish, then each wall face with the finish, paint and bands it carries.', facts: [],
      tables: [roomTable, { title: 'Wall faces', columns: ['Floor', 'Room', 'Wall', 'Face', 'Finish', 'Paint', 'Bands'], rows: faces, note: 'A face is a wall side looking into a room; the finish is a property of the wall.' }], figures: [] });
  }

  // devices and lamps
  type Thing = { it: Item; fi: number; list: 'devices' | 'lamps' | 'outdoor'; floor: string };
  const things: Thing[] = [];
  h.floors.forEach((f, fi) => { for (const it of f.devices) things.push({ it, fi, list: 'devices', floor: floorTitle(f) }); for (const it of f.lamps) things.push({ it, fi, list: 'lamps', floor: floorTitle(f) }); });
  for (const it of h.site.outdoor ?? []) if ((it as any).kind) things.push({ it, fi: -1, list: 'outdoor', floor: 'Garden' });
  const nameOf = (t: Thing) => t.it.name ?? t.it.uid.split(':').pop() ?? t.it.uid;
  const roomAt = (t: Thing) => (t.fi < 0 ? '(outdoors)' : roomOf(t.fi, centre(t.it)));
  const recTags = (rec: ObjectRecord | undefined, id: string, field: string): Sensitive[] => (rec && !(released[id] as any)?.[field] ? ['private-record'] : []);

  if (want.has('devices')) {
    const rows: Row[] = [];
    for (const t of things) {
      const it = t.it, rec = records[it.uid], ent = it.entity as string | undefined;
      const kind = String(it.kind ?? it.type ?? (t.list === 'lamps' ? 'lamp' : 'device'));
      const security = SECURITY.test(`${kind} ${it.type ?? ''} ${domainOf(ent)}`);
      const sec: Sensitive[] = security ? ['security'] : [];
      const inst = installs.get(it.src);
      const manuals: Link[] = (rec?.manuals ?? []).map((m) => manualLink(m, resolve, input.includePrivate));
      const manualTags: Sensitive[] = [...recTags(rec, it.uid, 'manuals'), ...(manuals.some((l) => l.from && resolve(l.text)?.private) ? ['private-file' as const] : [])];
      const details: string[] = [], dTags = new Set<Sensitive>();
      for (const [k, v] of Object.entries(it)) {
        if (v === null || typeof v === 'object') continue;
        const tag: Sensitive | null = NETWORK_KEYS.test(k) ? 'network' : CODE_KEYS.test(k) ? 'code' : PEOPLE_KEYS.test(k) ? 'people' : NOTE_KEYS.test(k) ? 'private-note' : null;
        if (tag) { details.push(`${k.replace(/^_/, '')}: ${v}`); dTags.add(tag); }
      }
      const model = rec?.model || rec?.maker ? [rec.maker, rec.model].filter(Boolean).join(' ') : '';
      rows.push({
        tags: PEOPLE_DOMAINS.test(ent ?? '') ? ['people'] : undefined,
        cells: [val(t.floor), val(roomAt(t)), val(kind, sec, { alt: 'security device' }), val(nameOf(t), sec),
          model ? val(model, [...sec, ...recTags(rec, it.uid, 'model')]) : val(it.model ?? '', sec),
          val(inst?.since ?? '', sec), val(manuals.length ? manuals.map((l) => l.text).join(', ') : '', [...sec, ...manualTags], { links: manuals }),
          val(ent ?? '', ['entity']), val(rec?.serial ?? '', ['private-record', ...sec]), val(rec?.warranty_until ?? '', ['private-record']),
          val(details.join('; '), [...dTags, ...sec])],
      });
    }
    // every object with linked manuals (furniture and appliances too), one row per manual
    const info = instanceInfo(raw), manualRows: Row[] = [];
    for (const [id, rec] of Object.entries(records)) {
      const i = info.get(id);
      if (!i) continue;
      const model = [rec.maker, rec.model].filter(Boolean).join(' ');
      for (const m of rec.manuals?.length ? rec.manuals : model ? [''] : []) {
        const l = m ? manualLink(m, resolve, input.includePrivate) : null;
        manualRows.push({ ...(SECURITY.test(`${id} ${i.name}`) ? { tags: ['security' as const] } : {}), cells: [val(i.name), val(i.category), val(model), l ? val(l.text, [...recTags(rec, id, 'manuals'), ...(l.from && resolve(m)?.private ? ['private-file' as const] : [])], { links: [l] }) : val('')] });
      }
    }
    sections.push({ id: 'devices', title: 'Devices and lamps', intro: 'What is fitted in each room: model, when it was installed and its manuals.', facts: [],
      tables: [{ title: 'Devices and lamps by room', columns: ['Floor', 'Room', 'Kind', 'Name', 'Model', 'Installed', 'Manuals', 'Entity', 'Serial', 'Warranty until', 'Details'], rows: sortRows(rows, [0, 1, 2]) },
        ...(manualRows.length ? [{ title: 'Objects with records', columns: ['Object', 'Category', 'Model', 'Manual'], rows: sortRows(manualRows, [0, 3]), note: 'Files are copied into the handbook only when they are inside the project folder; links out stay links.' }] : [])], figures: [] });
  }

  // maintenance
  if (want.has('maintenance')) {
    const hist: Row[] = [], service: Row[] = [];
    for (const t of things) {
      const inst = installs.get(t.it.src), sec: Sensitive[] = SECURITY.test(`${t.it.kind ?? ''} ${t.it.type ?? ''} ${domainOf(t.it.entity)}`) ? ['security'] : [];
      for (const i of inst?.history ?? []) {
        const status = i.confirmed === false ? 'waiting for confirmation' : i.to ? 'removed' : 'current';
        hist.push({ tags: PEOPLE_DOMAINS.test(i.entity) ? ['people'] : undefined, cells: [val(nameOf(t), sec), val(roomAt(t)), val(i.device ?? '', [...(i.device && /^[0-9a-f]{16,}$/i.test(i.device) ? ['entity' as const] : []), ...sec]),
          val(i.entity, ['entity']), val(i.from ?? 'before records'), val(i.to ?? ''), val(status), val(i.note ?? '', ['private-note'])] });
      }
    }
    for (const [id, rec] of Object.entries(records)) {
      const t = things.find((x) => x.it.uid === id), what = t ? nameOf(t) : instanceInfo(raw).get(id)?.name ?? id, room = t ? roomAt(t) : '';
      for (const s of rec.service ?? []) service.push({ tags: ['private-record'], cells: [val(what), val(room), val(s.date), val('Service'), val(s.note, ['private-note'])] });
      if (rec.warranty_until) service.push({ tags: ['private-record'], cells: [val(what), val(room), val(rec.warranty_until), val('Warranty ends'), val('')] });
      for (const s of rec.spares ?? []) service.push({ tags: ['private-record'], cells: [val(what), val(room), val(''), val('Spare'), val(s)] });
      if (rec.notes) service.push({ tags: ['private-record'], cells: [val(what), val(room), val(''), val('Note'), val(rec.notes, ['private-note'])] });
    }
    sections.push({ id: 'maintenance', title: 'Maintenance', intro: 'When devices were installed and replaced, and the service, warranty and spares kept in the records.', facts: [],
      tables: [{ title: 'Installation history', columns: ['Element', 'Room', 'Device', 'Entity', 'From', 'To', 'Status', 'Note'], rows: hist },
        { title: 'Service, warranty and spares', columns: ['Element', 'Room', 'Date', 'What', 'Detail'], rows: sortRows(service, [2]) }], figures: [] });
  }

  // renovation
  if (want.has('renovation')) {
    const facts: Fact[] = [], tables: Table[] = [], figures: Figure[] = [];
    for (const { name, r } of input.renovations ?? []) {
      const T = r.totals;
      facts.push({ label: `${name}: walls`, value: val(`${showLength(T.wallsDemolished.length, (m) => `${m} m`)} demolished, ${showLength(T.wallsNew.length, (m) => `${m} m`)} new`) },
        { label: `${name}: openings`, value: val(`${T.openingsRemoved} removed, ${T.openingsAdded} added`) },
        { label: `${name}: floor area`, value: val(`${areaValue(T.floorArea.existing)} → ${areaValue(T.floorArea.proposed)} ${areaWord()} (${T.floorArea.delta >= 0 ? '+' : ''}${areaValue(T.floorArea.delta)})`) });
      const walls = [...r.walls.demolish.map((q) => ['demolish', q] as const), ...r.walls.new.map((q) => ['new', q] as const)];
      tables.push({ title: `${name}: walls`, columns: ['Phase', 'Material', `Thickness${U(' ', lengthWord())}`, 'Count', `Length${U(' ', lengthWord())}`, `Area ${areaWord()}`], num: [2, 3, 4, 5], rows: walls.map(([p, q]) => ({ cells: [val(p), val(matName(q.material)), val(L(q.thickness, q.thickness)), val(q.count), val(L(q.length, q.length)), val(A(q.area, q.area))] })) });
      const ops = [...r.openings.removed.map((o) => ['removed', o] as const), ...r.openings.added.map((o) => ['added', o] as const)];
      tables.push({ title: `${name}: openings`, columns: ['Phase', 'Floor', 'Wall', 'Kind', `Width${U(' ', lengthWord())}`, `Height${U(' ', lengthWord())}`], num: [4, 5], rows: ops.map(([p, o]) => ({ cells: [val(p), val(o.floor), val(o.wall), val(o.kind), val(L(r2(o.width), o.width)), val(L(r2(o.height), o.height))] })) });
      tables.push({ title: `${name}: rooms`, columns: ['Floor', 'Room', `Existing ${areaWord()}`, `Proposed ${areaWord()}`, `Change ${areaWord()}`], num: [2, 3, 4], rows: r.rooms.map((x) => ({ cells: [val(x.floor), val(x.name), val(x.existing == null ? '' : A(x.existing, x.existing)), val(x.proposed == null ? '' : A(x.proposed, x.proposed)), val(A(x.delta, x.delta))] })) });
      const items = [...r.items.removed.map((o) => ['removed', o] as const), ...r.items.added.map((o) => ['added', o] as const)];
      if (items.length) tables.push({ title: `${name}: things`, columns: ['Phase', 'Floor', 'Type', 'Name'], rows: items.map(([p, o]) => ({ cells: [val(p), val(o.floor), val(o.type), val(o.name)] })) });
      try {
        const set = drawingSet(h, { renovation: r, electrical: false, date, title: `${h.name} · ${name}` });
        set.pages.forEach((p, i) => { if (p.kind === 'demolition' || p.kind === 'proposed') figures.push({ kind: 'plan', file: `assets/renovation/${slug(name)}-${String(i + 1).padStart(2, '0')}-${slug(p.name)}.svg`, caption: `${name}: ${p.name}`, svg: set.svgs[i] }); });
      } catch { /* drawings of a renovation that cannot be drawn are left out; the tables stand */ }
    }
    sections.push({ id: 'renovation', title: 'Renovation', intro: (input.renovations ?? []).length ? 'Each planned renovation (a design alternative against the house as it stands): what is demolished and what is new.' : 'No renovation is planned (no design alternatives).', facts, tables, figures });
  }

  // electrical
  if (want.has('electrical')) {
    const rep = circuitReport(h);
    const lampName = (ref: string) => { const l = findLamp(h, ref); return l ? (l.lamp.name ?? l.lamp.uid.split(':').pop()!) : ref; };
    const circuits: Row[] = rep.circuits.map((c) => ({ cells: [val(c.id), val(c.name), val(c.fuse ?? ''), val(c.rcd ? 'yes' : 'no'), val(c.phase ?? ''), val(c.points.length),
      val(c.lamps.map((l) => lampName(l.ref)).join(', '), c.lamps.some((l) => !findLamp(h, l.ref)) ? ['entity'] : undefined), val(Object.entries(c.switches).map(([s, ls]) => `${s} → ${ls.map(lampName).join(', ')}`).join('; '))] }));
    const points: Row[] = [];
    h.floors.forEach((f, fi) => { for (const p of f.electrical ?? []) points.push({ cells: [val(p.id), val(pointLabel(p)), val(floorTitle(f)), val(roomOf(fi, [p.at[0], p.at[1]])), val(Math.round(p.height * 1000)), val(rep.circuitOf[p.id] ?? ''), val(p.entity ?? '', ['entity'])] }); });
    let figures: Figure[] = [];
    if (points.length || rep.circuits.length) {
      const set = drawingSet(h, { raw, electrical: true, date, title: h.name });
      figures = set.pages.flatMap((p, i) => (p.kind === 'electrical' ? [{ kind: 'plan' as const, file: `assets/electrical/${String(i + 1).padStart(2, '0')}-${slug(p.name)}.svg`, caption: `Electrical plan: ${p.name}`, svg: set.svgs[i] }] : []));
    }
    sections.push({ id: 'electrical', title: 'Electrical', intro: points.length || rep.circuits.length ? 'The fuse box\'s circuits and every switch, outlet and other point on the walls.' : 'No electrical points or circuits are recorded.', facts: [],
      tables: [{ title: 'Circuits', columns: ['Circuit', 'Name', 'Fuse A', 'RCD', 'Phase', 'Points', 'Lamps', 'Switches'], num: [2, 5], rows: circuits },
        { title: 'Points', columns: ['Point', 'Type', 'Floor', 'Room', 'Height mm', 'Circuit', 'Entity'], num: [4], rows: sortRows(points, [2, 3, 0]) }], figures });
  }

  // materials and paint
  if (want.has('materials')) {
    const fin = finishesSchedule(raw, h);
    const used = new Map(fin.rows.map((r) => [String(r[0].v), r]));
    const ids = [...new Set([...used.keys(), ...Object.keys(raw?.materials ?? {})])];
    const rows: Row[] = ids.map((id) => {
      const m = mats.get(id), spec = (raw?.materials?.[id] ?? {}) as any, u = used.get(id), p = spec.paint;
      return { cells: [val(m.name, undefined, { swatch: m.color }), val(id), val(m.color), val(spec.pattern ?? spec.like ?? ''), val(p ? `${p.vendor} ${p.code}${p.name ? ` ${p.name}` : ''}` : ''), val(p?.ncs ?? ''),
        val(u?.[4]?.v ?? u?.[1].v ?? ''), val(u?.[2].v ?? ''), val(u?.[3].v ?? '')] };
    });
    sections.push({ id: 'materials', title: 'Materials and paint', intro: 'Every material the rooms use or the house defines, with its paint where one is named.', facts: [],
      tables: [{ title: 'Materials', columns: ['Material', 'Id', 'Colour', 'Pattern', 'Paint', 'NCS', fin.columns[1].label, fin.columns[2].label, 'Rooms'], num: [6, 7], rows, note: fin.columns.length > 4 ? 'Wall area is the faces that look into a room, net of door and window openings. Outer faces are not counted. Floor area leaves out floor voids and hatches.' : fin.note }], figures: [] });
  }

  // photos: images the house file names, and (owner) the records' photos
  if (want.has('photos')) {
    const seen = new Set<string>(), figures: Figure[] = [];
    const add = (p: string, caption: string, extra: Sensitive[] = []) => {
      if (isUrl(p)) return;
      const f = resolve(p);
      if (!f || seen.has(f.abs)) return;
      seen.add(f.abs);
      figures.push({ kind: 'photo', file: `assets/photos/${String(figures.length + 1).padStart(2, '0')}-${slug(p.split('/').pop()!)}`, caption, from: f.abs, tags: [...extra, ...(f.private ? ['private-file' as const] : [])] });
    };
    const walk = (v: any, path: string) => {
      if (typeof v === 'string') { if (/\.(png|jpe?g|webp|gif)$/i.test(v)) add(v, path); return; }
      if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'models') walk(x, path ? `${path}.${k}` : k);
    };
    walk(raw, '');
    for (const [id, rec] of Object.entries(records)) for (const p of rec.photos ?? []) add(p, `${id} (record)`, ['private-record']);
    sections.push({ id: 'photos', title: 'Photos', intro: figures.length ? 'Pictures the house file refers to.' : 'The house file refers to no pictures.', facts: [], tables: [], figures });
  }

  return { title: h.name || 'House', date, copy: 'owner', cover, sections };
}

function manualLink(m: string, resolve: NonNullable<HandbookInput['resolveFile']>, includePrivate = true): Link {
  if (isUrl(m)) return { text: m.replace(/^https?:\/\//, '').slice(0, 60), href: m };
  const f = resolve(m);
  if (f?.private && !includePrivate) return { text: 'private file (owner copy with --include-private)', href: '' };
  return f ? { text: m.split('/').pop()!, href: `assets/manuals/${slug(m.split('/').pop()!)}`, from: f.abs } : { text: `${m.split('/').pop()} (missing)`, href: '' };
}

function sortRows(rows: Row[], keys: number[]): Row[] {
  return [...rows].sort((a, b) => { for (const k of keys) { const c = a.cells[k].v.localeCompare(b.cells[k].v, undefined, { numeric: true }); if (c) return c; } return 0; });
}

// ---- redaction --------------------------------------------------------------------------------------------------------

/** The contractor copy: every value, row, figure and link carrying a rule's tag goes (a value becomes its `alt` or '—';
 *  a column left with nothing goes too), then TEXT_SCRUB runs over every string, plan SVGs included. */
export function redact(hb: Handbook, rules: RedactionRule[] = CONTRACTOR_RULES): Handbook {
  const count = new Map<string, number>(rules.map((r) => [r.id, 0]));
  const hit = (tags?: Sensitive[]) => { const r = rules.find((x) => x.tags.some((t) => tags?.includes(t))); if (r) count.set(r.id, count.get(r.id)! + 1); return !!r; };
  const scrub = (s: string) => { let out = s; for (const { id, re } of TEXT_SCRUB) out = out.replace(re, () => { count.set(id, (count.get(id) ?? 0) + 1); return '—'; }); return out; };
  const cleanVal = (v: Val): Val => {
    if (hit(v.tags)) return { v: v.alt ?? '—' };
    const links = v.links?.filter((l) => !(l.from && /(^|\/)private\//.test(l.from)));
    return { ...v, v: scrub(v.v), ...(links ? { links: links.map((l) => ({ ...l, text: scrub(l.text), href: scrub(l.href) })) } : {}), tags: undefined };
  };
  const table = (t: Table): Table => ({ ...t, title: scrub(t.title), rows: t.rows.filter((r) => !hit(r.tags)).map((r) => ({ cells: r.cells.map(cleanVal) })), ...(t.note ? { note: scrub(t.note) } : {}) });
  const facts = (fs: Fact[]) => fs.filter((f) => !hit(f.value.tags)).map((f) => ({ label: scrub(f.label), value: cleanVal(f.value) }));
  const sections = hb.sections.map((s) => ({
    ...s, intro: s.intro && scrub(s.intro), facts: facts(s.facts), tables: s.tables.map(table),
    figures: s.figures.filter((f) => !hit(f.tags)).map((f) => ({ ...f, caption: scrub(f.caption), ...(f.svg ? { svg: scrub(f.svg) } : {}), tags: undefined })),
  }));
  const cover = facts(hb.cover);
  const what = new Map(rules.map((r) => [r.id, r.what]));
  return { ...hb, copy: 'contractor', cover, sections, redactions: [...count].map(([rule, removed]) => ({ rule, what: what.get(rule) ?? '', removed })) };
}

/** The table without the columns that hold nothing in any row (no serials recorded, entities redacted ...). */
export function tidy(t: Table): Table {
  if (!t.rows.length) return t;
  const keep = t.columns.map((_, i) => t.rows.some((r) => r.cells[i].v !== '—' || r.cells[i].links?.length));
  const idx = keep.flatMap((k, i) => (k ? [i] : []));
  return { ...t, columns: idx.map((i) => t.columns[i]), rows: t.rows.map((r) => ({ ...r, cells: idx.map((i) => r.cells[i]) })), num: t.num?.filter((n) => keep[n]).map((n) => idx.indexOf(n)) };
}

// ---- HTML -------------------------------------------------------------------------------------------------------------

export interface HtmlOut { files: Map<string, string>; copies: { from: string; to: string }[] }
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CSS = `*{box-sizing:border-box}body{font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1d2430;margin:0;background:#fafaf8}
header{background:#1d2430;color:#fff;padding:14px 24px}header a{color:#fff;text-decoration:none;font-weight:600}nav{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:6px}
nav a{color:#c9d3e0;font-weight:400;font-size:14px}nav a.on{color:#fff;text-decoration:underline}main{max-width:1100px;margin:0 auto;padding:18px 24px 48px}
h1{font-size:26px;margin:8px 0 4px}h2{font-size:18px;margin:26px 0 8px}.copy{display:inline-block;padding:2px 8px;border-radius:4px;background:#e8eef6;font-size:13px}
.contractor .copy{background:#fde9cf}table{border-collapse:collapse;width:100%;font-size:13px;background:#fff}th{text-align:left;background:#eef1f5;border-bottom:1px solid #1d2430;padding:4px 6px}
td{padding:3px 6px;border-bottom:1px solid #dde2e8;vertical-align:top}td.n,th.n{text-align:right}.sw{display:inline-block;width:12px;height:12px;border:1px solid #888;margin-right:5px;vertical-align:-1px}
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px}dt{color:#5b6573}dd{margin:0}.note{color:#5b6573;font-size:12px}
figure{margin:14px 0;background:#fff;border:1px solid #dde2e8;padding:8px}figure img{max-width:100%;height:auto;display:block}figcaption{font-size:13px;color:#5b6573;margin-top:4px}
ul.toc{columns:2;padding-left:18px}@media print{header nav{display:none}}`;

export function handbookHtml(hb: Handbook): HtmlOut {
  const files = new Map<string, string>(), copies: { from: string; to: string }[] = [];
  const pages = [{ id: 'index', title: 'Cover' }, ...hb.sections.map((s) => ({ id: s.id, title: s.title }))];
  const copyLabel = hb.copy === 'owner' ? 'Owner copy · contains private details' : 'Contractor copy · sensitive details removed';
  const frame = (id: string, title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · ${esc(hb.title)}</title><link rel="stylesheet" href="style.css"></head>
<body class="${hb.copy}"><header><a href="index.html">${esc(hb.title)} · house handbook</a> <span class="copy">${esc(copyLabel)}</span><nav>${pages.map((p) => `<a href="${p.id}.html"${p.id === id ? ' class="on"' : ''}>${esc(p.title)}</a>`).join('')}</nav></header>
<main>${body}</main></body></html>\n`;
  const cell = (v: Val, num?: boolean) => `<td${num ? ' class="n"' : ''}>${v.swatch ? `<span class="sw" style="background:${esc(v.swatch)}"></span>` : ''}${
    v.links?.length ? v.links.map((l) => (l.href ? `<a href="${esc(l.href)}">${esc(l.text)}</a>` : esc(l.text))).join(', ') : esc(v.v)}</td>`;
  const table = (t0: Table) => { const t = tidy(t0); return `<h2>${esc(t.title)}</h2>${t.rows.length ? `<table><thead><tr>${t.columns.map((c, i) => `<th${t.num?.includes(i) ? ' class="n"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${
    t.rows.map((r) => `<tr>${r.cells.map((c, i) => cell(c, t.num?.includes(i))).join('')}</tr>`).join('')}</tbody></table>` : '<p class="note">Nothing to list.</p>'}${t.note ? `<p class="note">${esc(t.note)}</p>` : ''}`; };
  const facts = (fs: Fact[]) => (fs.length ? `<dl>${fs.map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(f.value.v)}</dd>`).join('')}</dl>` : '');
  for (const s of hb.sections) {
    for (const t of s.tables) for (const r of t.rows) for (const c of r.cells) for (const l of c.links ?? []) if (l.from && l.href) copies.push({ from: l.from, to: l.href });
    const figs = s.figures.map((f) => {
      if (f.svg) files.set(f.file, f.svg); else if (f.from) copies.push({ from: f.from, to: f.file });
      return `<figure><a href="${esc(f.file)}"><img src="${esc(f.file)}" alt="${esc(f.caption)}"></a><figcaption>${esc(f.caption)}</figcaption></figure>`;
    }).join('');
    files.set(`${s.id}.html`, frame(s.id, s.title, `<h1>${esc(s.title)}</h1>${s.intro ? `<p>${esc(s.intro)}</p>` : ''}${facts(s.facts)}${s.tables.map(table).join('')}${figs}`));
  }
  const red = hb.redactions ? `<h2>Left out of this copy</h2><table><thead><tr><th>Rule</th><th>What</th><th class="n">Removed</th></tr></thead><tbody>${
    hb.redactions.map((r) => `<tr><td>${esc(r.rule)}</td><td>${esc(r.what)}</td><td class="n">${r.removed}</td></tr>`).join('')}</tbody></table>` : '';
  files.set('index.html', frame('index', 'Cover', `<h1>${esc(hb.title)}</h1><p><span class="copy">${esc(copyLabel)}</span> · ${esc(hb.date)}</p>${facts(hb.cover)}
<h2>Contents</h2><ul class="toc">${hb.sections.map((s) => `<li><a href="${s.id}.html">${esc(s.title)}</a></li>`).join('')}</ul>${red}
<p class="note">Made by home-studio from the house file. Works offline: open index.html in a browser.</p>`));
  files.set('style.css', CSS);
  // copies that the same file feeds twice are one copy
  return { files, copies: [...new Map(copies.map((c) => [c.to, c])).values()] };
}

// ---- PDF --------------------------------------------------------------------------------------------------------------

const M = 15;   // A4, portrait (wide tables: landscape)
const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function wrap(s: string, size: number, width: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of s.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const t = line ? `${line} ${word}` : word;
      if (textWidth(t, size, bold) <= width || !line) line = t; else { out.push(line); line = word; }
      while (textWidth(line, size, bold) > width && line.length > 4) {   // a word longer than the column: break it
        let k = line.length - 1; while (k > 1 && textWidth(line.slice(0, k), size, bold) > width) k--;
        out.push(line.slice(0, k)); line = line.slice(k);
      }
    }
    out.push(line);
  }
  return out;
}

class Pages {
  svgs: string[] = []; body: string[] = []; y = M + 10; W = 210; H = 297;
  constructor(private head: string) {}
  flush() {
    if (!this.body.length) return;
    const { W, H } = this;
    this.svgs.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>` +
      `<text x="${M}" y="${M - 4}" font-size="2.8" fill="#56605c">${x(this.head)}</text><text x="${W - M}" y="${H - 8}" font-size="2.8" text-anchor="end" fill="#56605c">${this.svgs.length + 1}</text>${this.body.join('')}</svg>`);
    this.body = []; this.y = M + 10;
  }
  need(h: number) { if (this.y + h > this.H - M) this.flush(); }
  text(s: string, size: number, o: { bold?: boolean; color?: string; gap?: number; indent?: number } = {}) {
    const lines = wrap(s, size, this.W - 2 * M - (o.indent ?? 0), o.bold), lh = size * 1.35;
    for (const l of lines) { this.need(lh); this.body.push(`<text x="${M + (o.indent ?? 0)}" y="${this.y + size}" font-size="${size}"${o.bold ? ' font-weight="700"' : ''} fill="${o.color ?? '#1d2321'}">${x(l)}</text>`); this.y += lh; }
    this.y += o.gap ?? 1;
  }
  /** A table too wide for a portrait page goes on landscape pages of its own. */
  table(t0: Table) {
    const t = tidy(t0);
    if (this.W < 297 && this.minWidth(t) > this.W - 2 * M) {
      this.flush(); this.W = 297; this.H = 210;
      this.drawTable(t);
      this.flush(); this.W = 210; this.H = 297;
    } else this.drawTable(t);
  }
  private minWidth(t: Table): number {
    const FS = 2.9, txt = (c: Val) => (c.links?.length ? c.links.map((l) => l.text).join(', ') : c.v);
    const word = (s: string) => Math.max(0, ...s.split(/[\s,]+/).map((x) => textWidth(x, FS)));
    return t.columns.reduce((a, h, i) => a + Math.max(textWidth(h, FS, true), ...t.rows.map((r) => Math.min(35, word(txt(r.cells[i]))))) + 3.2, 0);
  }
  private drawTable(t: Table) {
    const FS = 2.9, LH = FS * 1.3, pad = 1.6, full = this.W - 2 * M;
    this.need(14); this.text(t.title, 4.2, { bold: true, gap: 1.5 });
    if (!t.rows.length) { this.text('Nothing to list.', 3, { color: '#5b6573', gap: 3 }); return; }
    const txt = (c: Val) => (c.links?.length ? c.links.map((l) => l.text).join(', ') : c.v);
    const nat = t.columns.map((h, i) => Math.max(textWidth(h, FS, true), ...t.rows.map((r) => textWidth(txt(r.cells[i]), FS) + (r.cells[i].swatch ? 4 : 0))) + 2 * pad);
    // each column at least its header and its longest word (up to 35 mm), the rest shared by what each wants more
    const word = (s: string) => Math.max(0, ...s.split(/[\s,]+/).map((x) => textWidth(x, FS)));
    const min = t.columns.map((h, i) => Math.min(nat[i], Math.max(textWidth(h, FS, true), ...t.rows.map((r) => Math.min(35, word(txt(r.cells[i])) + (r.cells[i].swatch ? 4 : 0)))) + 2 * pad));
    const total = (a: number[]) => a.reduce((p, q) => p + q, 0);
    let w = nat;
    if (total(nat) > full) {
      const k = total(min) >= full ? 0 : (full - total(min)) / (total(nat) - total(min));
      w = min.map((m, i) => m + (nat[i] - m) * k);
      if (total(w) > full) w = w.map((v) => v * full / total(w));
    }
    const sum = () => total(w);
    const row = (cells: string[], bold: boolean, fill?: string, sw?: (string | undefined)[]) => {
      const lines = cells.map((s, i) => wrap(s, FS, w[i] - 2 * pad - (sw?.[i] ? 4 : 0), bold));
      const h = Math.max(...lines.map((l) => l.length)) * LH + 1.2;
      if (this.y + h > this.H - M) { this.flush(); head(); }
      if (fill) this.body.push(`<rect x="${M}" y="${this.y}" width="${sum()}" height="${h}" fill="${fill}"/>`);
      let cx = M;
      lines.forEach((ls, i) => {
        const num = t.num?.includes(i), sx = sw?.[i];
        if (sx) this.body.push(`<rect x="${cx + pad}" y="${this.y + 0.9}" width="3" height="3" fill="${x(sx)}" stroke="#888" stroke-width="0.15"/>`);
        ls.forEach((l, k) => this.body.push(`<text x="${num ? cx + w[i] - pad : cx + pad + (sx ? 4 : 0)}" y="${this.y + FS + k * LH}" font-size="${FS}"${bold ? ' font-weight="700"' : ''}${num ? ' text-anchor="end"' : ''} fill="#1d2321">${x(l)}</text>`));
        cx += w[i];
      });
      this.body.push(`<line x1="${M}" y1="${this.y + h}" x2="${M + sum()}" y2="${this.y + h}" stroke="${bold ? '#1d2430' : '#dde2e8'}" stroke-width="${bold ? 0.3 : 0.15}"/>`);
      this.y += h;
    };
    const head = () => row(t.columns, true, '#eef1f5');
    head();
    for (const r of t.rows) row(r.cells.map(txt), false, undefined, r.cells.map((c) => c.swatch));
    this.y += 2;
    if (t.note) this.text(t.note, 2.7, { color: '#5b6573', gap: 3 }); else this.y += 2;
  }
}

/** One PDF: a cover, then each section's text and tables on A4 pages and its plans as their own pages. Pictures are
 *  listed by caption: pdf.ts draws vectors only, so photos are in the HTML copy. */
export function handbookPdf(hb: Handbook): Uint8Array {
  const copyLabel = hb.copy === 'owner' ? 'Owner copy · contains private details' : 'Contractor copy · sensitive details removed';
  const P = new Pages(`${hb.title} · house handbook · ${copyLabel}`);
  P.y = 60;
  P.text(hb.title, 14, { bold: true, gap: 2 });
  P.text('House handbook', 7, { color: '#56605c', gap: 4 });
  P.text(`${copyLabel} · ${hb.date}`, 4, { gap: 8 });
  for (const f of hb.cover) P.text(`${f.label}: ${f.value.v}`, 4, { gap: 0.5 });
  P.y += 6; P.text('Contents', 5, { bold: true, gap: 1.5 });
  for (const s of hb.sections) P.text(s.title, 4, { gap: 0.3, indent: 4 });
  if (hb.redactions) { P.y += 6; P.table({ title: 'Left out of this copy', columns: ['Rule', 'What', 'Removed'], num: [2], rows: hb.redactions.map((r) => ({ cells: [val(r.rule), val(r.what), val(r.removed)] })) }); }
  P.flush();
  for (const s of hb.sections) {
    P.text(s.title, 8, { bold: true, gap: 2 });
    if (s.intro) P.text(s.intro, 3.4, { gap: 3 });
    for (const f of s.facts) P.text(`${f.label}: ${f.value.v}`, 3.4, { gap: 0.3 });
    if (s.facts.length) P.y += 3;
    for (const t of s.tables) P.table(t);
    const photos = s.figures.filter((f) => !f.svg);
    if (photos.length) P.table({ title: 'Pictures (in the HTML copy)', columns: ['File', 'Caption'], rows: photos.map((f) => ({ cells: [val(f.file), val(f.caption)] })) });
    if (!s.tables.length && !s.figures.some((f) => !f.svg) && !s.figures.length) P.text('Nothing to show.', 3.4);
    const plans = s.figures.filter((f) => f.svg);
    if (plans.length && !s.tables.length && !photos.length) P.text(`${plans.length} drawing${plans.length === 1 ? '' : 's'} follow${plans.length === 1 ? 's' : ''}: ${plans.map((f) => f.caption).join('; ')}.`, 3.4);
    P.flush();
    for (const f of plans) P.svgs.push(f.svg!);
  }
  return svgsToPdf(P.svgs, { title: `${hb.title} · house handbook (${hb.copy})` });
}
