import { describeChange, type Change } from './changes.ts';
import { outerSide } from '../geom/outer-side.ts';
import { roofBuildings } from './building-view.ts';
import { plainRefusal } from './refusals.ts';
import { baseHash } from './draft-match.ts';
import { withoutModels } from './home-logic.ts';
// The editor's state: the house document, the selection, undo and redo, rebuilding the model after
// each edit (debounced), autosave. Tools and the panel change the house only through edit().
import type { ReadFile } from '../io/contracts.ts';

import type { House } from '../core/spec.ts';
import { plannedHouse } from '../core/part-states.ts';
import { HouseDocument, type Path } from './document.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { unitUnder } from '../core/kitchen-run.ts';
import { lampPairs } from '../core/ops/rest.ts';
import { unknownMaterials, unknownMaterialText } from '../core/ops/material.ts';
import { roofIndexOfSrc } from '../core/roof-level.ts';
import { roofPick } from './plan-roof.ts';
import { isChimneySrc } from './plan-chimney.ts';
import { coveringAt, floorId, floorWalls, openingAt, wallLine } from './edits.ts';
import { DraftQueue, FilesNotKept, folderWords, save as writeSource, type Home, type Source } from './files.ts';
import { History } from './history.ts';
import { DesignLocked, type DesignSession } from './design-session.ts';
import { SHOWN_MARK } from './shown-mark.ts';
import { ModelBuilder } from './model.ts';
import { Overlay } from './overlay.ts';
import { project, wallUnder, type WallLine } from './snap.ts';
import { planPicks, planScene, type PlanHit, type PlanPickOptions } from './plan-pick.ts';
import { sitePick } from './site-pick.ts';
import { plantingAt } from './planting-logic.ts';
import { hitSrc, terrainPick, terrainShape } from './terrain-edit.ts';
import { anchor, follow, refOf, type SelectionAnchor } from './selection-set.ts';
import { showSelection } from './selection-draw.ts';
import { ObjectStates } from './object-states.ts';
import { applyUnlocks, assertCertainty, parseUnlock, takeGrantedUnlocks } from '../core/certainty.ts';
import { ConstraintError, constraintSnap, enforceConstraints, releaseGone, takePulled } from '../core/constraints.ts';
import { freeBreaks, newBreaks } from '../core/rule-check.ts';
import { CHECK_EVENT, refuseBreaks } from './work-hints.ts';
import { HouseStateError } from '../core/document-check.ts';
import { blockedWords } from './rule-words.ts';
import { linkRefusal } from './link-words.ts';
import type { Viewport } from './viewport.ts';
import { t, tn } from './i18n.ts';
import { showHouseProblem } from './file-problem.ts';
import { mark, note, stage, tally } from './perf.ts';
import { changedRoot } from './wire.ts';
import { isGarden } from './three-scene.ts';

export type SelKind = 'wall' | 'opening' | 'room' | 'item' | 'stair' | 'void' | 'roof' | 'entry';

export interface Selection {
  kind: SelKind;
  path: Path;
  label: string;
  src?: string;           // a wall's, room's, stair's src
  uid?: string;           // an item's
  wall?: string;          // an opening: its wall's src
  index?: number;         // an opening: its index in the wall's openings
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Array.isArray(v) ? v : Object.values(v as object)) deepFreeze(x);
  }
  return v;
}

/** The longest the panels wait for the build worker to have its files when a house is opened, ms. */
const PANELS_WAIT = 1000;

/** Why an edit was refused, as the user is told. */
export function refusalWords(e: unknown): string {
  if (e instanceof HouseStateError) return t('Home Studio lost track of the house file during this change, so the change was not made. Your house is as it was just before, and you can save it. Please report this: {detail}', { detail: e.detail });
  return linkRefusal(e) ?? (e instanceof ConstraintError && e.code === 'driven' ? t('A rule keeps this in place. To move it, remove the rule in House settings ▸ Rules and limits.') : (e as Error).message);
}

export interface EditOptions { unlock?: string[]; reconfirm?: boolean; amend?: boolean; then?: (doc: HouseDocument) => void;
  /** make the newest step anew: its house before it (`history.top`), which `fn` changes instead (#1006) */ from?: string }

/** One gesture's edits: the house before its step of undo, and as it left it. */
export interface EditGroup { start?: string; after?: string }

/** What a drag or a click here would do: commands, or a function that changes a copy (`key`: the same key, the same result). */
export type Draft = readonly EditCommand[] | {
  key: string;
  apply: (doc: HouseDocument) => unknown;
  /** things shown as hidden (a menu's preview, #340) */
  hide?: Selection[];
  /** draw no selection marks: the places the selection is named by are not the same in this house */
  bare?: boolean;
};

/** Why an edit of the alternative being edited cannot be kept in it (one of a building or of the look only, #855); null: it can. */
export type AltCheck = (before: string, after: string, raw: unknown) => string | null;

export class Editor {
  private docNow: HouseDocument | null = null;
  /** The house file being edited. Free (#914): an edit that breaks a design rule is made, unless the owner asked for such
   *  edits to be refused (work-hints.ts refuseBreaks); what clones it for a drag or a try is the same. */
  get doc(): HouseDocument | null { return this.docNow; }
  set doc(d: HouseDocument | null) { if (d) d.free = !refuseBreaks(); this.docNow = d; }
  house: House | null = null;
  source: Source | null = null;
  selection: Selection | null = null;
  /** the rest of a multiple selection (#209); `selection` leads it */
  private extras: Selection[] = [];
  private anchors = new Map<Selection, SelectionAnchor>();
  /** what the pointer is over (the Select tool), outlined faintly */
  hovered: Selection | null = null;
  /** hidden and locked objects: this session only, never in the house file */
  readonly states = new ObjectStates();
  history = new History<Change>();
  builder = new ModelBuilder();
  overlay: Overlay;
  gridStep = 0.05;
  private savedText: string | null = null;
  /** fingerprint of the file's text this house started from or was last saved as (#398: whose draft is whose) */
  base: string | undefined;
  baseText: string | undefined;     // that file's text, kept with drafts so their differences can be listed (#305)
  savedAt: number | undefined;      // when this house was last saved here
  /** Model files that are missing: what uses them is left out of the 3D model, not out of the file (#305). */
  skipModels: ReadonlySet<string> = new Set();
  private generation = 0;
  /** counts the houses opened; a reload or edit of the same one keeps it */
  session = 0;
  saving = false;

  /** What counts as saved, to mark that step in the history list (#583); null for an unsaved draft. */
  get savedSource(): string | null { return this.savedText; }

  get dirty(): boolean {
    return !!this.doc && this.fileDoc!.toString() !== this.savedText;
  }
  error: string | null = null;         // the house file doesn't normalize
  unread = '';                          // the file the failed build could not read, '' when it was something else
  engine = '';
  private buildRevision = 0;
  get revision(): number { return this.buildRevision; }
  /** Geometry matches this exact document. Wait for the next render before capturing pixels. */
  get ready(): boolean { return !this.error && this.lastBuild?.revision === this.revision; }
  lastBuild: { revision: number; generation: number; ms: number; total: number; show: number; changed: string[]; engine: string } | null = null;
  private listeners = new Set<(what: 'doc' | 'selection' | 'model' | 'status') => void>();
  private rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  private building = false;
  private again = false;
  readonly drafts = new DraftQueue(undefined, e => {
    if (typeof document !== 'undefined') this.toast(e instanceof FilesNotKept ? e.message : t('Local recovery unavailable: {n}', { n: String(e) }));
  });

  constructor(readonly vp: Viewport) {
    this.drafts.onKept = () => this.emit('status');
    this.overlay = new Overlay(vp);
  }

  on(fn: (what: 'doc' | 'selection' | 'model' | 'status') => void): void {
    this.listeners.add(fn);
  }

