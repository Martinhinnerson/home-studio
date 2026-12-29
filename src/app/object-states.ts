// Hidden and locked objects (#209): editor session state, never written to the house file. Each one is
// remembered with its value, so it is found again when other edits, undo or redo move it in its list.
// Locks are kept by comparing the house before and after every edit, so no tool, panel or shortcut
// can go round them; undo and redo only replay edits that were allowed when they were made. Pure: no DOM.
import type { House } from '../core/spec.ts';
import { uidKey, uids } from '../core/normalize.ts';
import type { Path } from '../core/document.ts';
import { PartError, partsOf, resolveParts, type ResolvedPart } from '../core/house-parts.ts';
import { hostOf as wallOf, houseWith, outRefs, replacesAny } from '../core/part-states.ts';
import type { Selection } from './editor.ts';
import { t } from './i18n.ts';
import { wallPlace } from '../core/human.ts';
import { capital, wallName } from './link-words.ts';

interface Kept { path: Path; floor: string | null; id: string | null; value: unknown; host: unknown; label: string; present: boolean }

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const at = (raw: any, path: Path): any => path.reduce<any>((o, k) => (o == null ? undefined : o[k]), raw);
const key = (p: Path) => p.join('/');
const FLOOR_LISTS = ['walls', 'rooms', 'stairs', 'voids', 'blocks', 'chimneys', 'balconies', 'furniture', 'devices', 'lamps', 'motion', 'leaks', 'power', 'roofs'];
const SITE_LISTS = ['outdoor', 'features', 'ramps', 'roofs'];
const line = (w: any) => (Array.isArray(w) ? w.slice(0, 4) : isObj(w) ? [...(w.from ?? []), ...(w.to ?? [])] : null);
/** An opening's place is its wall's too. */
const hostOf = (raw: any, path: Path) => (path[4] === 'openings' ? line(at(raw, path.slice(0, 4))) : null);

/** The same thing, allowing what an edit elsewhere writes into a neighbour: its durable id, a door's generated name. */
function unchanged(a: any, b: any, under = ''): boolean {
  if (a === b) return true;
  if (Array.isArray(a) !== Array.isArray(b) || !a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[k] === undefined && ((k === 'id' && !under) || (k === 'name' && under === 'door') || (k === 'door' && isObj(b.door) && Object.keys(b.door).every(x => x === 'name')))) continue;
    if (!unchanged(a[k], b[k], k)) return false;
  }
  return true;
}

export class LockedError extends Error {}

/** What a refusal calls a locked wall or stair: where it is, not its place in the file. */
function plainName(raw: any, s: Selection): string {
  const [top, fi, list, i] = s.path;
  if (top === 'floors' && s.path.length === 4 && list === 'walls') {
    const place = wallPlace(raw, fi as number, i as number);
    if (place.side && place.room) return capital(wallName(place));
  }
  if (top === 'floors' && s.path.length === 4 && list === 'stairs') { const f = raw.floors[fi as number]; return t('The stair on {floor}', { floor: String(f?.name ?? f?.id) }); }
  return s.label;
}

class Marks {
  list: Kept[] = [];
  get present(): Kept[] { return this.list.filter(k => k.present); }
  has(path: Path): boolean { const p = key(path); return this.list.some(k => k.present && key(k.path) === p); }

  add(raw: any, path: Path, label: string): void {
    const value = at(raw, path);
    if (value === undefined || this.has(path)) return;
    this.list.push({ path, floor: path[0] === 'floors' ? String(raw.floors[path[1]]?.id) : null, id: isObj(value) && value.id != null && value.id !== '' ? String(value.id) : null,
      value: structuredClone(value), host: hostOf(raw, path), label, present: true });
  }
  clone(): Marks { const m = new Marks(); m.list = this.list.map(k => ({ ...k })); return m; }
  delete(path: Path): void { const p = key(path); this.list = this.list.filter(k => key(k.path) !== p); }

