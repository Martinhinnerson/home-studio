// "Side by side" (#220): the plan in one pane, 3D in another; one house, one selection, one undo history.
// The plan pane is the editor's own viewport with every tool; the 3D pane (split-companion.ts) has a camera of its
// own and only looks and selects; its walls are whole unless cut was asked for (#780). Not offered on a phone: a window that narrows collapses to the plan until it
// widens again. The camera keys move the pane used last (#851), which has a thin line round it. Closed, it holds nothing and changes nothing.

import { dragEscape } from './drag-escape.ts';
import * as THREE from 'three';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { icon } from './icons.ts';
import { inBrackets } from './shortcuts.ts';
import { Companion } from './split-companion.ts';
import { clampShare, DEFAULT_SHARE, keyShare, MAX_SHARE, MIN_SHARE, paneUsed, pointerShare, WIDE, type Pane } from './split-logic.ts';

export interface SplitHost {
  ed: Editor;
  /** #work: the editor's viewport and, open, the divider and the 3D pane. */
  work: HTMLElement;
  /** The view switcher (#views): "Side by side" is added after its Plan button. */
  views: HTMLElement;
  tool: () => string;
  /** Show the plan (the split is the plan beside 3D). */
  showPlan: () => void;
  /** Fit the plan pane (the Fit button's framing). */
  fit: () => void;
  /** The 3D pane is about to open: whole walls, unless half walls were asked for. */
  opening: () => void;
  /** The pane opened or closed: what the Show list says of its rows follows. */
  changed: () => void;
  /** As H and the Show list's "Whole walls". */
  toggleWalls: () => void;
}

const KEY = 'home-studio:split-share';
const SVG = 'http://www.w3.org/2000/svg';

/** Side by side is on screen (the Show list's wall rows then act on its 3D pane). */
export const splitOpen = (): boolean => !!document.querySelector('#work.split');

export class SplitView {
  /** The 3D pane while it is on screen. */
  view: Companion | null = null;
  /** The person's choice; a narrow window or Render may hold it back for a while. */
  wanted = false;
  private readonly blocked = new Set<string>();
  private readonly wide = matchMedia(WIDE);
  private readonly button: HTMLButtonElement;
  private divider: HTMLElement | null = null;
  private pane: HTMLElement | null = null;
  private wallsButton: HTMLButtonElement | null = null;
  private share = DEFAULT_SHARE;
  private used: Pane = 'plan';

  constructor(private host: SplitHost) {
    try { this.share = clampShare(localStorage.getItem(KEY)); } catch { /* storage unavailable */ }
    this.button = this.makeButton();
    const { ed } = host, vp = ed.vp;
    ed.modelShown = () => !!this.view;
    const after = vp.onRender;
    vp.onRender = () => { after?.(); this.changed(); };
    ed.on(() => this.changed());
    this.wide.addEventListener('change', () => this.apply());
    for (const type of ['pointerdown', 'wheel', 'focusin'] as const) host.work.addEventListener(type, (e) => {
      if (this.view) this.use(paneUsed(e.target instanceof Element ? e.target : null, this.used));
    }, { capture: true, passive: true });
    this.sync();
  }

  get active(): boolean { return !!this.view; }

  /** The 3D pane while the camera keys are its; null: they are the editor's own view's. */
  get keyed(): Companion | null { return this.used === '3d' ? this.view : null; }

  private use(pane: Pane): void {
    this.used = pane;
    this.host.work.dataset.keys = pane;
  }

  toggle(): void {
    if (this.wanted) return this.close();
    if (!this.wide.matches) return;
    this.wanted = true;
    this.host.showPlan();
    this.apply();
  }

  close(): void {
    this.wanted = false;
    this.apply();
  }

  /** Something else covers the panes (Render) or stops doing so. */
  block(why: string, on: boolean): void {
    if (on) this.blocked.add(why); else this.blocked.delete(why);
    this.apply();
  }

  private changed(): void {
    this.view?.changed();
    this.walls();
  }

  /** The pane's "Whole walls" button: at the whole plot and the roof the walls are always whole. */
  private walls(): void {
    const b = this.wallsButton, vp = this.host.ed.vp;
    if (!b) return;
    const always = vp.site || vp.roof, on = always || vp.wholeWalls;
    if (b.disabled === always && b.getAttribute('aria-pressed') === String(on)) return;
    b.disabled = always;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }

  private makeButton(): HTMLButtonElement {
    const b = document.createElement('button');
    b.id = 'split-view';
    b.type = 'button';
    b.title = t('Side by side: the plan and 3D next to each other, one selection and one undo');
    const svg = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path');
    svg.setAttribute('class', 'i');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', 'M3 5h18v14H3zM12 5v14');
    svg.append(path);
    const label = document.createElement('span');
    label.className = 'txt';
    label.textContent = t('Side by side');
    b.append(svg, label);
    b.setAttribute('aria-label', t('Side by side'));
    this.host.views.insertBefore(b, this.host.views.querySelector('.views-rule'));
    return b;
  }

  /** The lit view button: "Side by side" while split, else the editor's view. */
  sync(): void {
    this.button.hidden = !this.wide.matches;
    this.button.classList.toggle('on', this.active);
    this.button.setAttribute('aria-pressed', String(this.active));
    if (document.body.classList.contains('rendering')) return;
    for (const b of this.host.views.querySelectorAll<HTMLElement>('[data-view]')) b.classList.toggle('on', !this.active && b.dataset.view === this.host.ed.vp.mode);
  }