  off(fn: (what: 'doc' | 'selection' | 'model' | 'status') => void): void {
    this.listeners.delete(fn);
  }

  emit(what: 'doc' | 'selection' | 'model' | 'status'): void {
    stage('told ' + what, () => { for (const fn of this.listeners) fn(what); });
  }

  /** Material ids the house does not define (drawn magenta; the panel marks the item). */
  get badMaterials() {
    return unknownMaterials(this.raw);
  }

  private loggedBad = '';

  /** The house file as plain data: read once per state of the file and shared, so it is frozen. One draw of the House
   *  tab asked for it some fifty times, a deleted wall two hundred, each a walk of the whole file (#776). Whoever
   *  needs to change it takes a copy (structuredClone) or `doc.raw()`, which is the caller's own. */
  get raw(): any {
    const doc = this.doc;
    if (!doc) return {};
    const text = doc.seedText();          // only to tell the states apart; never kept or written
    const k = this.rawKept;
    if (k && k.doc === doc && k.text === text) return k.raw;
    tally('file read as data');
    const raw = deepFreeze(doc.raw());
    this.rawKept = { doc, text, raw };
    return raw;
  }
  private rawKept: { doc: HouseDocument; text: string; raw: any } | null = null;

  /** The floor on show, by its place in `raw`. An alternative (#388) lists floors of its own: then the same floor of the
   *  house, or the nearest place in its list. */
  get floorIndex(): number {
    if (!this.looking || this.asTrial) return this.vp.floor;
    const floors: any[] = this.raw?.floors ?? [], id = this.vp.floors[this.vp.floor]?.id;
    const i = floors.findIndex((_, k) => floorId(this.raw, k) === id);
    return i >= 0 ? i : Math.max(0, Math.min(this.vp.floor, floors.length - 1));
  }

  get floorId(): string {
    return floorId(this.raw, this.floorIndex);
  }

  /** Load a house file's text (a new document: history starts over unless keepHistory). */
  load(text: string, source: Source | null, opts: { keepHistory?: boolean; dirty?: boolean; draftId?: string; base?: string; baseText?: string } = {}): void {
    let doc: HouseDocument;
    try { doc = stage('parse the file', () => HouseDocument.parse(text)); } catch (e) {
      // the editor refuses this file: say why where tools can read it (studio.ed.error) and on the console (#128)
      this.error = (e as Error).message || String(e);
      console.error('Could not read the house file:', this.error);
      this.emit('status');
      throw e;
    }
    if (!opts.keepHistory) this.drafts.open(opts.draftId);
    if (this.trial === this.early) this.trial = null;      // the plan of a change to the house that was open
    this.early = null;
    this.looking = null;
    if (this.designs) { this.history = this.designs.houseHistory; this.doc = this.designs.house; this.designs = null; }
    if (this.editing) { this.history = this.editing.houseHistory; this.doc = this.editing.house; this.editing = null; }
    const previous = this.doc?.raw();
    this.doc = doc;
    if (source || !opts.keepHistory) this.source = source;
    this.generation++;
    if (!opts.keepHistory) {
      this.session++;
      this.history.clear();
      this.loggedBad = '';
      this.builder.reset();
      this.builder.newFiles();
      this.vp.clearModel();
      this.vp.roof = false;
      if (this.house) this.vp.setFloors([]);
      this.house = null;
      this.lastBuild = null;
      this.selection = null;
      this.hovered = null;
      this.extras = [];
      this.anchors.clear();
      this.states.clear(doc.raw());
      this.vp.reframe();
    }
    else this.states.sync(doc.raw(), previous);
    this.savedText = opts.dirty ? null : doc.toString();
    // a restored draft keeps the base it came with (none for drafts made before bases were kept)
    if (!opts.keepHistory) {
      this.base = opts.dirty ? opts.base : baseHash(text);
      this.baseText = opts.dirty ? opts.baseText : text;
      this.skipModels = new Set();
      this.savedAt = undefined;
    }
    this.rebuild(true);
    if (!opts.keepHistory) this.buildAtOnce();
    this.emit('doc');
    this.validateSelection();
  }

  // --- opening (#787) ----------------------------------------------------------------------------------
  // A house just opened goes to the build worker first, and the panels are drawn from it while the worker builds. The
  // worker asks the page for each model file, and a page busy with the panels does not answer: so they wait until it
  // has the last of them, which can be most of the build, and never longer than PANELS_WAIT.
  private late: Set<() => void> | null = null;
  private lateTimer: ReturnType<typeof setTimeout> | undefined;

  private buildAtOnce(): void {
    // one that does not read waits its turn as always: the build says why, after the page is itself again
    try { this.doc!.house({ dir: '.' }); } catch { return; }
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = null;
    if (typeof Worker !== 'undefined' && typeof document !== 'undefined') {
      this.late ??= new Set();
      this.builder.onHanded = () => this.drawLate();
      clearTimeout(this.lateTimer);
      this.lateTimer = setTimeout(() => this.drawLate(), PANELS_WAIT);
    }
    void this.runBuild();
  }
  /** While a house opens: `draw` runs in a moment, once, and this is true. Else false, and the caller draws now. */
  soon(draw: () => void): boolean {
    this.late?.add(draw);
    return !!this.late;
  }
  private drawLate(): void {
    const { late } = this;
    if (!late) return;
    clearTimeout(this.lateTimer);
    this.late = null;
    for (const draw of late) draw();
  }

  /** A write may finish after edits, undo, or even opening a different house. */
  async save(as = false, write = writeSource) {
    if (!this.doc || !this.source) return 'unavailable';
    if (this.saving) return 'busy';
    const generation = this.generation;
    const source = this.source;
    const text = this.fileDoc!.toString();      // the house itself, never a shown design (#688)
    this.saving = true;
    try {
      const result = await write(source, text, as);
      if (this.generation !== generation) return 'obsolete';
      if (result.kind === 'written' || result.kind === 'kept') {
        this.savedText = text;
        this.base = baseHash(text);
        this.baseText = text;
        this.savedAt = Date.now();
        if (result.kind === 'written' && result.handle !== source.handle) {
          const { handle } = result;
          // Save As to another file is no longer the project's house (#398)
          const same = !!await source.handle?.isSameEntry?.(handle);
          // beside the file it was in, the house still has its folder
          const folder = !same && source.dir && (await source.dir.resolve?.(handle).catch(() => null))?.length === 1 ? folderWords(source.dir.name) : undefined;
          if (this.generation !== generation) return 'obsolete';
          const home: Home = { file: handle.name, kind: folder ? 'folder' : 'file', ...(folder ? { folder } : {}) };
          this.source = same ? { ...source, handle } : { ...source, handle, name: handle.name, label: handle.name, project: undefined, home, lost: undefined, kept: undefined, archive: undefined, extra: undefined };
          if (!same) this.leaveDesigns();       // the designs are kept beside the other file
        }
        this.drafts.update(this.dirty ? this.fileDoc!.toString() : null, this.source, this.base, this.baseText);
        void this.drafts.flush();
        this.emit('status');
      }
      return result.kind;
    } finally {
      this.saving = false;
    }
  }

  /** The same house, now kept in another place (Save as project, #398). `written` is what the new house file holds;
   *  `relink` rewrites the file references of every version, so undo and unsaved edits work there too. */
  moveTo(source: Source, written: string, relink: (text: string) => string): void {
    if (!this.doc) return;
    this.leaveDesigns();
    this.leaveEditing();
    const now = this.doc!.toString(), next = relink(now), original = this.raw;
    this.history.map(relink);
    if (next !== now) this.doc = HouseDocument.parse(next);
    this.source = source;
    this.generation++;          // a save still running belongs to the old place
    this.savedText = HouseDocument.parse(written).toString();
    this.base = baseHash(written);
    this.baseText = written;
    this.savedAt = Date.now();
    this.builder.reset();
    this.builder.newFiles();
    this.changed(original);
    void this.drafts.flush();
    this.emit('status');
  }

