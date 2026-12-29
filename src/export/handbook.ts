// The digital house handbook (Q7, #329): plans, rooms and finishes, devices and lamps, maintenance, renovation, electrical
// circuits, materials, costs and photos of a house, as an offline HTML folder and one PDF. Owner and contractor copies.
// In English or Swedish (`lang`); every word of its own goes through say() and has its Swedish in app/lang/sv.ts
// (test/app-i18n.test.ts). The drawings are in the same language.
//
// Three steps, all pure (files are named, never read here; handbook-files.ts reads them):
//   1. handbook(input)        builds the full content; every sensitive value carries tags (location, entity, ...).
//   2. redact(hb, rules)      the contractor copy: drops or blanks whatever a rule's tags name, then scrubs the text
//                             itself for entity ids, IP and MAC addresses that slipped past the tags.
//   3. handbookHtml / handbookPdf  write it: HTML pages with relative links only; PDF pages through pdf.ts.
import { floorTitle } from '../core/outbuild.ts';
import type { House, Item, Wall } from '../core/spec.ts';
import { quantities } from '../core/quantities.ts';
import { metricsOf, type Costs } from '../core/compare-alts.ts';
import { isPrivateName } from '../io/project-deps.ts';
import { words as SV } from '#swedish';
import type { Picture } from './handbook-files.ts';
import { areaValue, areaWord, lengthValue, lengthWord, showArea, showLength } from '../core/display-units.ts';
import { roomsSchedule, finishesSchedule } from '../core/schedules.ts';
import { circuitReport, findLamp, lampAt, pointLabel, wallAxis } from '../core/electrical.ts';
import { resolveInstalls, type InstallRecord } from '../core/installs.ts';
import { instanceInfo } from '../core/inventory.ts';
import { exportFilter, type ObjectRecord, type Records } from '../core/records.ts';
import type { Renovation } from '../core/renovation.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { insideOrNull } from '../geom/room-inside.ts';
import { Materials } from '../geom/materials.ts';
import { drawingSet } from './drawing-set.ts';
import { sheetSet } from './sheets.ts';
import { textWidth } from './drawing.ts';
import { svgsToPdf } from './pdf.ts';
import { builtOnly } from '../core/house-parts.ts';
import { replacesAny } from '../core/part-states.ts';

export type Sensitive = 'location' | 'people' | 'entity' | 'network' | 'code' | 'security' | 'private-file' | 'private-note' | 'private-record' | 'cost';
export const SECTION_IDS = ['plans', 'rooms', 'devices', 'maintenance', 'renovation', 'electrical', 'materials', 'costs', 'photos'] as const;
export type SectionId = (typeof SECTION_IDS)[number];
export type Copy = 'owner' | 'contractor';

export type Lang = 'en' | 'sv';
/** Marks a text of the handbook's own that is said later. */
const msg = (english: string): string => english;
/** The handbook's translator: the English text is the key, `…|context` tells two meanings apart and is never shown. */
export function sayer(lang: Lang = 'en') {
  return (english: string, vars?: Record<string, string | number>): string => {
    let s = (lang === 'sv' && SV[english]) || english.replace(/\|[a-z ]+$/, '');
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => String(vars[k] ?? m));
    return s;
  };
}

export interface Link { text: string; href: string; from?: string; private?: boolean }       // from: a local file to copy to href
export interface Val { v: string; tags?: Sensitive[]; alt?: string; swatch?: string; links?: Link[] }
export interface Row { cells: Val[]; tags?: Sensitive[] }
export interface Table { title: string; columns: string[]; rows: Row[]; note?: string; num?: number[] }
export interface Fact { label: string; value: Val }
export interface Figure { file: string; caption: string; kind: 'plan' | 'photo'; svg?: string; from?: string; tags?: Sensitive[];
  /** Why the picture cannot be shown (handbook-files.ts lists it instead). */
  problem?: string }
export interface Section { id: SectionId; title: string; intro?: string; facts: Fact[]; tables: Table[]; figures: Figure[]; tags?: Sensitive[] }
export interface Handbook {
  title: string; date: string; copy: Copy; lang: Lang; cover: Fact[]; sections: Section[];
  /** Contractor copy: what each rule removed (count of values, rows, figures, links). */
  redactions?: { rule: string; what: string; removed: number }[];
}

export interface HandbookInput {
  house: House; raw: any; date?: string; address?: string;
  records?: Records;
  lang?: Lang;
  /** Owner's own copy: every record field (serial, price, warranty, notes ...) and what is marked private
   *  (`info.private`, a record's `private`). Default: only the public subset (#391). */
  includePrivate?: boolean;
  renovations?: RenovationInput[];
  sections?: readonly SectionId[];
  /** A path the house file names (relative to it) as an absolute file and whether it is private, or null (missing,
   *  outside the project, or a URL). */
  resolveFile?: (p: string) => { abs: string; private: boolean } | null;
}

/** `proposed`: the house as the renovation makes it; `costs`: the rates written in the alternative. */
export interface RenovationInput { name: string; r: Renovation; proposed?: { house: House; raw: any }; costs?: Record<string, unknown> }

// ---- redaction rules --------------------------------------------------------------------------------------------------

export interface RedactionRule { id: string; tags: Sensitive[]; what: string }
/** What a contractor copy leaves out. Each rule removes the values, rows, figures and links carrying its tag. */
export const CONTRACTOR_RULES: RedactionRule[] = [
  { id: 'location', tags: ['location'], what: msg('address, map position (site.geo, latitude/longitude) and what is around the house') },
  { id: 'people', tags: ['people'], what: msg('people: person and device-tracker entities, owner, person and presence fields') },
  { id: 'ha-entities', tags: ['entity'], what: msg('Home Assistant entity and device ids') },
  { id: 'network', tags: ['network'], what: msg('IP and MAC addresses, host names, Wi-Fi names') },
  { id: 'codes', tags: ['code'], what: msg('alarm, lock and door codes, PINs, passwords, tokens') },
  { id: 'security-devices', tags: ['security'], what: msg('alarm, camera and lock devices: only "security device" and its room are kept') },
  { id: 'private-files', tags: ['private-file'], what: msg('files in private/ (record photos, receipts, measure photos)') },
  { id: 'private-notes', tags: ['private-note'], what: msg('free-text notes (things, install history, records), which may name people or codes') },
  { id: 'private-records', tags: ['private-record'], what: msg('record fields no export may carry (serial, purchase, warranty, service, spares) and records not released (records exportFilter)') },
  { id: 'costs', tags: ['cost'], what: msg('the cost schedule (prices), unless it is asked for') },
];

