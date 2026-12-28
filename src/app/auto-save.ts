// "Save automatically" (#806, docs/saving-and-sync.md): a choice of this browser, off at first. A few seconds after the
// last edit the house is saved to its home by the editor's own Save (main.ts), so its check against the file, its locks
// and History are the same. AutoSave decides when; mountAutoSave connects it to the editor. It never asks anything: where
// Save would, it waits for the person's own Save and says so beside the house's name.
import type { Editor } from './editor.ts';
import { DiskConflict, homeAt, outsideText, type HomeAt, type Lost } from './files.ts';
import { allowed } from './home-find.ts';
import { homeState } from './home-words.ts';
import { hostPublishes, inHomeAssistant } from './hosted.ts';
import { t } from './i18n.ts';
import { KeptConflict, type KeptHouse } from './kept-db.ts';
import { serverHandle } from './server-house.ts';
import { inFolder } from './versions-store.ts';

/** After the last edit; and between looks while something is under way. */
export const QUIET_MS = 3000, AGAIN_MS = 1000;

/** Why the last edits are not saved: the words beside the house's name, and what more there is to say. `card`: a card
 *  asks what to do. */
export interface Stopped { line: string; more: string; card?: boolean }

export interface AutoHost {
  /** The open house: which one (Editor.session) and its text. */
  house(): { session: number; text: string } | null;
  dirty(): boolean;
  /** It has a home that Save writes to without asking where. */
  connected(): boolean;
  /** Something is under way that a save must wait for. */
  busy(): boolean;
  /** It would open again. */
  reads(): boolean;
  /** Why only the person's own Save may write there now, or null; looks only, never asks. */
  hindrance(): Promise<Stopped | null>;
  /** The editor's own save. Rejects when nothing was saved. */
  save(): Promise<void>;
  /** What a failed save means; null when the editor says it in another way. */
  trouble(e: unknown): Stopped | null;
  /** `stopped` is another one now. */
  told(stopped: Stopped | null): void;
}
export interface Clock { set(run: () => void, ms: number): unknown; clear(id: any): void }

const needsOk = (): Stopped => ({ line: t('Press Save once, then it saves by itself'), more: t('The browser lets Home Studio write to the file only after you press Save and allow it.') });
const replaces = (): Stopped => ({ line: t('Press Save to replace the saved house'), more: t('It may hold changes made outside this editor that are not in the open house, and there is no History here to keep them in.') });
const mistake = (): Stopped => ({ line: t('Not saved: the house has a mistake in it'), more: t('Undo the last change, or correct it. It is saved after that.') });

export class AutoSave {
  /** The save under way, for the person's own Save to wait for. Never rejects. */
  running: Promise<void> | null = null;
  stopped: Stopped | null = null;
  private on = false;
  private session: number | null = null;
  private text = '';
  /** There are edits of this session that no save has tried to write yet. One that failed waits for the next edit. */
  private pending = false;
  private timer: unknown = null;

  constructor(private readonly h: AutoHost, private readonly clock: Clock = { set: (run, ms) => setTimeout(run, ms), clear: (id) => clearTimeout(id) }) {}

  /** Switched on by the person, what is not saved yet is saved too; when the page starts (`edited` false) an edit is awaited. */
  turn(on: boolean, edited = true): void {
    this.on = on;
    this.session = null;
    this.rest();
    this.look();
    if (on && edited && this.h.dirty()) { this.pending = true; this.arm(QUIET_MS); }
  }

  /** Called with every change of the editor. A house just opened, also a draft that was brought back, waits for an edit. */
  look(): void {
    if (!this.on) return;
    const now = this.h.house();
    if (now?.session !== this.session || !now) {
      this.rest();
      this.session = now?.session ?? null;
      this.text = now?.text ?? '';
      return;
    }
    if (now.text !== this.text) {
      this.text = now.text;
      this.pending = true;
      this.arm(QUIET_MS);
    } else if (this.pending && this.timer === null && !this.running && this.h.connected()) this.arm(QUIET_MS);      // it has a home now
    if (this.stopped && !this.h.dirty()) this.say(null);
  }

  private rest(): void {
    this.pending = false;
    this.disarm();
    this.say(null);
  }
  private disarm(): void { if (this.timer !== null) this.clock.clear(this.timer); this.timer = null; }
  private arm(ms: number): void {
    this.disarm();
    this.timer = this.clock.set(() => { this.timer = null; this.due(); }, ms);
  }
  private say(stopped: Stopped | null): void {
    if (stopped?.line === this.stopped?.line && stopped?.more === this.stopped?.more) return;
    this.stopped = stopped;
    this.h.told(stopped);
  }