  /** The open house with its edits is connected to a file (#818): its own again after a restart, or none any more. */
  connect(source: Source): void {
    this.source = source;
    this.generation++;          // a save still running belongs to the old place
    this.skipModels = new Set();
    this.builder.reset();
    this.builder.newFiles();
    this.rebuild(true);
    this.drafts.update(this.dirty ? this.fileDoc!.toString() : null, this.source, this.base, this.baseText);
    void this.drafts.flush();
    this.emit('status');
  }

  private group: EditGroup | null = null;

  /** Run `fn`, whose edits belong to one gesture (a held key, a wheel burst, #334): all runs with the same
   *  `group` are one step of undo, unless something else changed the house in between. */
  inGroup(group: EditGroup, fn: () => void): void {
    this.group = group;
    try { fn(); } finally { this.group = null; }
  }

  /** Take back the gesture's step, leaving nothing to redo. False: it has none that is still the newest. */
  cancelGroup(group: EditGroup): boolean {
    if (!this.doc || this.looking || group.start === undefined || group.after !== this.doc.toString() || this.history.top !== group.start) return false;
    this.history.drop();
    this.restore(group.start);
    return true;
  }

  /** Why the last refused edit was refused. */
  refusal = '';

  /** Make one edit; it becomes one step of undo. False (and nothing changed) when it failed. A change to a measurement
   *  marked confirmed (#362) is refused unless `unlock` names it ("w1:length", "w1:all"; the owner's say-so) or a command
   *  batch in `fn` unlocked it; an unlocked quantity stays confirmed with `reconfirm`, else it becomes unmarked.
   *  `amend` adds the change to the last step instead of making a new one (rooms following the wall just drawn, #421).
   *  `then`: what follows from the change, made after it in the same edit with one check (the rooms round a deleted wall,
   *  #834); the history list names the change itself. */
  edit(fn: (doc: HouseDocument) => void, opts: EditOptions = {}): boolean {
    if (!this.doc || this.lookOnly()) return false;
    const te = performance.now();
    try { return this.editNow(fn, opts); } finally { note('edit', performance.now() - te); }
  }
  private editNow(fn: (doc: HouseDocument) => void, opts: EditOptions): boolean {
    if (!this.doc) return false;
    const before = this.doc.toString();
    const original = this.raw;
    let was = original;
    let released = 0, mid: any = null, named: any = null, unlocked: ReturnType<typeof takeGrantedUnlocks> = [];
    takePulled(this.doc);
    this.doc.free = !refuseBreaks();
    try {
      if (opts.from !== undefined) { this.doc.rollback(opts.from); was = this.raw; }
      for (const step of opts.then ? [fn, opts.then] : [fn]) {
        const rules = constraintSnap(this.doc);   // relationships that hold (#213, #438): the same step moves what follows
        step(this.doc);
        if (rules) { released += releaseGone(this.doc, rules).length; mid = this.raw; enforceConstraints(this.doc, rules); }
        if (opts.then && step === fn) named = this.raw;
      }
      this.states.guard(this.raw);
      // confirmed measurements (#362): whatever changed the document (a command batch, the inspector's doc.set, a
      // removal) may not change a confirmed quantity unless a batch in this edit unlocked it
      unlocked = [...takeGrantedUnlocks(this.doc), ...(opts.unlock ?? []).map((u) => parseUnlock(u, !!opts.reconfirm))];
      applyUnlocks(this.doc, assertCertainty(original, this.raw, unlocked));
      this.doc.check();   // inside the try: a wrong parsed file (#657) takes the edit back like any refusal
      // a shown design (#688): the change goes into it, and a change anywhere else is refused
      if (this.designs) this.doc = this.designs.accept(before, this.doc);
      const not = this.editing?.check?.(before, this.doc.toString(), this.raw);
      if (not) throw new Error(not);
    } catch (e) {
      // name the rule only when the edit by itself would have been allowed: then it is the rule that pulls
      const pulled = takePulled(this.doc);
      const lost = e instanceof HouseStateError ? e : null;
      if (lost) console.error(lost.message);
      let own = !!mid && !lost;
      if (own) try { this.states.guard(mid); assertCertainty(original, mid, unlocked); } catch { own = false; }
      const blocked = own && !(e instanceof DesignLocked) ? blockedWords(e, this.doc, pulled) : null;
      this.doc = HouseDocument.parse(before);   // `before` was checked when it was read, so it can be saved
      this.refusal = blocked ?? refusalWords(e);
      this.toast(this.refusal, e instanceof DesignLocked ? { label: t('Back to present'), run: () => this.leaveDesigns() } : undefined);
      return false;
    }
    if (released) this.toast(tn(released, 'A rule about something that is gone was removed.', '{n} rules about things that are gone were removed.'));
    if (this.doc.toString() === before) return true;
    if (this.doc.free) this.tellBreaks(before);
    const group = this.group, joins = !!group && group.after === before && this.history.top === group.start;
    if (!opts.amend && !joins) {
      if (opts.from !== undefined) this.history.drop();
      if (this.doc.toString() !== opts.from) this.history.push(opts.from ?? before, describeChange(was, named ?? this.raw));
      if (group) group.start = before;
    }
    if (group) {
      group.after = this.doc.toString();
      if (joins && group.after === group.start) this.history.drop();      // back where it began: nothing to undo
    }
    this.changed(original);
    return true;
  }

  /** What the house broke when it was last looked at, and the look under way (#914). */
  private broken: { text: string; list: ReturnType<typeof freeBreaks> } | null = null;
  private breaksOf: { before: string; session: number; timer: ReturnType<typeof setTimeout> } | null = null;
  /** Says which design rules an edit broke, a moment after it: a large house takes a while to go through, and edits that
   *  follow close on each other are told of together. Only what was not broken before them. */
  private tellBreaks(before: string): void {
    const of = this.breaksOf?.session === this.session ? this.breaksOf.before : before;
    clearTimeout(this.breaksOf?.timer);
    this.breaksOf = { before: of, session: this.session, timer: setTimeout(() => {
      const same = this.breaksOf?.session === this.session;
      this.breaksOf = null;
      if (!same || !this.doc || this.alternative !== null) return;
      const had = this.broken?.text === of ? this.broken.list : freeBreaks(HouseDocument.parse(of)), now = freeBreaks(this.doc);
      this.broken = { text: this.doc.toString(), list: now };
      const n = newBreaks(had, now).length;
      if (n) this.toast(tn(n, 'Done. It breaks a design rule: Check the house lists it.', 'Done. It breaks {n} design rules: Check the house lists them.'),
        { label: t('Check the house'), run: () => window.dispatchEvent(new Event(CHECK_EVENT)) });
    }, 250) };
  }

  undo(count = 1): void {
    if (!this.doc || this.lookOnly()) return;
    const disk = this.history.changes.slice(0, count).some((c) => c?.disk);
    const text = this.history.undo(this.doc.toString(), count);
    if (text === null) return;
    this.stepTo(text);
    if (disk) this.toast(t('This took back what changed in the file. Saving now replaces it.'));
  }

  redo(count = 1): void {
    if (!this.doc || this.lookOnly()) return;
    const t = this.history.redo(this.doc.toString(), count);
    if (t !== null) this.stepTo(t);
  }

  /** Told of an undo or redo (#339): the house file before and after, and the house as it was built before. */
  onHistory: ((before: any, after: any, oldHouse: () => House | null) => void) | null = null;

  private stepTo(text: string): void {
    const before = this.raw, was = this.doc!, built = this.ready ? this.house : null;
    try { this.restore(text); } catch (e) { if (!(e instanceof DesignLocked)) throw e; return this.toast(e.message); }
    this.onHistory?.(before, this.raw, () => {
      try { return built ?? was.house({ dir: '.' }); } catch { return null; }
    });
  }

