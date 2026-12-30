// The way in to Live (#985): Live itself (render-mode.ts and all it needs) is a file of its own, so that opening a house
// stays quick (docs/performance.md, Opening). It is fetched ahead once the house is on the screen, or when the pointer or
// the keyboard comes to its button; a press before it is here waits for it, says so, and can be taken back.
import type { WalkAt } from '../viewer/walk.ts';
import type { Editor } from './editor.ts';
import type { RenderHost, RenderMode } from './render-mode.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
// what the viewer changes in three.js's own shaders holds for the editor's 3D view too, and must be there before
// anything is drawn: not left to when Live is opened
import '../viewer/light-chunks.ts';

export type LiveMode = Pick<RenderMode, 'active' | 'walking' | 'enter' | 'leave' | 'walk' | 'automate' | 'automateFrom' | 'viewChanged' | 'edited' | 'key'>;
type What = Parameters<Parameters<Editor['on']>[0]>[0];

export interface RenderOpenDeps<M extends LiveMode = RenderMode> {
  ed: Pick<Editor, 'doc' | 'session' | 'selection' | 'ready' | 'on' | 'toast'>;
  load(): Promise<M>;
  /** Somebody waits for Live, or no longer does. */
  waiting(on: boolean): void;
}

/** After the house is shown, so that the fetch takes nothing from its opening. */
const AHEAD_MS = 1500;
const whenIdle = (f: () => void): void => { setTimeout(() => (globalThis.requestIdleCallback ?? setTimeout)(f), AHEAD_MS); };

export class RenderOpener<M extends LiveMode = RenderMode> {
  /** Live itself, when it is here. */
  mode: M | null = null;
  private asked: Promise<M> | null = null;
  private wish: ((m: M) => void) | null = null;
  private planned = false;

  constructor(private readonly deps: RenderOpenDeps<M>, idle = whenIdle) {
    // both are heard here from the start, in the place Live had among the listeners
    deps.ed.on((what: What) => {
      this.mode?.edited(what);
      if (!this.planned && deps.ed.ready) { this.planned = true; idle(() => this.ahead()); }
    });
  }

  get active(): boolean { return this.mode?.active ?? false; }
  get walking(): { readonly active: boolean } { return this.mode?.walking ?? { active: false }; }
  get waiting(): boolean { return !!this.wish; }

  /** Fetch it before it is asked for. A failure says nothing: the press tries again, and tells. */
  ahead(): void { if (!this.mode && globalThis.navigator?.onLine !== false) void this.fetch().catch(() => {}); }

  toggle(): void { if (this.active || this.wish) this.leave(); else this.enter(); }
  enter(): void { this.when((m) => m.enter()); }
  walk(at?: WalkAt): void {
    const { session } = this.deps.ed;
    this.when((m) => m.walk(this.deps.ed.session === session ? at : undefined));      // the place is of the house it was asked in
  }
  automate(): void { this.when((m) => m.automate()); }
  /** From what is selected at the press. */
  automateSelected(): void {
    const { session, selection } = this.deps.ed;
    this.when((m) => m.automateFrom(this.deps.ed.session === session ? selection : null));
  }
  leave(): void { this.want(null); this.mode?.leave(); }
  viewChanged(): void { this.mode?.viewChanged(); }

  key(e: KeyboardEvent): void {
    if (this.wish && e.key === 'Escape' && !document.querySelector('dialog[open]')) { e.preventDefault(); e.stopImmediatePropagation(); this.leave(); return; }
    this.mode?.key(e);
  }

  /** Do it now when Live is here, else as soon as it is; the last wish counts. */
  private when(go: (m: M) => void): void {
    if (this.mode) return go(this.mode);
    if (!this.deps.ed.doc) return;
    this.want(go);
    this.fetch().then((m) => { if (this.wish === go) { this.want(null); go(m); } }, () => {
      if (this.wish !== go) return;                       // taken back, or another press tells
      this.want(null);
      this.deps.ed.toast(t('Live could not be loaded. Check the connection and try again, or reload the page.'));
    });
  }
  private want(go: ((m: M) => void) | null): void {
    const was = !!this.wish;
    this.wish = go;
    if (was !== !!go) this.deps.waiting(!!go);
  }
  /** After a failure the next call tries again. */
  private fetch(): Promise<M> {
    return this.asked ??= this.deps.load().then((m) => (this.mode = m), (e) => { this.asked = null; throw e; });
  }
}

const SLOW_MS = 200;
/** Live's button and Walk's in the editor's page. `made`: Live is here. */
export function mountRender(host: RenderHost, o: { button: HTMLElement; walk: HTMLElement; made(m: RenderMode): void }): RenderOpener {
  const note = h('div', { class: 'render-msg', role: 'status' });
  let timer = 0;
  const opener: RenderOpener = new RenderOpener({ ed: host.ed,
    load: () => import('./render-mode.ts').then(({ RenderMode }) => { const m = new RenderMode(host); o.made(m); return m; }),
    waiting: (on) => {
      o.button.classList.toggle('on', on);
      o.button.setAttribute('aria-pressed', String(on));
      if (on) o.button.setAttribute('aria-busy', 'true'); else o.button.removeAttribute('aria-busy');
      clearTimeout(timer);
      note.remove();
      // words only for a wait that is felt: a quick one would flash them
      if (on) timer = window.setTimeout(() => { host.el.append(note); note.textContent = t('Opening…'); }, SLOW_MS);
    } });
  window.addEventListener('keydown', (e) => opener.key(e), true);
  for (const b of [o.button, o.walk]) for (const what of ['pointerenter', 'pointerdown', 'focus']) b.addEventListener(what, () => opener.ahead());
  return opener;
}