  /** The places where this kind of thing can be, now. */
  private places(raw: any, k: Kept): Path[] {
    const p = k.path;
    let head: Path = [];
    if (k.floor !== null) {
      const fi = (raw?.floors ?? []).findIndex((f: any) => String(f?.id) === k.floor);
      if (fi < 0) return [];
      head = ['floors', fi];
    } else if (p[0] !== 'site') return [p];
    else head = ['site'];
    const n = head.length, list = [...head, p[n]];
    const items = at(raw, list);
    if (!Array.isArray(items)) return [[...head, ...p.slice(n)]];
    if (p.length === n + 2) return items.map((_, i) => [...list, i]);
    if (p[n + 2] === 'openings') return items.flatMap((w: any, i) => (isObj(w) ? w.openings ?? [] : []).map((_: unknown, j: number) => [...list, i, 'openings', j]));
    return [[...head, ...p.slice(n)]];
  }

  /** Where it is now, unchanged; null when it was changed or is gone. */
  private find(raw: any, k: Kept, taken: Set<string>): Path | null {
    const same = this.places(raw, k).filter(p => !taken.has(key(p)) && (k.id === null || String(at(raw, p)?.id ?? '') === k.id)
      && unchanged(k.value, at(raw, p)) && unchanged(k.host, hostOf(raw, p)));
    const i = Number(k.path.at(-1));
    return same.sort((a, b) => Math.abs(Number(a.at(-1)) - i) - Math.abs(Number(b.at(-1)) - i))[0] ?? null;
  }
  changedIn(raw: any): Kept[] {
    const taken = new Set<string>();
    return this.present.filter(k => { const p = this.find(raw, k, taken); if (p) taken.add(key(p)); return !p; });
  }

  /** After an edit, undo or redo: follow each one. One that was itself changed is followed by id or by a slot nothing
   *  shifted past; one that is gone waits, in case undo brings it back. */
  sync(raw: any, before: any): void {
    const taken = new Set<string>();
    const lost: Kept[] = [];
    for (const k of this.list) {
      const p = this.find(raw, k, taken);
      if (p) { taken.add(key(p)); k.path = p; k.present = true; } else lost.push(k);
    }
    for (const k of lost) {
      const own = k.id === null ? null : this.places(raw, k).find(p => String(at(raw, p)?.id ?? '') === k.id);
      const slot = own ?? (k.present && at(raw, k.path) !== undefined && at(before, k.path.slice(0, -1))?.length === at(raw, k.path.slice(0, -1))?.length ? k.path : null);
      k.present = !!slot && !taken.has(key(slot));
      if (k.present) { k.path = slot!; k.value = at(raw, slot!); k.host = hostOf(raw, slot!); taken.add(key(slot!)); }
    }
    for (const k of this.list) if (k.present && k.id === null && at(raw, k.path)?.id) { k.id = String(at(raw, k.path).id); k.value = at(raw, k.path); }
  }
}

export class ObjectStates {
  private hiddenMarks = new Marks();
  private lockedMarks = new Marks();
  private hiddenRefs = new Set<string>();
  /** the isolated room (#345): what it hides, and what was hidden before it, to put back */
  private roomMarks = new Marks();
  private saved: { marks: Marks; isolated: boolean } | null = null;
  room: { src: string; name: string } | null = null;
  private raw: any = null;
  /** #935: the parts of the house when one replaces something, else none: which of them are in what is drawn (today's
   *  house or the planned one), and so what is out of it. Not hiding: the thing is not in the house that is shown. */
  private parts: ResolvedPart[] = [];
  private offParts = new Set<string>();
  private outNow = new Set<string>();
  private stated = new WeakMap<House, House>();
  /** the last hide was "show only the selection" */
  isolated = false;
  /** counts changes of what is hidden, for caches made from it */
  version = 0;

  get hidden(): number { return this.hiddenMarks.present.length; }
  get locked(): number { return this.lockedMarks.present.length; }
  clear(raw: any = null): void { this.offParts.clear(); this.readParts(raw); this.hiddenMarks = new Marks(); this.roomMarks = new Marks(); this.saved = null; this.room = null; this.lockedMarks = new Marks(); this.hiddenRefs.clear(); this.isolated = false; this.version++; }