  /** Show a detached building, or the house (null): the Select tool's double click at the Site level (main.ts). */
  openBuilding: (building: string | null) => void = () => {};
  /** main.ts: to the roof level, where a roof's handles are, with `s` selected (#872) */
  openRoof: (s: Selection) => void = () => {};

  private restore(text: string): void {
    const original = this.raw;
    const next = HouseDocument.parse(text);
    this.doc = this.designs ? this.designs.accept(this.doc!.toString(), next, false) : next;
    this.changed(original);
  }

  /** The file was changed by something else (#473): `text` becomes the open house, one undo step, and `disk` is what
   *  counts as saved. Throws, changing nothing, when either cannot be read. */
  takeFromDisk(text: string, disk: string): void {
    const doc = HouseDocument.parse(text), saved = HouseDocument.parse(disk).toString();
    this.leaveDesigns();
    this.leaveEditing();
    this.stopLooking();                  // before the floor is read: an alternative has floors of its own
    const before = this.doc!.toString(), original = this.raw, floor = this.floorId;
    this.doc = doc;
    this.savedText = saved;
    this.base = baseHash(disk);
    this.baseText = disk;
    if (doc.toString() !== before) {
      this.history.push(before, { label: t('Updated from the file'), shifted: ['*'], disk: baseHash(disk) });
      this.keepFloor(floor);
      this.changed(original);
    }
    this.emit('status');
  }
  /** Stay on the floor with this id: another text may list the floors in another order. */
  private keepFloor(id: string): void {
    const i = (this.raw?.floors ?? []).findIndex((_: any, k: number) => floorId(this.raw, k) === id);
    if (i >= 0 && i !== this.vp.floor && !this.vp.site && !this.vp.roof) this.vp.floor = i;
  }

  // --- a design alternative (#388) ----------------------------------------------------------------
  // It is only drawn: `doc`, `house`, undo and the drafts stay the person's own house throughout, so saving, autosave,
  // publishing, exports and a reload never see it. Nothing can be edited while one is shown.
  private looking: { title: string; doc: HouseDocument; house: House; bare: true } | null = null;
  private lookDrawn: (() => void)[] = [];

  /** What the alternative on show is called; null while the house itself is shown. */
  get alternative(): string | null { return this.looking?.title ?? null; }
  /** The alternative on show, to read what is in it (#795); `raw` is a copy, made when asked for. */
  get shownAlternative(): { title: string; readonly raw: any; house: House } | null {
    const look = this.looking;
    return look && { title: look.title, house: look.house, get raw() { return look.doc.raw(); } };
  }

  /** Draw this house text in the plan and in 3D in place of the open house. Throws, changing nothing, when it cannot be
   *  read. Resolves when the model is drawn, or when something else is shown instead. */
  showAlternative(title: string, text: string): Promise<void> {
    if (!this.doc) throw new Error(t('Open a house first.'));
    const doc = HouseDocument.parse(text), house = doc.house({ dir: '.' });
    if (this.altDirty) throw new Error(this.unsavedWords());
    this.leaveEditing();
    this.leaveDesigns();
    this.settleLook();
    this.looking = { title, doc, house, bare: true };
    this.held = null;
    this.endLive();
    this.select(null);
    for (const f of this.onLive) f();
    this.emit('status');
    return new Promise((done) => { this.lookDrawn.push(done); void this.runBuild(); });
  }

  /** Back to the house itself, as it was. */
  leaveAlternative(): void {
    if (!this.stopLooking()) return;
    for (const f of this.onLive) f();
    this.rebuild(true);
    this.select(null);
    this.emit('status');
  }

  private stopLooking(): boolean {
    if (!this.looking) return false;
    this.vp.floor = this.floorIndex;         // its floors were on show, perhaps more of them
    this.looking = this.trial = null;
    this.liveModel = false;
    this.settleLook();
    return true;
  }
  private settleLook(): void { for (const done of this.lookDrawn.splice(0)) done(); }

  /** True, and said, while an alternative is shown: nothing may change the house behind it. */
  lookOnly(): boolean {
    if (!this.looking) return false;
    this.refusal = t('You are looking at “{name}”. Go back to the house to change it.', { name: this.looking.title });
    this.toast(this.refusal, { label: t('Back to the house'), run: () => this.leaveAlternative() });
    return true;
  }

  /** An alternative was chosen: `text`, made from the house as it is (`from`), becomes the open house. One undo step.
   *  Throws, changing nothing, when it cannot be read, a locked object would change or the house is another by now. */
  takeAlternative(text: string, from: string, label: string): void {
    const doc = HouseDocument.parse(text);
    if (this.designs || this.editing || this.doc?.toString() !== from) throw new Error(t('The house was changed meanwhile. Look at the alternative once more.'));
    this.states.guard(doc.raw());
    this.stopLooking();
    const original = this.raw, floor = this.floorId;
    this.doc = doc;
    if (doc.toString() !== from) this.history.push(from, { label, words: label, shifted: ['*'] });
    this.keepFloor(floor);
    this.changed(original);
    this.emit('status');
  }

  /** True while a change puts the selection right, just before it tells of the change itself ('doc'): what is drawn
   *  again for both (the panel) can wait for that one. */
  settling = false;

  private together = 0;
  private waiting = new Set<() => void>();

  /** Several changes made in one go (Delete: the things go, the selection is put right, the rooms follow): what is
   *  drawn from all of them and read by nobody meanwhile (the side panel) is drawn once, when `fn` returns (#786). */
  allAtOnce<T>(fn: () => T): T {
    this.together++;
    try { return fn(); }
    finally {
      if (--this.together === 0) {
        const run = [...this.waiting];
        this.waiting.clear();
        for (const f of run) f();
      }
    }
  }

  /** Run `draw` now, or once when the changes being made in one go are all made. */
  whenChanged(draw: () => void): void {
    if (this.together) this.waiting.add(draw); else draw();
  }

  private changed(original: any): void {
    this.early = null;
    this.endLive();                 // in 3D what is shown stays until the model of the change itself is ready
    this.liveModel = false;
    this.states.sync(this.raw, original);
    this.rebuild();
    this.showEarly();
    this.settling = true;
    try { this.validateSelection(); } finally { this.settling = false; }
    this.emit('doc');
    if (this.early) stage('plan at once', () => { for (const f of this.onLive) f(); this.drawSelection(); });
    this.changedAt = performance.now();
    this.drafts.update(this.dirty ? this.fileDoc!.toString() : null, this.source, this.base, this.baseText);
  }

  // --- building designs shown (#688, design-session.ts) -------------------------------------------
  // `doc` is then the house with the designs on it, drawn and edited as usual, with an undo history of its own. The
  // house itself waits in the session: everything that keeps, saves or sends the house takes `fileDoc`.
  designs: DesignSession | null = null;

  /** The house itself: what is saved, published and exported. `doc` while no design is shown. */
  get fileDoc(): HouseDocument | null { return this.designs?.house ?? this.editing?.house ?? this.doc; }

  /** Show the designs `make` puts on the house; with none that can be shown, back to the house. */
  showDesigns(make: (house: HouseDocument) => DesignSession): DesignSession | null {
    if (!this.doc) return null;
    if (this.editing) { this.toast(t('Go back to the house first: “{name}” is being edited.', { name: this.editing.title })); return null; }
    this.stopLooking();
    const session = make(this.fileDoc!);
    if (!session.shown.size) { this.leaveDesigns(); return session; }
    session.houseHistory = this.designs?.houseHistory ?? this.history;
    this.swapHouse(session, session.doc, new History<Change>());
    return session;
  }

  /** Back to the present: the house and its own undo history, as they were. */
  leaveDesigns(): boolean {
    if (!this.designs) return false;
    this.swapHouse(null, this.designs.house, this.designs.houseHistory);
    return true;
  }