const DOMAINS = 'light|switch|sensor|binary_sensor|climate|media_player|cover|lock|alarm_control_panel|camera|person|device_tracker|fan|vacuum|input_boolean|input_number|input_select|input_text|automation|siren|valve|water_heater|lawn_mower|humidifier|remote|zone';
/** The rules of one contractor copy: the cost schedule stays only when it was asked for. */
export const contractorRules = (costs = false): RedactionRule[] => (costs ? CONTRACTOR_RULES.filter((r) => r.id !== 'costs') : CONTRACTOR_RULES);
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
  if (replacesAny(input.house)) input = { ...input, house: builtOnly(input.house) };      // the house as it stands, in the lists as in the drawings (#935)
  const { house: h, raw } = input;
  const date = input.date ?? new Date().toISOString().slice(0, 10);
  const want = new Set(input.sections ?? SECTION_IDS);
  const lang: Lang = input.lang ?? 'en', say = sayer(lang), sheetIn = { language: lang, names: (s: string) => say(s) };
  /** Whether what is written about a thing is marked private and was not asked for. */
  const hidden = (o: unknown) => !input.includePrivate && (o as any)?.info?.private === true;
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
    const a = insideOrNull(f, room);
    return a && a.open > 0.005 ? [say('{where}: {area} inside the walls, less {open} open (voids and hatches).', { where: `${floorTitle(f)}, ${room.name || room.key}`, area: showArea(a.area), open: showArea(a.open) })] : [];
  }));
  const cover: Fact[] = [
    ...(input.address ? [{ label: say('Address'), value: val(input.address, ['location']) }] : []),
    ...(geo?.lat != null ? [{ label: say('Position'), value: val(`${geo.lat}, ${geo.lon}`, ['location']) }] : []),
    { label: say('Floors'), value: val(h.floors.map((f) => floorTitle(f)).join(', ')) },
    { label: say('Rooms'), value: val(rooms.rows.length) },
    { label: say('Floor area'), value: val(`${area} ${areaWord()}${opened.length ? ` ${say('(floor voids and hatches left out)')}` : ''}`) },
  ];

  // plans
  if (want.has('plans')) {
    const set = drawingSet(h, { raw, electrical: false, site: !!(h.site.outdoor?.length || (h.site as any).features?.length), date, title: h.name, ...sheetIn });
    const figures: Figure[] = set.pages.map((p, i) => ({ kind: 'plan', file: `assets/plans/${String(i + 1).padStart(2, '0')}-${slug(p.name)}.svg`, caption: `${p.name}${p.scale ? ` · 1:${p.scale}` : ''}`, svg: set.svgs[i] }));
    if (h.sheets?.length) {
      try { for (const s of sheetSet(h, raw, { date, title: h.name, ...sheetIn }).sheets) figures.push({ kind: 'plan', file: `assets/plans/sheet-${slug(s.number)}.svg`, caption: `${say('Sheet')} ${s.number} ${s.title}`, svg: s.svg }); }
      catch { /* a sheet that cannot be composed is left out of the handbook; `sheets` reports it */ }
    }
    sections.push({ id: 'plans', title: say('Plans'), intro: say('The measured plan of each floor, and the drawing sheets of the house file. Print the PDF at 100 %.'), facts: [], tables: [], figures });
  }

  // rooms and finishes, a wall face at a time
  if (want.has('rooms')) {
    const withUnit = (label: string, w: string) => (w ? `${label} ${w}` : label);
    const roomTable: Table = { title: say('Rooms'), columns: [say('Floor'), say('Room'), withUnit(say('Area'), areaWord()), withUnit(say('Perimeter'), lengthWord()), withUnit(say('Ceiling height'), lengthWord()), say('Floor finish'), ...(rooms.columns[7] ? [say('Ceiling finish')] : [])], num: [2, 3, 4],
      rows: rooms.rows.map((r) => ({ cells: [val(r[0].v), val(r[1].v), val(r[2].v), val(r[3].v), val(r[4].v), val(r[5].v === '—' ? '—' : matName(String(r[5].v))), ...(r[7] ? [val(r[7].v === '—' ? '—' : matName(String(r[7].v)))] : [])] })), note: [say('Area leaves out floor voids and hatches. Perimeter follows the room outline, door spans included. Ceiling height is the floor height.'), ...opened].join(' ') };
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
        const bands = (w.bands?.[side as keyof typeof w.bands] ?? []).map((b) => `${matName(b.material)}${b.z0 != null || b.z1 != null ? (lengthWord() === 'm' ? ` ${r2(b.z0 ?? 0)}–${b.z1 != null ? r2(b.z1) : say('top')} m` : ` ${showLength(b.z0 ?? 0)}–${b.z1 != null ? showLength(b.z1) : say('top')}`) : ''}`);
        const paint = (raw?.materials?.[fin] as any)?.paint;
        faces.push({ cells: [val(floorTitle(f)), val([...found].join(', ')), val((w as any).id ?? w.src), val(side === 'left' ? say('left|side') : side === 'right' ? say('right|side') : side), val(matName(fin), undefined, { swatch: mats.get(fin).color }),
          val(paint ? `${paint.vendor} ${paint.code}${paint.name ? ` ${paint.name}` : ''}${paint.ncs ? ` (NCS ${paint.ncs})` : ''}` : ''), val(bands.join('; '))] });
      }
    }));
    sections.push({ id: 'rooms', title: say('Rooms and finishes'), intro: say('Each room with its area and floor finish, then each wall face with the finish, paint and bands it carries.'), facts: [],
      tables: [roomTable, { title: say('Wall faces'), columns: [say('Floor'), say('Room'), say('Wall'), say('Face'), say('Finish|surface'), say('Paint|colour'), say('Bands')], rows: faces, note: say('A face is a wall side looking into a room; the finish is a property of the wall.') }], figures: [] });
  }

  // devices and lamps
  type Thing = { it: Item; fi: number; list: 'devices' | 'lamps' | 'outdoor'; floor: string };
  const things: Thing[] = [];
  h.floors.forEach((f, fi) => { for (const it of f.devices) things.push({ it, fi, list: 'devices', floor: floorTitle(f) }); for (const it of f.lamps) things.push({ it, fi, list: 'lamps', floor: floorTitle(f) }); });
  for (const it of h.site.outdoor ?? []) if ((it as any).kind) things.push({ it, fi: -1, list: 'outdoor', floor: say('Garden') });
  const nameOf = (t: Thing) => t.it.name ?? t.it.uid.split(':').pop() ?? t.it.uid;
  const inRoom = (name: string) => (name === '(no room)' ? say('(no room)') : name);
  const roomAt = (t: Thing) => (t.fi < 0 ? say('(outdoors)') : inRoom(roomOf(t.fi, centre(t.it))));
  const recTags = (rec: ObjectRecord | undefined, id: string, field: string): Sensitive[] => (rec && !(released[id] as any)?.[field] ? ['private-record'] : []);

  if (want.has('devices')) {
    const rows: Row[] = [];
    for (const t of things) {
      const it = t.it, rec = records[it.uid], ent = it.entity as string | undefined;
      const kind = String(it.kind ?? it.type ?? (t.list === 'lamps' ? 'lamp' : 'device'));
      const security = SECURITY.test(`${kind} ${it.type ?? ''} ${domainOf(ent)}`);
      const sec: Sensitive[] = security ? ['security'] : [];
      const inst = installs.get(it.src);
      const manuals: Link[] = (rec?.manuals ?? []).map((m) => manualLink(m, resolve, say, input.includePrivate));
      const manualTags: Sensitive[] = [...recTags(rec, it.uid, 'manuals'), ...(manuals.some((l) => l.from && resolve(l.text)?.private) ? ['private-file' as const] : [])];
      const details: string[] = [], dTags = new Set<Sensitive>();
      for (const [k, v] of Object.entries(it)) {
        if (v === null || typeof v === 'object') continue;
        if (NOTE_KEYS.test(k) && hidden(it)) continue;
        const tag: Sensitive | null = NETWORK_KEYS.test(k) ? 'network' : CODE_KEYS.test(k) ? 'code' : PEOPLE_KEYS.test(k) ? 'people' : NOTE_KEYS.test(k) ? 'private-note' : null;
        if (tag) { details.push(`${k.replace(/^_/, '')}: ${v}`); dTags.add(tag); }
      }
      const model = rec?.model || rec?.maker ? [rec.maker, rec.model].filter(Boolean).join(' ') : '';
      rows.push({
        tags: PEOPLE_DOMAINS.test(ent ?? '') ? ['people'] : undefined,
        cells: [val(t.floor), val(roomAt(t)), val(kind === 'lamp' ? say('lamp') : kind === 'device' ? say('device') : kind, sec, { alt: say('security device') }), val(nameOf(t), sec),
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
        const l = m ? manualLink(m, resolve, say, input.includePrivate) : null;
        manualRows.push({ ...(SECURITY.test(`${id} ${i.name}`) ? { tags: ['security' as const] } : {}), cells: [val(i.name), val(i.category), val(model), l ? val(l.text, [...recTags(rec, id, 'manuals'), ...(l.from && resolve(m)?.private ? ['private-file' as const] : [])], { links: [l] }) : val('')] });
      }
    }
    sections.push({ id: 'devices', title: say('Devices and lamps'), intro: say('What is fitted in each room: model, when it was installed and its manuals.'), facts: [],
      tables: [{ title: say('Devices and lamps by room'), columns: [say('Floor'), say('Room'), say('Kind'), say('Name'), say('Model'), say('Installed'), say('Manuals'), say('Entity'), say('Serial number'), say('Warranty until'), say('Details')], rows: sortRows(rows, [0, 1, 2]) },
        ...(manualRows.length ? [{ title: say('Objects with records'), columns: [say('Object'), say('Category'), say('Model'), say('Manual')], rows: sortRows(manualRows, [0, 3]), note: say('Files are copied into the handbook only when they are inside the project folder; links out stay links.') }] : [])], figures: [] });
  }

  // maintenance
  if (want.has('maintenance')) {
    const hist: Row[] = [], service: Row[] = [];
    for (const t of things) {
      const inst = installs.get(t.it.src), sec: Sensitive[] = SECURITY.test(`${t.it.kind ?? ''} ${t.it.type ?? ''} ${domainOf(t.it.entity)}`) ? ['security'] : [];
      for (const i of inst?.history ?? []) {
        const status = i.confirmed === false ? say('waiting for confirmation') : i.to ? say('removed') : say('current');
        hist.push({ tags: PEOPLE_DOMAINS.test(i.entity) ? ['people'] : undefined, cells: [val(nameOf(t), sec), val(roomAt(t)), val(i.device ?? '', [...(i.device && /^[0-9a-f]{16,}$/i.test(i.device) ? ['entity' as const] : []), ...sec]),
          val(i.entity, ['entity']), val(i.from ?? say('before records')), val(i.to ?? ''), val(status), val(hidden(t.it) ? '' : i.note ?? '', ['private-note'])] });
      }
    }
    for (const [id, rec] of Object.entries(records)) {
      const t = things.find((x) => x.it.uid === id), what = t ? nameOf(t) : instanceInfo(raw).get(id)?.name ?? id, room = t ? roomAt(t) : '';
      for (const s of rec.service ?? []) service.push({ tags: ['private-record'], cells: [val(what), val(room), val(s.date), val(say('Service')), val(s.note, ['private-note'])] });
      if (rec.warranty_until) service.push({ tags: ['private-record'], cells: [val(what), val(room), val(rec.warranty_until), val(say('Warranty ends')), val('')] });
      for (const s of rec.spares ?? []) service.push({ tags: ['private-record'], cells: [val(what), val(room), val(''), val(say('Spare part')), val(s)] });
      if (rec.notes) service.push({ tags: ['private-record'], cells: [val(what), val(room), val(''), val(say('Note')), val(rec.notes, ['private-note'])] });
    }
    const notes: Row[] = elementNotes(raw, h).filter((n) => !hidden(n.on)).map((n) => ({ tags: ['private-note'], cells: [val(n.floor), val(n.what || say(n.kind)), val(n.text), val(n.on.info?.private === true ? say('Private') : '')] }));
    sections.push({ id: 'maintenance', title: say('Maintenance'), intro: say('Notes on the parts of the house, when devices were installed and replaced, and the service, warranty and spares kept in the records.'), facts: [],
      tables: [...(notes.length ? [{ title: say('Notes'), columns: [say('Floor'), say('Where'), say('Note'), say('Private')], rows: notes }] : []),
        { title: say('Installation history'), columns: [say('Element'), say('Room'), say('Device'), say('Entity'), say('From'), say('To'), say('Status'), say('Note')], rows: hist },
        { title: say('Service, warranty and spares'), columns: [say('Element'), say('Room'), say('Date'), say('What'), say('Detail')], rows: sortRows(service, [2]) }], figures: [] });
  }

  // renovation
  if (want.has('renovation')) {
    const facts: Fact[] = [], tables: Table[] = [], figures: Figure[] = [];
    for (const { name, r } of input.renovations ?? []) {
      const T = r.totals;
      facts.push({ label: `${name}: ${say('walls')}`, value: val(say('{gone} demolished, {built} new', { gone: showLength(T.wallsDemolished.length, (m) => `${m} m`), built: showLength(T.wallsNew.length, (m) => `${m} m`) })) },
        { label: `${name}: ${say('openings')}`, value: val(say('{gone} removed, {added} added', { gone: T.openingsRemoved, added: T.openingsAdded })) },
        { label: `${name}: ${say('floor area')}`, value: val(`${areaValue(T.floorArea.existing)} → ${areaValue(T.floorArea.proposed)} ${areaWord()} (${T.floorArea.delta >= 0 ? '+' : ''}${areaValue(T.floorArea.delta)})`) });
      const walls = [...r.walls.demolish.map((q) => [say('demolish'), q] as const), ...r.walls.new.map((q) => [say('new|wall'), q] as const)];
      tables.push({ title: `${name}: ${say('walls')}`, columns: [say('Phase'), say('Material'), `${say('Thickness')}${U(' ', lengthWord())}`, say('Count'), `${say('Length')}${U(' ', lengthWord())}`, `${say('Area')} ${areaWord()}`], num: [2, 3, 4, 5], rows: walls.map(([p, q]) => ({ cells: [val(p), val(matName(q.material)), val(L(q.thickness, q.thickness)), val(q.count), val(L(q.length, q.length)), val(A(q.area, q.area))] })) });
      const ops = [...r.openings.removed.map((o) => [say('removed'), o] as const), ...r.openings.added.map((o) => [say('added'), o] as const)];
      tables.push({ title: `${name}: ${say('openings')}`, columns: [say('Phase'), say('Floor'), say('Wall'), say('Kind'), `${say('Width')}${U(' ', lengthWord())}`, `${say('Height')}${U(' ', lengthWord())}`], num: [4, 5], rows: ops.map(([p, o]) => ({ cells: [val(p), val(o.floor), val(o.wall), val(say(o.kind === 'door' ? 'door|opening' : o.kind === 'window' ? 'window|opening' : 'open passage')), val(L(r2(o.width), o.width)), val(L(r2(o.height), o.height))] })) });
      tables.push({ title: `${name}: ${say('rooms')}`, columns: [say('Floor'), say('Room'), `${say('Existing')} ${areaWord()}`, `${say('Proposed')} ${areaWord()}`, `${say('Change|difference')} ${areaWord()}`], num: [2, 3, 4], rows: r.rooms.map((x) => ({ cells: [val(x.floor), val(x.name), val(x.existing == null ? '' : A(x.existing, x.existing)), val(x.proposed == null ? '' : A(x.proposed, x.proposed)), val(A(x.delta, x.delta))] })) });
      const items = [...r.items.removed.map((o) => [say('removed'), o] as const), ...r.items.added.map((o) => [say('added'), o] as const)];
      if (items.length) tables.push({ title: `${name}: ${say('things')}`, columns: [say('Phase'), say('Floor'), say('Type'), say('Name')], rows: items.map(([p, o]) => ({ cells: [val(p), val(o.floor), val(o.type), val(o.name)] })) });
      try {
        const set = drawingSet(h, { renovation: r, electrical: false, date, title: `${h.name} · ${name}`, ...sheetIn });
        set.pages.forEach((p, i) => { if (p.kind === 'demolition' || p.kind === 'proposed') figures.push({ kind: 'plan', file: `assets/renovation/${slug(name)}-${String(i + 1).padStart(2, '0')}-${slug(p.name)}.svg`, caption: `${name}: ${p.name}`, svg: set.svgs[i] }); });
      } catch { /* drawings of a renovation that cannot be drawn are left out; the tables stand */ }
    }
    sections.push({ id: 'renovation', title: say('Renovation'), intro: (input.renovations ?? []).length ? say('Each planned renovation (a design alternative against the house as it stands): what is demolished and what is new.') : say('No renovation is planned (no design alternatives).'), facts, tables, figures });
  }

  // electrical
  if (want.has('electrical')) {
    const rep = circuitReport(h);
    const lampName = (ref: string) => { const l = findLamp(h, ref); return l ? (l.lamp.name ?? l.lamp.uid.split(':').pop()!) : ref; };
    const circuits: Row[] = rep.circuits.map((c) => ({ cells: [val(c.id), val(c.name), val(c.fuse ?? ''), val(c.rcd ? say('yes') : say('no')), val(c.phase ?? ''), val(c.points.length),
      val(c.lamps.map((l) => lampName(l.ref)).join(', '), c.lamps.some((l) => !findLamp(h, l.ref)) ? ['entity'] : undefined), val(Object.entries(c.switches).map(([s, ls]) => `${s} → ${ls.map(lampName).join(', ')}`).join('; '))] }));
    const points: Row[] = [];
    h.floors.forEach((f, fi) => { for (const p of f.electrical ?? []) points.push({ cells: [val(p.id), val(pointName(p, say)), val(floorTitle(f)), val(inRoom(roomOf(fi, [p.at[0], p.at[1]]))), val(Math.round(p.height * 1000)), val(rep.circuitOf[p.id] ?? ''), val(p.entity ?? '', ['entity'])] }); });
    let figures: Figure[] = [];
    if (points.length || rep.circuits.length) {
      const set = drawingSet(h, { raw, electrical: true, date, title: h.name, ...sheetIn });
      figures = set.pages.flatMap((p, i) => (p.kind === 'electrical' ? [{ kind: 'plan' as const, file: `assets/electrical/${String(i + 1).padStart(2, '0')}-${slug(p.name)}.svg`, caption: `${say('Electrical plan')}: ${p.name}`, svg: set.svgs[i] }] : []));
    }
    sections.push({ id: 'electrical', title: say('Electrical'), intro: points.length || rep.circuits.length ? say('The fuse box’s circuits and every switch, outlet and other point on the walls.') : say('No electrical points or circuits are recorded.'), facts: [],
      tables: [{ title: say('Circuits'), columns: [say('Circuit'), say('Name'), say('Fuse A'), say('RCD'), say('Phase|electrical'), say('Points'), say('Lamps'), say('Switches')], num: [2, 5], rows: circuits },
        { title: say('Points'), columns: [say('Point'), say('Type'), say('Floor'), say('Room'), say('Height mm'), say('Circuit'), say('Entity')], num: [4], rows: sortRows(points, [2, 3, 0]) }], figures });
  }

  // materials and paint
  if (want.has('materials')) {
    const fin = finishesSchedule(raw, h);
    const col = (label: string) => fin.columns.findIndex((c) => c.label.startsWith(label)), net = col('Floor net'), over = col('Ceiling');
    const used = new Map(fin.rows.map((r) => [String(r[0].v), r]));
    const ids = [...new Set([...used.keys(), ...Object.keys(raw?.materials ?? {})])];
    const rows: Row[] = ids.map((id) => {
      const m = mats.get(id), spec = (raw?.materials?.[id] ?? {}) as any, u = used.get(id), p = spec.paint;
      return { cells: [val(m.name, undefined, { swatch: m.color }), val(id), val(m.color), val(spec.pattern ?? spec.like ?? ''), val(p ? `${p.vendor} ${p.code}${p.name ? ` ${p.name}` : ''}` : ''), val(p?.ncs ?? ''),
        val(u?.[net]?.v ?? u?.[1].v ?? ''), val(u?.[2].v ?? ''), ...(over < 0 ? [] : [val(u?.[over]?.v ?? '')]), val(u?.[3].v ?? '')] };
    });
    sections.push({ id: 'materials', title: say('Materials and paint'), intro: say('Every material the rooms use or the house defines, with its paint where one is named.'), facts: [],
      tables: [{ title: say('Materials'), columns: [say('Material'), say('Id'), say('Colour'), say('Pattern'), say('Paint|colour'), 'NCS', `${say('Floor|surface')} ${areaWord()}`, `${say('Wall')} ${areaWord()}`, ...(over < 0 ? [] : [`${say('Ceiling|surface')} ${areaWord()}`]), say('Rooms')], num: over < 0 ? [6, 7] : [6, 7, 8], rows, note: say('Wall area is the faces that look into a room, net of door and window openings. Outer faces are not counted.') + (fin.columns.length > 4 ? ` ${say('Floor area leaves out floor voids and hatches.')}` : '') }], figures: [] });
  }

  // costs: what the house file's own quantities and prices come to (#587), never a price of our own
  if (want.has('costs')) sections.push({ ...costSection(input, say, matName), tags: ['cost'] });

  // photos: images the house file names, and (owner) the records' photos
  if (want.has('photos')) {
    const seen = new Set<string>(), figures: Figure[] = [];
    const add = (p: string, caption: string, extra: Sensitive[] = []) => {
      if (isUrl(p)) return;
      const f = resolve(p), name = p.split('/').pop()!, key = f?.abs ?? p;
      if (seen.has(key)) return;
      seen.add(key);
      const tags: Sensitive[] = [...extra, ...((f ? f.private : isPrivateName(p)) ? ['private-file' as const] : [])];
      figures.push({ kind: 'photo', file: `assets/photos/${String(figures.length + 1).padStart(2, '0')}-${slug(name)}`, tags,
        ...(f ? { caption, from: f.abs } : { caption: caption.includes(name) ? caption : `${caption}, ${name}`, problem: say('the file is missing or outside the house’s folder') }) });
    };
    // a picture is captioned with the thing that names it and its floor; a security device's or a person's is tagged
    const walk = (v: any, of: string, floor: string, tags: Sensitive[]) => {
      if (Array.isArray(v)) { v.forEach((x) => walk(x, of, floor, tags)); return; }
      if (!v || typeof v !== 'object') return;
      const name = v.name ?? v.key ?? v.id;
      const mine: Sensitive[] = [...tags, ...(SECURITY.test(`${v.kind ?? ''} ${v.type ?? ''} ${domainOf(v.entity)}`) ? ['security' as const] : []), ...(PEOPLE_DOMAINS.test(v.entity ?? '') ? ['people' as const] : [])];
      for (const [k, x] of Object.entries(v)) {
        if (k === 'models' || (v === raw && k === 'views')) continue;      // a view's photo is the owner's own to compare with (#934)
        if (typeof x === 'string') {
          if (/\.(png|jpe?g|webp|gif)$/i.test(x)) add(x, [/underlay/.test(k) || k === 'image' ? say('Plan image') : typeof name === 'string' ? name : x.split('/').pop(), floor].filter(Boolean).join(' · '), mine);
        } else if (k === 'floors' && Array.isArray(x)) x.forEach((f: any) => walk(f, '', String(f?.name ?? f?.id ?? ''), mine));
        else walk(x, k, floor, mine);
      }
    };
    walk(raw, '', '', []);
    for (const [id, rec] of Object.entries(records)) for (const p of rec.photos ?? []) add(p, `${instanceInfo(raw).get(id)?.name ?? id} (${say('record')})`, ['private-record']);
    sections.push({ id: 'photos', title: say('Photos'), intro: figures.length ? say('Pictures the house file refers to.') : say('The house file refers to no pictures.'), facts: [], tables: [], figures });
  }

  return { title: h.name || say('House'), date, copy: 'owner', lang, cover, sections };
}

/** A point of the electrical plan in words, as core's pointLabel says it. */
function pointName(p: { type: string; gang?: number; dimmer?: boolean; usb?: boolean; outdoor?: boolean }, say: ReturnType<typeof sayer>): string {
  const base = p.type === 'switch' ? say('{n}-gang switch', { n: p.gang ?? 1 }) : p.type === 'outlet' ? (p.gang === 2 ? say('double outlet') : say('single outlet'))
    : p.type === 'data' ? say('network point') : p.type === 'tv' ? say('TV/antenna point') : p.type === 'thermostat' ? say('thermostat') : p.type === 'sensor' ? say('sensor') : p.type;
  return [base, p.dimmer ? say('dimmer') : '', p.usb ? 'USB' : '', p.outdoor ? 'IP44' : ''].filter(Boolean).join(', ');
}

interface ElementNote { floor: string; what: string; kind: string; text: string; on: any }
/** Every `info.notes` of the house file, with the floor and the thing it is written on. */
function elementNotes(raw: any, h: House): ElementNote[] {
  const out: ElementNote[] = [];
  const KINDS: Record<string, string> = { walls: msg('Wall'), openings: msg('Opening'), stairs: msg('Stairs'), floors: msg('Floor') };
  const walk = (v: any, list: string, floor: string) => {
    if (Array.isArray(v)) { v.forEach((x) => walk(x, list, floor)); return; }
    if (!v || typeof v !== 'object') return;
    const on = list === 'floors' ? floorTitle(h.floors.find((f) => f.id === String(v.id)) ?? { id: String(v.id ?? ''), name: v.name }) : floor;
    const text = v.info && typeof v.info === 'object' ? v.info.notes : undefined;
    if (text != null && String(text).trim()) out.push({ floor: on, what: list === 'floors' ? '' : String(v.name ?? v.key ?? ''), kind: KINDS[list] ?? msg('Thing'), text: String(text), on: v });
    for (const [k, x] of Object.entries(v)) if (k !== 'info' && k !== 'models') walk(x, k, on);
  };
  walk(raw, '', '');
  return out;
}

/** The cost schedule: what core/quantities.ts and the house file's `prices:` give, per room and in all. */
function costSection(input: HandbookInput, say: ReturnType<typeof sayer>, matName: (id: string) => string): Section {
  const { house: h, raw } = input, q = quantities(raw, h), cur = q.currency ?? '';
  const money = (n: number | null) => (n == null ? '' : `${n.toFixed(2)}${cur ? ` ${cur}` : ''}`);
  const floorName = (id: string) => floorTitle(h.floors.find((f) => f.id === id) ?? { id });
  const roomName = (name: string) => (name === '(outside rooms)' ? say('(outside rooms)') : name);
  const KIND = { floor: say('Floor|surface'), wall: say('Wall'), ceiling: say('Ceiling|surface'), skirting: say('Skirting'), corner: say('Corner boards'), item: say('Thing') };
  const named = (kind: keyof typeof KIND, name: string, ref: string) => ((kind === 'ceiling' && ref === 'ceiling') || kind === 'skirting' ? KIND[kind] : kind === 'item' || name !== ref ? name : kind === 'corner' ? ref.replace(/^(.*) (\d+ mm)$/, (_, m, w) => `${matName(m)}, ${w}`) : matName(ref));
  const lines = q.rooms.flatMap((r) => r.lines);
  const without = lines.filter((l) => l.cost == null);
  const rows: Row[] = q.rooms.filter((r) => r.lines.length).map((r) => ({ cells: [val(floorName(r.floor)), val(roomName(r.name)), val(money(r.cost)),
    val(r.lines.filter((l) => l.cost != null).length), val(r.lines.filter((l) => l.cost == null).length)] }));
  const missing = new Map<string, { kind: keyof typeof KIND; name: string; measure: number; unit: string; rooms: Set<string>; why: string }>();
  for (const r of q.rooms) for (const l of r.lines) {
    if (l.cost != null) continue;
    const k = `${l.kind}|${l.ref}`;
    const m = missing.get(k) ?? { kind: l.kind, name: named(l.kind, l.name, l.ref), measure: 0, unit: l.measureUnit, rooms: new Set<string>(), why: l.price == null ? say('no price written') : say('the price entry cannot be used: {why}', { why: l.note ?? '' }) };
    m.measure += l.measure; m.rooms.add(roomName(r.name));
    missing.set(k, m);
  }
  const amount = (n: number, unit: string) => (unit === 'm2' ? showArea(n) : unit === 'm' ? showLength(n) : String(n));
  const facts: Fact[] = [];
  const priced = lines.length - without.length;
  if (priced) {
    facts.push({ label: say('Total, as measured'), value: val(money(q.totals.cost)) },
      { label: say('Total to buy, whole packs'), value: val(money(q.shoppingCost)) });
  }
  facts.push({ label: say('Without a price'), value: val(without.length ? say('{n} of {all} lines: they are in no total', { n: without.length, all: lines.length }) : say('nothing: every line has a price')) });
  const tables: Table[] = priced ? [{ title: say('Costs per room'), columns: [say('Floor'), say('Room'), say('Cost'), say('Priced lines'), say('Lines without a price')], num: [2, 3, 4], rows }] : [];
  if (missing.size) tables.push({ title: say('What has no price'), columns: [say('Part'), say('Name'), say('Amount'), say('Rooms'), say('Why')], num: [2],
    rows: [...missing.values()].map((m) => ({ cells: [val(KIND[m.kind]), val(m.name), val(amount(m.measure, m.unit)), val([...m.rooms].join(', ')), val(m.why)] })) });

  // a renovation's own cost: at the house file's prices, and at the rates written in the alternative
  for (const reno of input.renovations ?? []) {
    if (!reno.proposed) continue;
    const change: Row[] = [];
    const line = (label: string, now: number | null | undefined, then: number | null | undefined, unit: string) => {
      if (now == null && then == null) return;
      const d = (then ?? 0) - (now ?? 0), say2 = (n: number) => `${n.toFixed(2)}${unit ? ` ${unit}` : ''}`;
      change.push({ cells: [val(label), val(say2(now ?? 0)), val(say2(then ?? 0)), val(`${d > 0 ? '+' : ''}${say2(d)}`)] });
    };
    const after = quantities(reno.proposed.raw, reno.proposed.house);
    line(say('Priced quantities, as measured'), q.totals.cost, after.totals.cost, after.currency ?? cur);
    if (reno.costs) {
      const rates = reno.costs as Costs, a = metricsOf(h, 0, rates).cost!, b = metricsOf(reno.proposed.house, 0, rates).cost!;
      line(say('At the rates written in the renovation, whole house'), a.total, b.total, rates.currency ?? '');
    }
    if (change.length) tables.push({ title: `${reno.name}: ${say('costs')}`, columns: [say('What'), say('Now'), say('Planned'), say('Change|difference')], num: [1, 2, 3], rows: change,
      note: say('Lines without a price are not in these figures either.') });
  }
  return { id: 'costs', title: say('Costs'), facts, figures: [], tables,
    intro: priced ? say('The quantities of the house at the unit prices written in the house file. An estimate: labour and anything without a price are not in it.')
      : say('No price in the house file applies to anything in it, so there are no costs here. No price is made up.') };
}

function manualLink(m: string, resolve: NonNullable<HandbookInput['resolveFile']>, say: ReturnType<typeof sayer>, includePrivate = true): Link {
  if (isUrl(m)) return { text: m.replace(/^https?:\/\//, '').slice(0, 60), href: m };
  const f = resolve(m);
  if (f?.private && !includePrivate) return { text: say('private file (not included)'), href: '', private: true };
  return f ? { text: m.split('/').pop()!, href: `assets/manuals/${slug(m.split('/').pop()!)}`, from: f.abs } : { text: `${m.split('/').pop()} (${say('missing')})`, href: '' };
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
  const sections = hb.sections.filter((s) => !hit(s.tags)).map((s) => ({
    ...s, intro: s.intro && scrub(s.intro), facts: facts(s.facts), tables: s.tables.map(table),
    figures: s.figures.filter((f) => !hit(f.tags)).map((f) => ({ ...f, caption: scrub(f.caption), ...(f.problem ? { problem: scrub(f.problem) } : {}), ...(f.svg ? { svg: scrub(f.svg) } : {}), tags: undefined })),
  }));
  const cover = facts(hb.cover);
  const say = sayer(hb.lang);
  const what = new Map(rules.map((r) => [r.id, say(r.what)]));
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
  const say = sayer(hb.lang);
  const pages = [{ id: 'index', title: say('Cover') }, ...hb.sections.map((s) => ({ id: s.id, title: s.title }))];
  const copyLabel = copyWords(hb.copy, say);
  const frame = (id: string, title: string, body: string) => `<!doctype html>
<html lang="${hb.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · ${esc(hb.title)}</title><link rel="stylesheet" href="style.css"></head>
<body class="${hb.copy}"><header><a href="index.html">${esc(hb.title)} · ${esc(say('House handbook'))}</a> <span class="copy">${esc(copyLabel)}</span><nav>${pages.map((p) => `<a href="${p.id}.html"${p.id === id ? ' class="on"' : ''}>${esc(p.title)}</a>`).join('')}</nav></header>
<main>${body}</main></body></html>\n`;
  const cell = (v: Val, num?: boolean) => `<td${num ? ' class="n"' : ''}>${v.swatch ? `<span class="sw" style="background:${esc(v.swatch)}"></span>` : ''}${
    v.links?.length ? v.links.map((l) => (l.href ? `<a href="${esc(l.href)}">${esc(l.text)}</a>` : esc(l.text))).join(', ') : esc(v.v)}</td>`;
  const table = (t0: Table) => { const t = tidy(t0); return `<h2>${esc(t.title)}</h2>${t.rows.length ? `<table><thead><tr>${t.columns.map((c, i) => `<th${t.num?.includes(i) ? ' class="n"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${
    t.rows.map((r) => `<tr>${r.cells.map((c, i) => cell(c, t.num?.includes(i))).join('')}</tr>`).join('')}</tbody></table>` : `<p class="note">${esc(say('Nothing to list.'))}</p>`}${t.note ? `<p class="note">${esc(t.note)}</p>` : ''}`; };
  const facts = (fs: Fact[]) => (fs.length ? `<dl>${fs.map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(f.value.v)}</dd>`).join('')}</dl>` : '');
  for (const s of hb.sections) {
    for (const t of s.tables) for (const r of t.rows) for (const c of r.cells) for (const l of c.links ?? []) if (l.from && l.href) copies.push({ from: l.from, to: l.href });
    const figs = s.figures.map((f) => {
      if (f.svg) files.set(f.file, f.svg); else if (f.from) copies.push({ from: f.from, to: f.file });
      return `<figure><a href="${esc(f.file)}"><img src="${esc(f.file)}" alt="${esc(f.caption)}"></a><figcaption>${esc(f.caption)}</figcaption></figure>`;
    }).join('');
    files.set(`${s.id}.html`, frame(s.id, s.title, `<h1>${esc(s.title)}</h1>${s.intro ? `<p>${esc(s.intro)}</p>` : ''}${facts(s.facts)}${s.tables.map(table).join('')}${figs}`));
  }
  const red = hb.redactions ? `<h2>${esc(say('Left out of this copy'))}</h2><table><thead><tr><th>${esc(say('Rule'))}</th><th>${esc(say('What'))}</th><th class="n">${esc(say('Removed|count'))}</th></tr></thead><tbody>${
    hb.redactions.map((r) => `<tr><td>${esc(r.rule)}</td><td>${esc(r.what)}</td><td class="n">${r.removed}</td></tr>`).join('')}</tbody></table>` : '';
  files.set('index.html', frame('index', say('Cover'), `<h1>${esc(hb.title)}</h1><p><span class="copy">${esc(copyLabel)}</span> · ${esc(hb.date)}</p>${facts(hb.cover)}
<h2>${esc(say('Contents'))}</h2><ul class="toc">${hb.sections.map((s) => `<li><a href="${s.id}.html">${esc(s.title)}</a></li>`).join('')}</ul>${red}
<p class="note">${esc(say('Made by home-studio from the house file. Works offline: open index.html in a browser.'))}</p>`));
  files.set('style.css', CSS);
  // copies that the same file feeds twice are one copy
  return { files, copies: [...new Map(copies.map((c) => [c.to, c])).values()] };
}

// ---- PDF --------------------------------------------------------------------------------------------------------------

const M = 15;   // A4, portrait (wide tables: landscape)
const copyWords = (copy: Copy, say: ReturnType<typeof sayer>) => (copy === 'owner' ? say('Owner copy · contains private details') : say('Contractor copy · sensitive details removed'));
// the PDF's fonts have no arrow: it is written as two characters they have
const x = (s: string) => s.replace(/→/g, '->').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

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
  constructor(private head: string, private say: ReturnType<typeof sayer>) {}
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
  /** Pictures two abreast, each whole in its box (never stretched) with its caption under it; a row is not split. */
  photos(figures: { caption: string; pic: Picture }[]) {
    const GAP = 6, W = (this.W - 2 * M - GAP) / 2, H = 72, FS = 3, LH = FS * 1.35;
    for (let i = 0; i < figures.length; i += 2) {
      const row = figures.slice(i, i + 2).map((f) => {
        const k = Math.min(W / f.pic.width, H / f.pic.height);
        return { ...f, w: f.pic.width * k, h: f.pic.height * k, lines: wrap(f.caption, FS, W) };
      });
      const tall = Math.max(...row.map((r) => r.h)), height = tall + Math.max(...row.map((r) => r.lines.length)) * LH + 7;
      this.need(height);
      row.forEach((r, c) => {
        const left = M + c * (W + GAP);
        this.body.push(`<image x="${left}" y="${this.y}" width="${r.w}" height="${r.h}" href="data:image/jpeg;base64,${base64(r.pic.jpeg)}"/>`);
        r.lines.forEach((l, k) => this.body.push(`<text x="${left}" y="${this.y + r.h + 1.5 + FS + k * LH}" font-size="${FS}" fill="#56605c">${x(l)}</text>`));
      });
      this.y += height;
    }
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
    if (!t.rows.length) { this.text(this.say('Nothing to list.'), 3, { color: '#5b6573', gap: 3 }); return; }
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
      const lines = cells.map((s, i) => wrap(s, FS, w[i] - 2 * pad - (sw?.[i] ? 4 : 0) + 0.01, bold));   // + 0.01: (text + padding) - padding can come out a hair short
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

function base64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The PDF's pages, as SVG: a cover, then each section's text, tables and pictures on A4 pages and its plans as their own pages.
 *  `pictures` are the photos ready to place, by `from` (handbook-files.ts); one that is not there is named. */
export function handbookPages(hb: Handbook, pictures: ReadonlyMap<string, Picture> = new Map()): { svgs: string[]; title: string } {
  const say = sayer(hb.lang), copyLabel = copyWords(hb.copy, say);
  const P = new Pages(`${hb.title} · ${say('House handbook')} · ${copyLabel}`, say);
  P.y = 60;
  P.text(hb.title, 14, { bold: true, gap: 2 });
  P.text(say('House handbook'), 7, { color: '#56605c', gap: 4 });
  P.text(`${copyLabel} · ${hb.date}`, 4, { gap: 8 });
  for (const f of hb.cover) P.text(`${f.label}: ${f.value.v}`, 4, { gap: 0.5 });
  P.y += 6; P.text(say('Contents'), 5, { bold: true, gap: 1.5 });
  for (const s of hb.sections) P.text(s.title, 4, { gap: 0.3, indent: 4 });
  if (hb.redactions) { P.y += 6; P.table({ title: say('Left out of this copy'), columns: [say('Rule'), say('What'), say('Removed|count')], num: [2], rows: hb.redactions.map((r) => ({ cells: [val(r.rule), val(r.what), val(r.removed)] })) }); }
  P.flush();
  for (const s of hb.sections) {
    P.text(s.title, 8, { bold: true, gap: 2 });
    if (s.intro) P.text(s.intro, 3.4, { gap: 3 });
    for (const f of s.facts) P.text(`${f.label}: ${f.value.v}`, 3.4, { gap: 0.3 });
    if (s.facts.length) P.y += 3;
    const photos = s.figures.filter((f) => !f.svg), placed = photos.flatMap((f) => { const pic = f.from ? pictures.get(f.from) : undefined; return pic ? [{ caption: f.caption, pic }] : []; });
    P.photos(placed);
    for (const t of s.tables) P.table(t);
    const absent = photos.filter((f) => !f.from || !pictures.has(f.from));
    if (absent.length) P.table({ title: say('Pictures that could not be included'), columns: [say('Picture'), say('Why')], rows: absent.map((f) => ({ cells: [val(f.caption), val(f.problem)] })) });
    const plans = s.figures.filter((f) => f.svg);
    if (!s.tables.length && !s.figures.length) P.text(say('Nothing to show.'), 3.4);
    if (plans.length && !s.tables.length && !photos.length) P.text(`${say('Drawings on the pages that follow')}: ${plans.map((f) => f.caption).join('; ')}.`, 3.4);
    P.flush();
    for (const f of plans) P.svgs.push(f.svg!);
  }
  return { svgs: P.svgs, title: `${hb.title} · ${say('House handbook')} (${hb.copy})` };
}

/** Them as one PDF, with Helvetica only; writePdf (pdf-write.ts) also has letters outside it. */
export function handbookPdf(hb: Handbook, pictures: ReadonlyMap<string, Picture> = new Map()): Uint8Array {
  const { svgs, title } = handbookPages(hb, pictures);
  return svgsToPdf(svgs, { title });
}