  /** Hide things. A door or window belongs to its wall: it is not hidden alone. Returns how many were hidden. */
  hide(raw: any, sels: Selection[]): number {
    const own = sels.filter(s => s.kind !== 'opening'), n = this.hidden;
    for (const s of own) this.hiddenMarks.add(raw, s.path, s.label);
    this.refresh(raw);
    return this.hidden - n;
  }
  /** Hide everything else in the house as it is now; what is drawn later shows. */
  isolate(raw: any, sels: Selection[]): void {
    const keep = new Set(sels.map(s => key(s.kind === 'opening' ? s.path.slice(0, 4) : s.path)));
    const all: Path[] = [];
    (raw.floors ?? []).forEach((f: any, fi: number) => { for (const l of FLOOR_LISTS) (Array.isArray(f?.[l]) ? f[l] : []).forEach((_: unknown, i: number) => all.push(['floors', fi, l, i])); });
    for (const l of SITE_LISTS) (Array.isArray(raw.site?.[l]) ? raw.site[l] : []).forEach((_: unknown, i: number) => all.push(['site', l, i]));
    if (isObj(raw.site?.roof)) all.push(['site', 'roof']);
    for (const p of all) if (!keep.has(key(p))) this.hiddenMarks.add(raw, p, '');
    this.isolated = true;
    this.refresh(raw);
  }
  /** Hide things by their place in the file (a level, a room with what is in it, a part: #843). Doors and windows go with
   *  their wall. Returns how many were hidden. */
  hidePaths(raw: any, paths: Path[]): number {
    const n = this.hidden;
    for (const p of paths) if (p[4] !== 'openings') this.hiddenMarks.add(raw, p, '');
    this.refresh(raw);
    return this.hidden - n;
  }
  /** Show those again, leaving the rest hidden. */
  showPaths(raw: any, paths: Path[]): void {
    for (const p of paths) this.hiddenMarks.delete(p);
    this.refresh(raw);
  }
  /** Where each hidden thing is now (not what an isolated room hides): to remember them in this browser (#843). */
  hiddenPaths(): Path[] { return this.hiddenMarks.present.map(k => k.path); }
  /** One hidden thing again (the search's choice, #331). */
  show(raw: any, path: Path): void { this.hiddenMarks.delete(path); this.refresh(raw); }
  showAll(): void { this.hiddenMarks = new Marks(); this.isolated = false; this.refresh(this.raw); }

  /** Hide `paths` for an isolated room, on top of what is hidden already. Hides made while it lasts are dropped by
   *  showHouse(), which brings back exactly what was hidden before. */
  isolateRoom(raw: any, paths: Path[], room: { src: string; name: string }): void {
    if (this.saved) this.hiddenMarks = this.saved.marks.clone();
    else this.saved = { marks: this.hiddenMarks.clone(), isolated: this.isolated };
    this.roomMarks = new Marks();
    for (const p of paths) this.roomMarks.add(raw, p, '');
    this.room = room;
    this.refresh(raw);
  }
  showHouse(): void {
    if (!this.saved) return;
    this.hiddenMarks = this.saved.marks;
    this.isolated = this.saved.isolated;
    this.saved = null;
    this.roomMarks = new Marks();
    this.room = null;
    this.refresh(this.raw);
  }

  lock(raw: any, sels: Selection[]): void { for (const s of sels) this.lockedMarks.add(raw, s.path, plainName(raw, s)); }
  unlock(sels: Selection[]): void { for (const s of sels) this.lockedMarks.delete(s.path); }
  unlockAll(): void { this.lockedMarks = new Marks(); }