  private swapHouse(session: DesignSession | null, doc: HouseDocument, history: History<Change>): void {
    this.stopLooking();
    const house = doc.house({ dir: '.' }), original = this.raw, floor = this.floorId;
    this.select(null);
    this.designs = session;
    this.doc = doc;
    this.history = history;
    this.group = null;
    this.house = house;        // at once: nothing may read the other house until the model is built
    this.keepFloor(floor);
    this.changed(original);
    this.emit('status');
  }

  // --- an alternative edited (#842) ----------------------------------------------------------------
  // As with building designs, `doc` is then the alternative, drawn and edited as usual with an undo history of its own,
  // marked so that nothing saves it as the house (shown-mark.ts). The house and its undo wait here, and `fileDoc` is the
  // house: drafts, autosave and `dirty` stay the house's. Saving writes the alternative's file (alternatives-panel.ts).
  editing: { title: string; house: HouseDocument; houseHistory: History<Change>; saved: string; check?: AltCheck } | null = null;

  /** What the alternative being edited is called; null while the house itself is edited. */
  get editingAlternative(): string | null { return this.editing?.title ?? null; }
  /** The alternative being edited has changes that are not in its file. */
  get altDirty(): boolean { return !!this.editing && !!this.doc && this.doc.toString() !== this.editing.saved; }
  /** The alternative being edited, as its own house text (without the mark). */
  get altText(): string | null {
    if (!this.editing || !this.doc) return null;
    const s = this.doc.toString();
    return s.startsWith(SHOWN_MARK) ? s.slice(SHOWN_MARK.length) : s;
  }
  unsavedWords(): string { return t('Save or discard the changes to “{name}” first.', { name: this.editing?.title ?? '' }); }

  /** Edit this alternative's house text in place of the house. Throws, changing nothing, when it cannot be read or the
   *  alternative being edited has unsaved changes. `check`: what an edit may not do (it is then taken back, and said). */
  editAlternative(title: string, text: string, check?: AltCheck): void {
    if (!this.doc) throw new Error(t('Open a house first.'));
    if (this.altDirty) throw new Error(this.unsavedWords());
    const doc = HouseDocument.parse(SHOWN_MARK + text);
    doc.house({ dir: '.' });
    this.leaveEditing();
    this.leaveDesigns();
    this.stopLooking();
    this.editing = { title, house: this.doc!, houseHistory: this.history, saved: doc.toString(), ...(check ? { check } : {}) };
    this.swapHouse(null, doc, new History<Change>());
  }
  /** What the alternative's file now holds, as the edited document's text (`doc.toString()` when the save began). */
  altSaved(text: string, title?: string): void {
    if (!this.editing) return;
    this.editing.saved = text;
    if (title) this.editing.title = title;
    this.emit('status');
  }
  /** Back to the house and its own undo; what was not saved in the alternative is dropped (the caller asks first). */
  leaveEditing(): boolean {
    const e = this.editing;
    if (!e) return false;
    this.editing = null;
    this.swapHouse(null, e.house, e.houseHistory);
    return true;
  }

  /** The house opened, but names materials it does not define: say so on screen and in the console (once per set). */
  private reportBadMaterials(): void {
    const bad = this.badMaterials;
    const key = bad.map((u) => u.at.join('.') + '=' + u.id).join('|');
    if (key === this.loggedBad) return;
    this.loggedBad = key;
    if (!bad.length) return;
    for (const u of bad) console.warn(unknownMaterialText(u));
    this.toast(tn(bad.length, '{n} unknown material ({ids}): drawn in magenta. Select the item to see where.', '{n} unknown materials ({ids}): drawn in magenta. Select the item to see where.', { ids: [...new Set(bad.map((u) => u.id))].join(', ') }));
  }

  // --- the plan at once (#772) -----------------------------------------------------------------------
  // The plan is drawn from the house as read, which takes a few milliseconds; the 3D model takes the build. So after a
  // change the plan shows the new house at once, as it shows a drag's: `early` is the document itself as a trial. It
  // goes when its model is built. `house` and `ready` keep their meaning: the house whose model is on screen.
  private early: { doc: HouseDocument; house: House; revision: number } | null = null;
  private changedAt = 0;          // when the last change was made, for `bun run perf`

  private showEarly(): void {
    if (this.looking || !this.vp.drafting || !this.house || !this.doc) return;
    let house: House;
    try { house = this.doc.house({ dir: '.' }); } catch { return; }      // it does not read: the build says why
    this.early = this.trial = { doc: this.doc, house, revision: this.revision };
  }

  /** Rebuild the model (one build at a time; while one runs, the next waits a moment for more changes). */
  rebuild(now = false): void {
    this.buildRevision++;
    this.again = false;
    this.error = null;
    this.engine = this.lastBuild ? t('Updating · previous model') : t('Building…');
    if (this.rebuildTimer && this.group && !now) return;      // a held key must not put the model off until it is let go
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(() => { this.rebuildTimer = null; void this.runBuild(); }, now || !this.building ? 0 : 80);
  }

  // --- what is dragged, drawn where it would land (#487) -----------------------------------------
  // The release's own commands, tried on a copy: the plan and the 3D model show the copy while the drag lasts. The
  // document, undo and `house` stay as they are until the release commits, so tools go on measuring from there.
  private trial: { doc: HouseDocument; house: House; bare?: boolean; revision?: number } | null = null;
  /** The marks are being drawn on the trial (asDrawn): `doc` and `house` are its own for the moment. */
  asTrial = false;
  private liveKey = '';
  private liveNext: Draft | null = null;
  private held: Draft | null = null;
  private liveFrame = 0;
  /** Told when what is drawn during a drag changes; apart from on(), whose listeners redraw panels. */
  readonly onLive = new Set<() => void>();
  private liveModel = false;        // the 3D model may show a trial
  /** The 3D model is on screen beside the plan (split-view.ts): a drag in the plan is built into it too. */
  modelShown: () => boolean = () => false;

  /** A draft that stays on show until it is dropped (null): an AI's answer being reviewed (#419). Nothing is in the
   *  document before the person adds it. Call again after an edit to show it on the changed house. */
  hold(draft: Draft | null): void {
    this.held = draft;
    this.liveKey = '';
    this.live(draft);
  }
  /** Changes when another house is opened in this editor. */
  get opened(): number { return this.generation; }