  private due(): void {
    if (!this.on || !this.pending) return;
    if (!this.h.dirty()) { this.pending = false; return this.say(null); }
    if (!this.h.connected()) return;                       // look() goes on when it is
    if (this.running || this.h.busy()) return this.arm(AGAIN_MS);
    this.running = this.write().finally(() => { this.running = null; });
  }

  private async write(): Promise<void> {
    const { session } = this, { h } = this;
    const same = () => this.on && this.session === session && h.house()?.session === session;
    try {
      const hindrance = await h.hindrance();
      if (!same()) return;
      if (h.busy() || !h.connected()) return this.arm(AGAIN_MS);       // begun meanwhile
      this.pending = false;
      this.disarm();
      if (hindrance) return this.say(hindrance);
      if (!h.reads()) return this.say(mistake());
      await h.save();
      if (!same()) return;
      this.say(null);
      if (h.dirty() && !this.pending) { this.pending = true; this.arm(QUIET_MS); }      // it was moved to another home meanwhile
    } catch (e) {
      if (same()) this.say(h.trouble(e));
    }
  }
}

const KEY = 'home-studio:save-automatically';
const chosen = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

export function mountAutoSave(ed: Editor, box: HTMLInputElement, o: {
  busy(): boolean;
  save(): Promise<void>;
  /** The house's file is gone: said by the card for a house that has lost its home. */
  lose(why: Lost['why'], at: HomeAt | undefined): boolean;
  /** The file was changed by something else: the card asks (disk-watch.ts). */
  changed(): void;
  otherTab(other: KeptHouse): void;
  /** Draw the words beside the name. */
  told(): void;
}): AutoSave {
  const ha = inHomeAssistant();
  let asked = '';
  const waiting = () => t('Nothing is saved by itself until you have chosen what to keep. Press Save to choose.');
  const auto = new AutoSave({
    house: () => (ed.doc ? { session: ed.session, text: ed.fileDoc!.toString() } : null),
    dirty: () => ed.dirty,
    connected: () => {
      const { source } = ed;
      return !!source && !!(source.handle || source.kept) && ['changed', 'saved', 'browser'].includes(homeState({ source, dirty: ed.dirty, ha }));
    },
    busy: () => o.busy() || ed.saving || !!ed.alternative || !!ed.editing || hostPublishes(),
    reads: () => { try { ed.fileDoc!.house({ dir: '.' }); return true; } catch { return false; } },
    hindrance: async () => {
      const source = ed.source!, at = homeAt(source), history = !!serverHandle(source) || await inFolder(source);
      if (at && !await allowed(at, false)) return needsOk();
      // a change from outside that was taken in and undone would be gone; Home Assistant's draft is never taken in here
      const theirs = history || ha ? undefined : outsideText(source);
      return theirs === undefined || ed.history.changes.some((c) => c?.disk === theirs) ? null : replaces();
    },
    save: o.save,
    trouble: (e) => {
      const { name, message, code } = e as Error & { code?: string };
      if (e instanceof KeptConflict) {
        if (!ed.designs && asked !== e.other.text) { asked = e.other.text; o.otherTab(e.other); }
        return { line: t('Not saved: this house was saved in another tab'), more: waiting(), card: true };
      }
      if (e instanceof DiskConflict || code === 'stale') {
        if (ha) return { line: t('Not saved: the draft was changed somewhere else'), more: waiting() };
        o.changed();
        return { line: t('Not saved: the file was changed by something else'), more: waiting(), card: true };
      }
      if (name === 'NotFoundError' && o.lose('gone', homeAt(ed.source!))) return null;
      return { line: t('Could not save automatically'), more: name === 'QuotaExceededError' ? t('This browser’s storage is full.') : message };
    },
    told: (stopped) => {
      o.told();
      if (stopped && !stopped.card) ed.toast(`${stopped.line}. ${stopped.more}`);
    },
  });
  box.checked = chosen();
  auto.turn(box.checked, false);
  box.onchange = () => {
    try { localStorage.setItem(KEY, box.checked ? '1' : '0'); } catch { /* for this page only */ }
    auto.turn(box.checked);
  };
  // the choice is the browser's: other tabs follow
  window.addEventListener('storage', (e) => { if (e.key === KEY && box.checked !== chosen()) { box.checked = chosen(); auto.turn(box.checked, false); } });
  ed.on((what) => { if (what === 'doc' || what === 'status') auto.look(); });
  return auto;
}