  /** Locked itself, or held by a lock: a door of a locked wall, a wall with a locked door. */
  isLocked(path: Path): boolean {
    if (this.lockedMarks.has(path)) return true;
    if (path[4] === 'openings') return this.lockedMarks.has(path.slice(0, 4));
    return path[2] === 'walls' && this.lockedMarks.present.some(k => k.path[4] === 'openings' && key(k.path.slice(0, 4)) === key(path));
  }
  /** The uid and place of everything locked itself, for marking a long list without looking each thing up. */
  lockedRefs(raw: any): Set<string> {
    const out = new Set<string>(), present = this.lockedMarks.present;
    if (!present.length) return out;
    const ids = uids(raw);
    for (const { path: p } of present) {
      const sec = p[0] === 'site' ? 'site' : String(raw.floors[p[1]].id), [list, i, sub, j] = p[0] === 'site' ? p.slice(1) : p.slice(2);
      out.add(i === undefined ? `${sec}.${list}` : `${sec}.${list}[${i}]${sub === undefined ? '' : `.${sub}[${j}]`}`);
      const uid = sub === undefined ? ids.get(uidKey(sec, String(list), Number(i))) : undefined;
      if (uid) out.add(uid);
    }
    return out;
  }
  /** Every wall that may not move (its place, "main.walls[2]"), for group.move's `fixed`. */
  fixedWalls(raw: any): string[] {
    const out = new Set<string>();
    for (const k of this.lockedMarks.present) if (k.path[2] === 'walls') out.add(`${raw.floors[k.path[1]].id}.walls[${k.path[3]}]`);
    return [...out];
  }

  /** Throws when an edit changed or removed something locked. */
  guard(after: any): void {
    if (!this.locked) return;
    const hit = this.lockedMarks.changedIn(after);
    if (hit.length) throw new LockedError(hit.length > 1 ? t('{what} and {n} more are locked. Unlock to change them.', { what: hit[0].label || t('An object'), n: hit.length - 1 }) : t('{what} is locked. Unlock to change it.', { what: hit[0].label || t('An object') }));
  }
  sync(raw: any, before: any): void {
    this.readParts(raw);
    if (!this.hiddenMarks.list.length && !this.lockedMarks.list.length && !this.room) return;
    this.roomMarks.sync(raw, before);
    this.saved?.marks.sync(raw, before);
    this.hiddenMarks.sync(raw, before);
    this.lockedMarks.sync(raw, before);
    this.refresh(raw);
  }

  // --- today's house and the planned one (#935) ---

  private readParts(raw: any): void {
    let parts: ResolvedPart[] = [];
    if (Array.isArray(raw?.house_parts) && raw.house_parts.some((p: any) => p?.replaces?.length))
      try { parts = resolveParts(raw, partsOf(raw)); } catch (e) { if (!(e instanceof PartError)) throw e; }      // the check says what is wrong with it
    this.parts = parts.some((p) => p.out) ? parts : [];
    this.takeOut();
  }
  private takeOut(): void {
    const out = this.parts.length ? outRefs(this.parts, this.isIn) : new Set<string>();
    if (out.size !== this.outNow.size || [...out].some((r) => !this.outNow.has(r))) this.version++;
    this.outNow = out;
    this.stated = new WeakMap();
  }
  private isIn = (p: ResolvedPart): boolean => p.built !== false || !this.offParts.has(p.id);
  /** Is this a planned part that takes the place of something: shown, its place is the planned house's, else today's. */
  switches(id: string): boolean { return this.parts.some((p) => p.id === id && p.built === false && !!p.out); }
  /** The planned parts that are not shown: where they are, today's house is. */
  get off(): string[] { return this.parts.filter((p) => this.switches(p.id) && this.offParts.has(p.id)).map((p) => p.id); }
  /** The parts that can be shown or not, for "today's house" and "the planned house". */
  get switching(): string[] { return this.parts.filter((p) => this.switches(p.id)).map((p) => p.id); }
  /** Show a planned part, or what is there today. True when that changed something. */
  showPart(id: string, on: boolean): boolean {
    if (this.offParts.has(id) !== on) return false;
    if (on) this.offParts.delete(id); else this.offParts.add(id);
    this.version++;
    this.takeOut();
    return true;
  }
  /** Not in the house as it is shown: replaced by a part that is, or in a planned part that is not. */
  out(ref: string | undefined): boolean { return !!ref && this.outNow.size > 0 && (this.outNow.has(ref) || this.outNow.has(wallOf(ref))); }
  /** The part that says so. `replaced`: it takes the thing's place; else the thing is in it and it is not shown. */
  outBy(ref: string): { part: ResolvedPart; replaced: boolean } | null {
    const names = (l: readonly string[] | undefined) => !!l && (l.includes(ref) || l.includes(wallOf(ref)));
    const by = this.parts.find((p) => this.isIn(p) && names(p.out)), inOff = this.parts.find((p) => !this.isIn(p) && names(p.refs));
    return by ? { part: by, replaced: true } : inOff ? { part: inOff, replaced: false } : null;
  }
  /** The house in the one state that is shown, with what is hidden in it: for figures, and tools that measure in it. */
  state(house: House): House {
    if (!this.parts.length || !replacesAny(house)) return house;
    let now = this.stated.get(house);
    if (!now) this.stated.set(house, now = houseWith(house, this.isIn));
    return now;
  }