  /** Show the house as `cmds` would leave it; null: as it is. What the commands refuse is not drawn: the last place
   *  that was allowed stays, and the tool says why. At most one trial per frame. */
  live(cmds: Draft | null): void {
    if (this.looking) return;
    // nothing dragged: back to what is held for review, if anything
    if (this.held && (!cmds || (!('apply' in cmds) && !cmds.length))) cmds = this.held;
    if (!cmds) {
      const shown = this.trial;
      this.endLive();
      if (shown) { for (const f of this.onLive) f(); this.drawSelection(); }
      if (this.liveModel) { this.liveModel = false; this.rebuild(true); }
      return;
    }
    if (!('apply' in cmds) && !cmds.length && (!this.trial || this.trial === this.early) && !this.liveNext) { this.liveKey = ''; return; }      // nothing to put back
    const key = 'apply' in cmds ? cmds.key : JSON.stringify(cmds);
    if (key === this.liveKey) return;
    this.liveKey = key;
    this.liveNext = cmds;
    this.nextTrial();
  }
  /** Try the newest commands in the next frame; in 3D not before the model on its way is there. */
  private nextTrial(): void {
    if (!this.liveNext || (this.building && !this.vp.drafting)) return;
    this.liveFrame ||= requestAnimationFrame(() => {
      this.liveFrame = 0;
      const cmds = this.liveNext;
      this.liveNext = null;
      const next = cmds && this.tryOut(cmds);
      if (!next) return;
      this.trial = next;
      for (const f of this.onLive) f();
      if (this.vp.drafting && !this.modelShown()) return this.drawSelection();
      this.liveModel = true;
      if (this.vp.drafting) this.drawSelection();
      void this.runBuild();
    });
  }
  private endLive(): void {
    if (this.liveFrame) cancelAnimationFrame(this.liveFrame);
    this.liveFrame = 0;
    this.liveKey = '';
    this.liveNext = null;
    this.trial = this.looking ?? this.early;           // an alternative stays on show, and the plan of a change not built yet
  }
  /** A copy of the house with `cmds` and the rules applied, as edit() would; null when it would be refused. */
  private tryOut(cmds: Draft): { doc: HouseDocument; house: House; bare?: boolean } | null {
    try {
      const doc = this.doc!.clone(), rules = constraintSnap(doc);
      if ('apply' in cmds) cmds.apply(doc);
      else if (cmds.length) applyCommands(doc, cmds);      // none: back where it was
      if (rules) { releaseGone(doc, rules); enforceConstraints(doc, rules); }
      this.states.guard(doc.raw());
      assertCertainty(this.raw, doc.raw(), takeGrantedUnlocks(doc));
      const house = doc.house({ dir: '.' });
      if (!('apply' in cmds)) return { doc, house };
      if (!cmds.hide) return { doc, house, bare: cmds.bare };
      const states = new ObjectStates();
      states.hide(doc.raw(), cmds.hide);
      return { doc, house: states.shown(house), bare: cmds.bare };
    } catch { return null; }
  }
  /** While true the selection's marks and measurements would name the wrong things: draw none. */
  get bare(): boolean { return !!this.trial?.bare; }
  /** What the plan draws: the house, or while something is dragged the trial, without the hidden objects. */
  get drawnHouse(): House | null { return this.looking ? plannedHouse(this.looking.house) : this.trial ? this.states.shown(this.trial.house) : this.shownHouse; }

  private async runBuild(): Promise<void> {
    if (!this.doc) return;
    if (this.building) { this.again = true; return; }
    this.building = true;
    const generation = this.generation, revision = this.revision;
    const early = this.early?.doc === this.doc && this.early.revision === revision ? this.early : null;
    // a trial may be shown a moment late, never in another house. Only a trial the model is to show is built (a drag
    // in 3D or beside the plan, an alternative): a build asked for by a change while something is dragged in the plan
    // is the document's, or its model would never come.
    const live = this.trial === this.early || (!this.liveModel && this.trial !== this.looking) ? null : this.trial;
    const look = live && live === this.looking ? this.looking : null;
    const obsolete = () => generation !== this.generation || (!live && revision !== this.revision);
    let unread = '';
    try {
      const tn = performance.now();
      const house = live?.house ?? early?.house ?? this.doc.house({ dir: '.' });
      note('read the house', performance.now() - tn);
      const own: ReadFile = this.source?.readFile ?? (async (p) => { throw new Error(`no file ${p}`); });
      // "library:<path>" is home-studio's model library, served next to the app
      const readFile: ReadFile = async (p) => {
        if (!p.startsWith('library:')) return own(p).catch((e) => { unread ||= p; throw e; });
        const r = await fetch(new URL('library/' + p.slice('library:'.length), location.href));
        if (!r.ok) throw new Error(`no library file ${p}`);
        return new Uint8Array(await r.arrayBuffer());
      };
      const t0 = performance.now();
      const shown = look ? plannedHouse(house) : this.states.shown(house);      // an alternative is shown whole: what is hidden here is hidden in the house
      mark('build asked for');
      const built = await this.builder.build(this.skipModels.size ? withoutModels(shown, this.skipModels) : shown, readFile);
      mark('built');
      note('build (waited)', performance.now() - t0);
      note('build (in the worker)', built.ms);
      tally('floors sent', built.roots.filter(changedRoot).length);
      tally('objects sent', built.roots.reduce((n, r) => n + (r.node ? (r.node.children?.length ?? 0) + 1 : r.patch ? r.patch.children.filter((c) => typeof c !== 'number').length : 0), 0));
      if (obsolete()) {
        // The worker now assumes what it sent was installed, but we skipped it: it sends those floors again.
        this.builder.reset(built.roots.filter(changedRoot).map((r) => r.key));
        return;
      }
      if (!live) {
        if (this.early && this.early.revision <= revision) {      // its model is here: the plan is drawn from `house` again
          if (this.trial === this.early) this.trial = this.looking;
          this.early = null;
        }
        this.house = house;
        this.reportBadMaterials();
      }
      if (look) {                        // the floor on show stays, wherever the alternative lists it
        const i = shown.floors.findIndex((f) => f.id === this.vp.floors[this.vp.floor]?.id);
        if (i >= 0) this.vp.floor = i;
      }
      this.vp.setFloors(shown.floors.map((f) => ({ id: f.id, name: f.name, z: f.z, cut: f.cut, height: f.height, building: f.building ?? null, ...(f.frame ? { frame: f.frame } : {}),
        siteLamps: new Set(f.lamps.filter(l => l.kind === 'bollard' || l.kind === 'lantern' || l.kind === 'spot').map(l => l.src)),
        walls: f.walls.map((w) => ({ rect: w.rect, horiz: w.horiz, outer: w.outer, out: w.outer ? outerSide(f, w) : w.out })),
      })), roofBuildings(shown));
      const t1 = performance.now();
      if (!stage('show the model', () => this.vp.applyRoots(built.roots))) {
        // the view lost track of what the builder sent: ask for every floor again
        this.builder.reset();
        this.again = true;
        return;
      }
      if (look && look === this.looking) {
        this.drawSelection();
        this.emit('model');               // its floors are the ones on show
        this.settleLook();
      }
      if (live) return this.drawSelection();
      const changed = built.roots.filter(changedRoot).length;
      this.engine = `build${built.engine === 'worker' ? '' : ' (page)'} · ${Math.round(built.ms)} ms · ${changed}/${built.roots.length} ${t('floors')} · ${Math.round(performance.now() - t1)} ms`;
      if (this.changedAt) { note('from the change to its model', performance.now() - this.changedAt); this.changedAt = 0; }
      this.lastBuild = { revision, generation, ms: built.ms, total: performance.now() - t0, show: performance.now() - t1, changed: built.roots.filter(changedRoot).map((r) => r.key), engine: built.engine };
      this.hovered = null;
      this.drawSelection();
      this.emit('model');
      this.emit('status');
      mark('model shown');
    } catch (e) {
      this.builder.reset();
      if (look && look === this.looking) {
        console.error('Build failed:', e);
        this.leaveAlternative();
        this.toast(t('Could not draw the alternative: {error}', { error: (e as Error).message }));
      }
      if (live || obsolete()) return;
      this.error = (e as Error).message || String(e);
      console.error('Build failed:', this.error);
      this.unread = unread;
      // a missing file has its own card with what to do (missing.ts, #305), which a dialog would cover
      if (!this.lastBuild && !unread) showHouseProblem(this.source?.label || this.source?.name || '', this.error);
      this.engine = this.lastBuild ? t('Outdated model · fix or undo') : t('Build failed · check file');
      this.emit('status');
    } finally {
      this.building = false;
      this.drawLate();
      if (this.again) { this.again = false; void this.runBuild(); }
      else this.nextTrial();
    }
  }

  // --- selection ---------------------------------------------------------------------------

  /** Select a thing, and with it the others of a multiple selection. */
  select(sel: Selection | null, others: Selection[] = []): void {
    if (sel && this.lookOnly()) sel = null;          // the things of the house are not the ones drawn
    this.selection = sel;
    this.hovered = null;
    const seen = new Set(sel ? [refOf(sel)] : []);
    this.extras = sel ? others.filter((s) => !seen.has(refOf(s)) && !!seen.add(refOf(s))) : [];
    this.anchors = new Map(this.doc ? this.selected.map((s) => [s, anchor(this.doc!, s)]) : []);
    this.drawSelection();
    this.emit('selection');
  }

