// The drawing tools' own overlay: previews (lines, boxes, markers) in a THREE group of their own under
// the viewport's overlay, text tags in a label box of their own, and a note beside the pointer for
// command errors and hints. Separate from overlay.ts (the selection and the other tools use that).
import * as THREE from 'three';
import type { Viewport } from './viewport.ts';
import { toolNote, type ToolNoteKind } from './tool-ui.ts';

export const ERROR = '#c62828';
export const WARN = '#c77700';
export const OK = '#0b9b6a';

type P3 = [number, number, number];
export type TagKind = 'dim' | 'error' | 'warning' | 'ok' | 'plain';

const TAG_STYLE: Record<TagKind, string> = {
  plain: '',
  dim: 'background:#fffef9f2;color:#1d2f29;border:1px solid #c8d0cb;font-size:11px;padding:1px 4px',
  error: `background:${ERROR};color:#fff`,
  warning: `background:${WARN};color:#fff`,
  ok: `background:${OK};color:#fff`,
};

export class ToolOverlay {
  readonly group = new THREE.Group();
  private parts = new Map<string, THREE.Object3D>();
  private tags = new Map<string, { el: HTMLDivElement; at: P3; centred: boolean }>();
  private box: HTMLDivElement;
  private noteEl: HTMLDivElement;
  private pointer: { x: number; y: number } | null = null;
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  private sticky = false;
  tool = '';

  constructor(private vp: Viewport) {
    this.group.name = 'tool-overlay';
    vp.overlay.add(this.group);
    this.box = document.createElement('div');
    this.box.className = 'labels tool-labels';
    this.box.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:2;overflow:hidden';
    vp.el.appendChild(this.box);
    this.noteEl = document.createElement('div');
    this.noteEl.className = 'tool-note';
    this.noteEl.setAttribute('role', 'status');
    this.noteEl.style.cssText = 'position:absolute;left:0;top:0;max-width:340px;white-space:normal;font-size:12px;padding:3px 7px;border-radius:4px;display:none;color:#fff;box-shadow:0 1px 4px #0003';
    this.box.appendChild(this.noteEl);
    const prev = vp.onRender;
    vp.onRender = () => { prev?.(); this.place(); };
  }

  /** Replace a named preview (null removes it). */
  set(name: string, obj: THREE.Object3D | null): void {
    const old = this.parts.get(name);
    if (old) {
      this.group.remove(old);
      old.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat?.dispose();
      });
      this.parts.delete(name);
    }
    if (obj) {
      obj.traverse((o) => { o.renderOrder = 11; });
      this.group.add(obj);
      this.parts.set(name, obj);
    }
    this.vp.requestRender();
  }

  /** A text tag at a house point (null text removes it). */
  tag(name: string, text: string | null, at?: P3, kind: TagKind = 'plain'): void {
    let t = this.tags.get(name);
    if (!text || !at) {
      if (t) { t.el.remove(); this.tags.delete(name); }
      this.vp.requestRender();
      return;
    }
    if (!t) {
      const el = document.createElement('div');
      this.box.insertBefore(el, this.noteEl);
      t = { el, at, centred: false };
      this.tags.set(name, t);
    }
    t.el.className = 'label tool-tag' + (kind === 'dim' ? ' dim' : '');
    t.el.dataset.kind = kind;
    t.el.style.cssText = TAG_STYLE[kind];
    t.el.textContent = text;
    t.at = at;
    t.centred = kind === 'dim';
    this.vp.requestRender();
  }

  /** Remove the previews and tags whose names start with prefix. */
  clear(prefix = ''): void {
    for (const k of [...this.parts.keys()]) if (k.startsWith(prefix)) this.set(k, null);
    for (const k of [...this.tags.keys()]) if (k.startsWith(prefix)) this.tag(k, null);
  }

  /** Where the pointer is (client coordinates): the note follows it. */
  track(ev: { clientX: number; clientY: number }): void {
    this.pointer = { x: ev.clientX, y: ev.clientY };
    this.placeNote();
  }

  /** A note beside the pointer (and for main.ts through tool-ui's toolNote); null hides it. */
  note(text: string | null, kind: ToolNoteKind = 'error', ttl = 0): void {
    const el = this.noteEl;
    if (!text && this.noteSticky) return;     // a refused commit's message stays its time
    clearTimeout(this.noteTimer);
    this.sticky = !!text && ttl > 0;
    if (this.sticky) this.noteTimer = setTimeout(() => { if (el.textContent === text) this.note(null); }, ttl);
    if (!text) {
      el.style.display = 'none';
      el.textContent = '';
      toolNote(null);
      return;
    }
    el.textContent = text;
    el.dataset.kind = kind;
    el.style.display = 'block';
    el.style.background = kind === 'error' ? ERROR : kind === 'warning' ? WARN : 'rgba(29,35,41,.88)';
    this.placeNote();
    toolNote({ tool: this.tool, kind, text });
  }

  /** Hide the note, even a refused commit's. */
  clearNote(): void { this.sticky = false; this.note(null); }

  /** A note shown for a while after a refused commit (hover previews leave it alone). */
  get noteSticky(): boolean { return this.sticky && !!this.noteText; }
  get noteKind(): ToolNoteKind | null { return this.noteText ? (this.noteEl.dataset.kind as ToolNoteKind) : null; }
  get noteText(): string | null { return this.noteEl.style.display === 'none' ? null : this.noteEl.textContent; }

  /** For checks: the names of what is shown. */
  names(): string[] { return [...this.parts.keys(), ...this.tags.keys()]; }
  tagText(name: string): string | null { return this.tags.get(name)?.el.textContent ?? null; }

  private placeNote(): void {
    if (this.noteEl.style.display === 'none') return;
    const r = this.vp.el.getBoundingClientRect();
    const p = this.pointer ?? { x: r.left + 12, y: r.top + 12 };
    const x = Math.min(Math.max(0, p.x - r.left + 16), Math.max(0, r.width - this.noteEl.offsetWidth - 4));
    const y = Math.min(Math.max(0, p.y - r.top + 18), Math.max(0, r.height - this.noteEl.offsetHeight - 4));
    this.noteEl.style.transform = `translate(${x}px, ${y}px)`;
  }

  private place(): void {
    for (const { el, at, centred } of this.tags.values()) {
      const [x, y] = this.vp.toScreen(at);
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, ${centred ? '-50%' : '-130%'})`;
    }
    this.placeNote();
  }
}

const byViewport = new WeakMap<Viewport, ToolOverlay>();

/** The tools' overlay of this viewport (made on first use). */
export function toolOverlay(vp: Viewport): ToolOverlay {
  let o = byViewport.get(vp);
  if (!o) { o = new ToolOverlay(vp); byViewport.set(vp, o); }
  return o;
}