  private refresh(raw: any): void {
    this.version++;
    this.raw = raw;
    this.hiddenRefs.clear();
    if (!this.hiddenMarks.list.length) this.isolated = false;
    if (!this.hiddenMarks.list.length && !this.roomMarks.list.length) return;
    const ids = uids(raw);
    for (const { path: p } of [...this.hiddenMarks.present, ...this.roomMarks.present]) {
      const sec = p[0] === 'site' ? 'site' : String(raw.floors[p[1]].id), [list, i] = p[0] === 'site' ? p.slice(1) : p.slice(2);
      this.hiddenRefs.add(i === undefined ? `${sec}.${list}` : `${sec}.${list}[${i}]`);
      const uid = ids.get(uidKey(sec, String(list), Number(i)));
      if (uid) this.hiddenRefs.add(uid);
    }
  }
  /** Is the thing with this uid or place hidden (a door with its wall), or not in the house as it is shown? */
  hides(ref: string | undefined): boolean {
    return this.out(ref) || !!ref && this.hiddenRefs.size > 0 && (this.hiddenRefs.has(ref) || this.hiddenRefs.has(ref.replace(/\.openings\[\d+\]$/, '')));
  }
  /** What is hidden, as it can be sent elsewhere (a picture, photo/shown.ts), and made again from that. */
  get refs(): string[] { return [...this.hiddenRefs]; }
  static of(refs: readonly string[]): ObjectStates { const s = new ObjectStates(); for (const r of refs) s.hiddenRefs.add(r); return s; }
  /** The house without what is hidden, to draw and build. The places in it stay those of the file. */
  shown(whole: House): House {
    const house = this.state(whole);
    if (!this.hiddenRefs.size) return house;
    const on = <T extends { src: string; uid?: string }>(l: T[]) => l.filter(x => !this.hides(x.uid) && !this.hides(x.src));
    const site = house.site;
    return {
      ...house,
      floors: house.floors.map(f => {
        const nth = <T>(list: string, l: T[]) => l.filter((_, i) => !this.hides(`${f.id}.${list}[${i}]`));
        return { ...f, walls: on(f.walls), doors: on(f.doors), rooms: on(f.rooms), stairs: on(f.stairs), furniture: on(f.furniture), devices: on(f.devices), lamps: on(f.lamps),
          ...(f.blocks ? { blocks: on(f.blocks) } : {}), ...(f.chimneys ? { chimneys: on(f.chimneys) } : {}), ...(f.balconies ? { balconies: on(f.balconies) } : {}), ...(f.wells ? { wells: on(f.wells) } : {}),
          motion: nth('motion', f.motion), leaks: nth('leaks', f.leaks), power: nth('power', f.power) };
      }),
      site: { ...site, roofs: on(site.roofs), outdoor: on(site.outdoor), ...(site.features ? { features: on(site.features) } : {}), ...(site.ramps ? { ramps: on(site.ramps) } : {}) },
    };
  }
}