  /** Everything selected, the leading one first. */
  get selected(): Selection[] { return this.selection ? [this.selection, ...this.extras] : []; }

  private validateSelection(): void {
    if (!this.selection || !this.doc) return;
    const kept = this.selected.filter((s) => { const a = this.anchors.get(s); return !!a && follow(this.doc!, s, a) && !this.states.out(s.uid ?? s.src); });
    this.select(kept[0] ?? null, kept.slice(1));
  }

  /** The house as it is drawn: without the hidden objects. */
  get shownHouse(): House | null { return this.house && this.states.shown(this.house); }
  /** The house in the state that is shown, today's or as planned (#935), with what is hidden in the view: for figures and measuring. */
  get stateHouse(): House | null { return this.house && this.states.state(this.house); }

  /** The house as something being dragged would leave it, else null. */
  get trialHouse(): House | null { return this.trial?.house ?? null; }

  /** What a pick in the viewport points at in the house file. */
  selectionFrom(extras: Record<string, any>, point?: [number, number, number]): Selection | null {
    if (!this.doc) return null;
    const planted = /^site\.plantings\[(\d+)\](#\d+)?$/.exec(String(extras.src ?? ''));     // a plant of a planting, or the planting
    if (planted) return this.plantingSel(Number(planted[1]));
    if (Array.isArray(extras.over) && point) {      // a kitchen run's worktop (#944): the cabinet under the place that was clicked
      const uid = unitUnder(this.doc.raw(), Number(this.doc.pathOf(String(extras.src))[1]), extras.over, point);
      if (uid) return this.selectionFrom({ uid });
    }
    if (extras.uid && extras.role !== 'electrical') {
      const uid = String(extras.uid);
      const hit = this.doc.findItem(uid) ?? (uid.includes('/') ? this.doc.findItem(uid.split('/')[0]) : null);
      if (hit) return { kind: 'item', path: hit.path, uid: this.doc.findItem(uid) ? uid : uid.split('/')[0], label: String(hit.item?.name ?? hit.item?.type ?? hit.item?.entity ?? t('Item')) };
    }
    if (extras.wallPart) return point ? this.wallSelAt(String(extras.floor), point) : null;
    if (!extras.src) return null;
    const src = String(extras.src);
    let path: Path;
    try { path = this.doc.pathOf(src); } catch { return null; }
    if (/\.walls\[\d+\]$/.test(src)) {
      const w = this.doc.get(path);
      if (point) {
        const line = extras.role === 'window' ? wallLine(w) : null;      // a blind or curtain, an object of its own on the wall
        const op = line ? coveringAt(w, project([point[0], point[1]], { from: line[0], to: line[1] }).t, undefined, (j) => this.states.out(`${src}.openings[${j}]`)) : this.openingAtPoint(src, w, point);
        if (op >= 0) return this.openingSel(src, op);
      }
      return { kind: 'wall', path, src, label: t('Wall {src}', { src }) };
    }
    if (/\.electrical\[\d+\]$/.test(src)) return { kind: 'entry', path, src, label: String((this.doc.get(path) as any)?.id ?? src) };
    if (/\.walls\[\d+\]\.openings\[\d+\]$/.test(src)) {
      const m = src.match(/^(.*\.walls\[\d+\])\.openings\[(\d+)\]$/)!;
      return this.openingSel(m[1], Number(m[2]));
    }
    if (/\.rooms\[\d+\]$/.test(src)) {
      const r = this.doc.get(path) as any;
      return { kind: 'room', path, src, label: t('Room {n}', { n: r?.name ?? r?.key ?? '' }) };
    }
    if (/\.stairs\[\d+\]$/.test(src)) return { kind: 'stair', path, src, label: t('Stairs') };
    if (/\.voids\[\d+\]$/.test(src)) return { kind: 'void', path, src, label: t('Floor opening') };
    if (roofIndexOfSrc(src) !== null) return { kind: 'roof', path, src, label: t('Roof') };
    if (isChimneySrc(src)) return { kind: 'entry', path, src, label: String((this.doc.get(path) as any)?.name ?? t('Chimney')) };
    if (/^site\.ramps\[\d+\]$/.test(src)) return { kind: 'entry', path, src, label: String((this.doc.get(path) as any)?.name ?? t('Ramp')) };
    return { kind: 'entry', path, src, label: src };
  }

  /** A planting (site.plantings[i]), selected as a whole. */
  plantingSel(i: number): Selection | null {
    const path = ['site', 'plantings', i], p = this.doc?.get(path) as { name?: string } | undefined;
    return p ? { kind: 'entry', path, src: `site.plantings[${i}]`, label: String(p.name ?? t('Planting')) } : null;
  }

  /** The wall (or its opening) of a floor at a point of the model: for the walls' shared objects,
   *  which hold every wall of a floor (house coordinates; the point is on or in the wall). */
  wallSelAt(floor: string, point: [number, number, number]): Selection | null {
    const hit = this.wallAtPoint(floor, point);
    if (!hit) return null;
    const src = hit.wall.src;
    const op = this.openingAtPoint(src, this.doc!.get(this.doc!.pathOf(src)), point);
    if (op >= 0) return this.openingSel(src, op);
    return { kind: 'wall', path: this.doc!.pathOf(src), src, label: t('Wall {src}', { src }) };
  }

  /** The wall of a floor (by id) nearest a point of the model, and how far along it the point is. */
  wallAtPoint(floor: string, point: [number, number, number]): { wall: WallLine; t: number } | null {
    const fi = (this.raw.floors ?? []).findIndex((f: any) => String(f?.id) === floor);
    if (fi < 0) return null;
    return wallUnder([point[0], point[1]], floorWalls(this.raw, fi).filter((w) => !this.states.out(w.src)));
  }

  openingSel(wallSrc: string, index: number): Selection {
    const path = [...this.doc!.pathOf(wallSrc), 'openings', index];
    const op = this.doc!.get(path) as any;
    const name = op?.door?.name ?? (op?.type === 'door' ? t('Door') : op?.type === 'open' ? t('Opening') : t('Window'));
    return { kind: 'opening', path, wall: wallSrc, index, label: `${name} in ${wallSrc}` };
  }

  /** The opening of a wall under a point of the model (house coordinates), or -1. */
  openingAtPoint(src: string, w: any, point: [number, number, number]): number {
    const line = wallLine(w);
    if (!line) return -1;
    const fi = this.floorOfSrc(src);
    const f = this.house?.floors[fi];
    const { t } = project([point[0], point[1]], { from: line[0], to: line[1] });
    const i = openingAt(w, t, undefined, (j) => this.states.out(`${src}.openings[${j}]`));
    if (i < 0) return -1;
    const op = (w as any).openings[i];
    const zl = point[2] - (f?.z ?? 0);
    const sill = op.type === 'window' || op.type === undefined ? (op.sill ?? f?.sill ?? 0.9) : 0;
    const head = op.head ?? (op.type === 'door' ? f?.door_height ?? 2.05 : f?.head ?? 2.1);
    return zl >= sill - 0.05 && zl <= head + 0.05 ? i : -1;
  }

  floorOfSrc(src: string): number {
    const id = src.split('.')[0];
    return Math.max(0, (this.raw.floors ?? []).findIndex((f: any) => String(f?.id) === id));
  }

  /** Outline the selection (and what the pointer is over). */
  drawSelection(): void {
    // a held draft was made while the plan was drawn flat: its 3D model is built when 3D is looked at (#419)
    if (this.held && this.trial && this.trial !== this.early && !this.liveModel && (!this.vp.drafting || this.modelShown())) { this.liveModel = true; void this.runBuild(); }
    this.asDrawn(() => showSelection(this, this.bare));
  }

  /** Run `draw` with the house as it is drawn now: while something is dragged, the trial. For marks only, never edits. */
  asDrawn(draw: () => void): void {
    const { doc, house, trial } = this;
    if (!trial) return draw();
    this.doc = trial.doc;
    this.house = trial.house;
    this.asTrial = true;
    try { draw(); } finally { this.doc = doc; this.house = house; this.asTrial = false; }
  }

  hover(sel: Selection | null): void {
    if (this.looking) sel = null;
    const ref = (s: Selection | null) => (s ? refOf(s) : '');
    if (this.selected.some((s) => ref(s) === ref(sel))) sel = null;
    if (ref(sel) === ref(this.hovered)) return;
    this.hovered = sel;
    this.drawSelection();
  }

  /** The plan shape under the pointer, from the plan geometry (screen tolerance, visible layers,
   *  the active layer first). Null outside the vector plan. */
  planPick(ev: { clientX: number; clientY: number }, opts: Partial<PlanPickOptions> = {}): (PlanHit & { p: [number, number] }) | null {
    if (!this.vp.drafting || !this.house || !this.doc || this.looking) return null;
    const p = this.vp.floorPoint(ev);
    if (!p) return null;
    if (this.vp.roof) {                  // the roof plan: only roofs and what is on them (plan-roof.ts)
      const src = roofPick(this.shownHouse!, [p[0], p[1]], this.vp.placedAs, (i) => this.vp.otherRoof(i));
      return src ? { layer: 'items', src, d: 0, p } : null;
    }
    // the Site level: the garden's features and things (site-pick.ts), as items
    if (this.vp.site) {
      // a terrain control first (#154): the site plan's drawn one (plan-terrain.ts), else its handles and lines
      const terrain = this.terrainPlanPick(ev, p);
      if (terrain) return { layer: 'items', src: terrain, d: 0, p };
      const planted = plantingAt(this.shownHouse!, [p[0], p[1]], 6 * this.vp.metresPerPixel());
      if (planted >= 0) return { layer: 'items', src: `site.plantings[${planted}]`, d: 0, p };
      const uid = sitePick(this.shownHouse!, p, 6 * this.vp.metresPerPixel());
      const ramp = uid ? this.shownHouse!.site.ramps?.find((r) => r.uid === uid) : undefined;     // a ramp has no item uid (#771)
      if (ramp) return { layer: 'items', src: ramp.src, d: 0, p };
      return uid ? { layer: 'items', uid, d: 0, p } : null;
    }
    // a finger or pen takes a symbol-only thing within 22 px of its middle: 44 px across
    const big = 'pointerType' in ev && ev.pointerType !== 'mouse';
    const hit = this.planPicksAt(p, big ? { reach: 22 * this.vp.metresPerPixel(), ...opts } : opts)[0];
    return hit ? { ...hit, p } : null;
  }

  /** Every plan shape at a floor point, best first (#209: overlapping objects), without the hidden ones. */
  planPicksAt(p: [number, number], opts: Partial<PlanPickOptions> = {}): PlanHit[] {
    if (this.vp.roof || this.looking) return [];
    const scene = planScene(this.raw, this.house?.floors[this.floorIndex] ?? null, this.floorIndex, (src) => this.states.out(src));
    const hidden = new Set([...this.vp.hiddenLayers, ...(opts.hidden ?? [])]);
    return planPicks(scene, p, { tol: 6 * this.vp.metresPerPixel(), active: this.vp.pickLayer, ...opts, hidden }).filter((h) => !this.states.hides(h.uid ?? h.src));
  }

  /** The terrain control (its src, site.terrain.points[i] or lines[i]) under the pointer in the site plan. */
  private terrainPlanPick(ev: { clientX: number; clientY: number }, p: [number, number]): string | null {
    const t = this.house?.site.terrain;
    if (typeof document !== 'undefined' && t) {
      const el = document.elementFromPoint?.(ev.clientX, ev.clientY)?.closest?.('[data-terrain-point], [data-terrain-line]') as HTMLElement | null | undefined;
      const uid = el?.dataset.terrainPoint ?? el?.dataset.terrainLine;
      const i = uid ? (el!.dataset.terrainPoint !== undefined ? t.points : t.lines).findIndex((c) => c.uid === uid) : -1;
      if (i >= 0) return `site.terrain.${el!.dataset.terrainPoint !== undefined ? 'points' : 'lines'}[${i}]`;
    }
    const hit = terrainPick(terrainShape(this.raw), p, 6 * this.vp.metresPerPixel());
    return hit ? hitSrc(hit) : null;
  }

  /** What a plan pick points at in the house file. */
  selectionFromPlan(h: PlanHit | null): Selection | null {
    if (!h || !this.doc) return null;
    if (h.layer === 'openings') return this.openingSel(h.wall!, h.index!);
    return this.selectionFrom(h.uid ? { uid: h.uid } : { src: h.src });
  }

  /** The selection from a pointer event over the viewport. */
  pickSelection(ev: { clientX: number; clientY: number }, opts: Partial<PlanPickOptions> = {}): Selection | null {
    if (!this.ready || this.looking) return null;
    if (this.vp.drafting) {
      const s = this.selectionFromPlan(this.planPick(ev, opts));
      return opts.only ? s : this.fitting(s);
    }
    let hit = this.vp.pick(ev);
    // the roof level, where a house opens (#744): the roofs, seen through the walls, and what stands in the garden (#847)
    if (this.vp.roof && hit && !isGarden(hit.extras)) hit = this.vp.pick(ev, (x) => roofIndexOfSrc(String(x.src ?? '')) !== null || isChimneySrc(x.src));
    const hole = this.holeUnder(ev, hit?.point);
    if (hole) return this.selectionFrom({ src: hole });
    if (!hit || this.onlyShown(hit.extras)) return null;
    return this.selectionFrom(hit.extras, hit.point);
  }
  /** The light in a lamp drawn as a model has no look of its own: a click on it takes the lamp (#493). */
  private fitting(s: Selection | null): Selection | null {
    if (!s?.uid || s.path[2] !== 'lamps' || (this.doc!.get(s.path) as any)?.mesh !== false) return s;
    const pair = lampPairs(this.raw).get(s.uid);
    return pair ? this.selectionFrom({ uid: pair.itemId }) ?? s : s;
  }
  /** Drawn by the trial under the pointer, not in the house: nothing to select (#495). */
  private onlyShown(x: Record<string, any>): boolean {
    if (!this.trial || !x.src) return false;
    try { const path = this.doc!.pathOf(String(x.src)); return this.doc!.get(path) === undefined && this.trial.doc.get(path) !== undefined; } catch { return false; }
  }

  /** The floor opening the pointer looks into in 3D (#494): where its ray crosses the viewed floor's level
   *  inside one, unless something of that floor is in front. A hole has no mesh, and none is added. */
  private holeUnder(ev: { clientX: number; clientY: number }, hit?: [number, number, number]): string | null {
    const f = this.vp.site || this.vp.roof ? null : this.shownHouse?.floors[this.floorIndex];
    if (!f?.voids?.length) return null;
    const p = this.vp.floorPoint(ev);
    if (!p || (hit && this.vp.eyeDistance(hit) < this.vp.eyeDistance([p[0], p[1], this.vp.floorZ()]) - 0.005)) return null;
    const v = f.voids.find((x) => !this.states.hides(x.src) && x.rects.some(([x0, y0, x1, y1]) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1));
    return v?.src ?? null;
  }


  // --- messages ------------------------------------------------------------------------------

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  toast(msg: string, ...actions: ({ label: string; run: () => void } | undefined)[]): void {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = plainRefusal(msg);
    for (const action of actions) if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action.label;
      button.onclick = () => { el.classList.add('hidden'); action.run(); };
      el.append(' ', button);
    }
    el.classList.remove('hidden');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.add('hidden'), actions.some(Boolean) ? 6000 : 3500);
  }
}