  private apply(): void {
    const show = this.wanted && this.wide.matches && !this.blocked.size;
    if (show === !!this.view) return this.sync();
    const vp = this.host.ed.vp, fitted = this.wholeHouseShown();
    if (show) { this.host.opening(); this.open(); } else this.shut();
    vp.resize();
    // a plan that showed the whole house still does in its new width; one zoomed in stays where it was
    if (fitted) this.host.fit();
    if (show) this.host.ed.drawSelection();             // a draft under review is built for the 3D pane too (#419)
    this.sync();
    this.host.changed();
  }

  private wholeHouseShown(): boolean {
    const vp = this.host.ed.vp;
    if (vp.mode !== 'plan' || !vp.model.children.length) return false;
    const box: THREE.Box3 = vp.modelBox(!vp.site), w = vp.el.clientWidth, h = vp.el.clientHeight;
    return [box.min, box.max].every((p) => {
      const [x, y] = vp.toScreen([p.x, p.y, vp.floorZ()]);
      return x >= -1 && x <= w + 1 && y >= -1 && y <= h + 1;
    });
  }

  private open(): void {
    const { work, ed } = this.host;
    const divider = document.createElement('div');
    divider.id = 'split-divider';
    divider.tabIndex = 0;
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-orientation', 'vertical');
    divider.setAttribute('aria-label', t('Width of the plan and 3D panes'));
    divider.title = t('Drag or use the arrow keys to resize; double-click resets');
    const pane = document.createElement('section');
    pane.id = 'split-3d';
    pane.setAttribute('aria-label', t('3D view'));
    const nav = document.createElement('div');
    nav.className = 'float pill split-nav';
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', t('3D view camera'));
    const act = (id: string, glyph: string, label: string, run: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.id = id;
      b.title = label;
      b.setAttribute('aria-label', label);
      b.append(icon(glyph));
      b.onclick = run;
      nav.append(b);
      return b;
    };
    this.wallsButton = act('split-whole', 'walls-whole', t('Whole walls'), this.host.toggleWalls);
    this.wallsButton.title += inBrackets('whole');
    act('split-zoom-out', 'minus', t('Zoom out in 3D'), () => this.view?.zoomBy(1 / 1.25));
    act('split-zoom-in', 'plus', t('Zoom in in 3D'), () => this.view?.zoomBy(1.25));
    act('split-fit', 'fit', t('Fit in 3D'), () => this.view?.fit());
    const name = document.createElement('span');
    name.className = 'split-name';
    name.textContent = '3D';
    pane.append(name, nav);
    work.append(divider, pane);
    work.classList.add('split');
    this.divider = divider;
    this.pane = pane;
    this.place(this.share);

    let dragging = false;
    divider.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      dragging = true;
      divider.setPointerCapture(e.pointerId);
      divider.classList.add('dragging');
      divider.focus({ preventScroll: true });
      const before = this.share, off = dragEscape(() => {
        off();
        if (!dragging) return false;
        dragging = false;
        divider.classList.remove('dragging');
        this.place(before);
        return true;
      });
      divider.addEventListener('lostpointercapture', off, { once: true });
    });
    divider.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const r = work.getBoundingClientRect();
      this.place(pointerShare(e.clientX, r.left, r.width));
    });
    const release = () => {
      if (!dragging) return;
      dragging = false;
      divider.classList.remove('dragging');
      this.keep();
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) divider.addEventListener(type, release);
    divider.addEventListener('dblclick', () => { this.place(DEFAULT_SHARE); this.keep(); });
    divider.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const to = keyShare(e.key, e.shiftKey, this.share);
      if (to === null) return;
      e.preventDefault();
      e.stopPropagation();              // the arrows move the divider, not the plan's camera
      this.place(to);
      this.keep();
    });

    this.view = new Companion(ed, pane, this.host.tool, () => ed.toast(t('Choose the Select tool to pick things in the 3D view.')));
    this.walls();
    // reached with Tab like the plan; the ring is for the keyboard, as there (canvas-keys.ts)
    const canvas = this.view.renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', t('3D view. The camera keys move it.'));
    canvas.addEventListener('pointerdown', () => { canvas.dataset.pointer = ''; });
    canvas.addEventListener('blur', () => { delete canvas.dataset.pointer; });
    this.use('plan');
  }

  private shut(): void {
    this.view?.dispose();
    this.view = null;
    this.divider?.remove();
    this.pane?.remove();
    this.divider = this.pane = this.wallsButton = null;
    this.host.work.classList.remove('split');
    this.used = 'plan';
    delete this.host.work.dataset.keys;
    this.host.work.style.gridTemplateColumns = '';
  }

  private place(share: number): void {
    this.share = share;
    this.host.work.style.gridTemplateColumns = `minmax(min(260px, 45%), ${share}fr) 7px minmax(min(220px, 45%), ${1 - share}fr)`;
    const percent = (n: number) => String(Math.round(n * 100));
    this.divider?.setAttribute('aria-valuemin', percent(MIN_SHARE));
    this.divider?.setAttribute('aria-valuemax', percent(MAX_SHARE));
    this.divider?.setAttribute('aria-valuenow', percent(share));
  }

  private keep(): void {
    try { localStorage.setItem(KEY, String(this.share)); } catch { /* storage unavailable */ }
  }
}
