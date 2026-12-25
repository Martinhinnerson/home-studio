// The field on the plan where a clicked length is typed again (#453): which end stays (a pin), what follows
// (highlighted, from a trial on a copy), Enter applies as one undo step, Escape or a click elsewhere cancels.
import { wallShape } from './snap.ts';
import { plainRefusal as plainWords } from './refusals.ts';
import * as THREE from 'three';
import type { Editor } from './editor.ts';
import { applyCommands } from './commands.ts';
import { floorWalls } from './edits.ts';
import { t } from './i18n.ts';
import { ACCENT, DRAW, polyline, prismEdges } from './overlay.ts';
import { lengthLabel } from './plan-dims.ts';
import { roomShape, shapeRings } from './tool-logic.ts';
import { errorPlace, followLine, plainRefusal, trialLength, typedLength, type LengthChoice, type LengthSpan, type Trial } from './type-length-logic.ts';

const instances = new WeakMap<Editor, TypeLength>();
export const typeLength = (ed: Editor): TypeLength => instances.get(ed) ?? new TypeLength(ed);

/** Narrower than this the field is docked at the top, clear of the on-screen keyboard. */
const NARROW = 600;
const ROOMS = '#1a7f4b';
const PIN = '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M12 23 9 13a7 7 0 1 1 6 0z" fill="#c2560a" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="7.5" r="2.4" fill="#fff"/></svg>';

interface Open {
  span: LengthSpan;
  choice: LengthChoice;
  initial: string;
  doc: string;
  floor: number;
  selection: string;
  cancelled?: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

export class TypeLength {
  private box = document.createElement('div');
  private pin = document.createElement('div');
  private title!: HTMLElement;
  private input!: HTMLInputElement;
  private echo!: HTMLElement;
  private message!: HTMLElement;
  private keeps!: HTMLElement;
  private now: Open | null = null;

  constructor(private ed: Editor) {
    instances.set(ed, this);
    const vp = ed.vp, el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string) => Object.assign(document.createElement(tag), { className: cls });
    this.box.id = 'type-length';
    this.box.setAttribute('role', 'dialog');
    this.box.hidden = true;
    this.title = el('label', 'tl-title');
    this.title.setAttribute('for', 'type-length-value');
    this.input = el('input', 'tl-value');
    Object.assign(this.input, { id: 'type-length-value', type: 'text', autocomplete: 'off', spellcheck: false, enterKeyHint: 'done' });
    this.input.setAttribute('autocapitalize', 'none');
    const button = (act: string, text: string, label: string, run: () => void) => {
      const b = el('button', 'tl-' + act);
      b.type = 'button';
      b.textContent = text;
      b.title = label;
      b.setAttribute('aria-label', label);
      b.dataset.act = act;
      b.onclick = run;
      return b;
    };
    const row = el('div', 'tl-row');
    row.append(this.input, button('apply', '✓', t('Apply'), () => this.apply()), button('cancel', '×', t('Cancel'), () => this.cancel()));
    this.echo = el('div', 'tl-echo');
    this.message = el('div', 'tl-msg');
    this.message.id = 'type-length-message';
    this.message.setAttribute('role', 'status');
    this.input.setAttribute('aria-describedby', this.message.id);
    this.keeps = el('div', 'tl-keeps');
    this.keeps.setAttribute('role', 'group');
    this.keeps.setAttribute('aria-label', t('What stays in place'));
    this.box.append(this.title, row, this.echo, this.message, this.keeps);
    this.pin.className = 'tl-pin';
    this.pin.hidden = true;
    this.pin.innerHTML = PIN;
    vp.el.append(this.pin, this.box);
    // the buttons must not take the focus: a phone would drop its keyboard
    this.box.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (e.target !== this.input) e.preventDefault(); });
    for (const type of ['pointerup', 'pointermove', 'click', 'dblclick', 'wheel'] as const) this.box.addEventListener(type, (e) => e.stopPropagation());
    this.input.addEventListener('input', () => this.typed());
    this.box.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); this.cancel(); }
      else if (e.key === 'Enter' && e.target === this.input) { e.preventDefault(); this.apply(); }
    });
    document.addEventListener('pointerdown', (e) => {
      if (this.now && !(e.target as Element).closest?.('#type-length, #autodim-bar')) this.close();
    }, true);
    ed.on(() => this.check());
    const before = vp.onRender;
    vp.onRender = () => { before?.(); this.check(); this.place(); };
  }

  get isOpen(): boolean { return !!this.now; }
  /** The field's place in the viewport, for what must keep clear of it. */
  get rect(): { top: number; bottom: number; left: number; right: number } | null {
    const b = this.box;
    return this.now ? { top: b.offsetTop, bottom: b.offsetTop + b.offsetHeight, left: b.offsetLeft, right: b.offsetLeft + b.offsetWidth } : null;
  }

  private selectionKey(): string { return this.ed.selected.map((s) => s.src).join('|'); }

  /** `cancelled`: Escape or × (not a click elsewhere). */
  open(span: LengthSpan, cancelled?: () => void): void {
    this.close();
    const vp = this.ed.vp;
    // screen order: left to right, or top to bottom
    const screen = (p: [number, number]) => vp.toScreen([p[0], p[1], vp.floorZ()]);
    const [ax, ay] = screen(span.a), [bx, by] = screen(span.b);
    const flat = Math.abs(bx - ax) >= Math.abs(by - ay);
    const order = (c: LengthChoice) => { const [x, y] = screen(c.at); return flat ? x : y; };
    const choices = [...span.choices].sort((p, q) => order(p) - order(q));
    const choice = choices.find((c) => c.id === span.prefer) ?? choices[0]!;
    const initial = lengthLabel(span.shown);
    this.now = { span, choice, initial, doc: this.ed.doc!.toString(), floor: vp.floor, selection: this.selectionKey(), ...(cancelled ? { cancelled } : {}) };
    this.title.textContent = t('{what}, now {length}', { what: span.title, length: initial });
    this.box.setAttribute('aria-label', span.title);
    this.keeps.replaceChildren(...(choices.length < 2 ? [] : choices.map((c, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.keep = c.id;
      b.textContent = c.id === 'centre' ? t('Keep middle') : i === 0 ? (flat ? t('Keep left') : t('Keep top')) : (flat ? t('Keep right') : t('Keep bottom'));
      b.onclick = () => { this.now!.choice = c; this.pressed(); this.typed(); };
      return b;
    })));
    if (choices.length < 2) this.keeps.textContent = t('The pin marks what stays.');
    this.pressed();
    this.show('', false);
    this.box.hidden = false;
    this.input.value = initial;
    this.typed();
    this.place();
    this.input.focus({ preventScroll: true });
    this.input.select();
    // a tap sends a mouse press after it, on the plan: that must not take the focus (and the keyboard) away
    const hold = (e: Event) => { if (!this.box.contains(e.target as Node)) e.preventDefault(); };
    document.addEventListener('mousedown', hold, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('mousedown', hold, true), 400);
    vp.requestRender();
  }

  private pressed(): void {
    for (const b of this.keeps.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.keep === this.now!.choice.id));
    this.place();
  }

  private show(message: string, error: boolean, at?: number): void {
    this.message.textContent = error ? plainWords(message) : message;
    this.message.classList.toggle('error', error);
    this.input.setAttribute('aria-invalid', String(error));
    this.echo.replaceChildren();
    if (at !== undefined) {
      const [before, bad, after] = errorPlace(this.input.value, at);
      this.echo.append(before, Object.assign(document.createElement('mark'), { textContent: bad || '\u00a0\u00a0' }), after);
    }
  }

  /** The trial for what is in the field, or null (the reason shown). */
  private trial(): Trial | null {
    const o = this.now!;
    const text = this.input.value.trim();
    if (text === o.initial) { this.show('', false); this.highlight(null); return null; }
    const typed = typedLength(this.input.value, o.span.shown);
    if (!typed.ok) { this.show(typed.message, true, typed.at); this.highlight(null); return null; }
    const trial = trialLength(this.ed.doc!, o.span, o.choice, typed.metres);
    if (!trial.ok) { this.show(trial.message, true); this.highlight(null); return null; }
    try { this.ed.states.guard(trial.raw); }
    catch (e) { this.show((e as Error).message, true); this.highlight(null); return null; }
    const rooms: any[] = this.ed.raw.floors[o.floor].rooms ?? [];
    const name = (key: string) => String(rooms.find((r) => String(r?.key) === key)?.name ?? key);
    const follows = followLine(trial.preview, name);
    this.show([t('New length {length}', { length: lengthLabel(typed.metres) }), follows].filter(Boolean).join(' · '), false);
    this.highlight(trial);
    return trial;
  }

  private typed(): void {
    const o = this.now;
    if (!o) return;
    clearTimeout(o.timer);
    this.echo.replaceChildren();
    o.timer = setTimeout(() => { if (this.now === o) { this.trial(); this.place(); this.ed.vp.requestRender(); } }, 90);
  }

  private apply(): void {
    const o = this.now;
    if (!o) return;
    clearTimeout(o.timer);
    if (this.input.value.trim() === o.initial) return this.close();
    const trial = this.trial();
    if (!trial) return this.place();
    if (trial.unchanged) return this.close();
    this.close();
    if (!this.ed.edit((d) => { applyCommands(d, [trial.cmd]); })) this.ed.toast(plainRefusal(this.ed.refusal));
    this.ed.vp.requestRender();
  }

  cancel(): void {
    const done = this.now?.cancelled;
    this.close();
    done?.();
  }

  close(): void {
    const o = this.now;
    if (!o) return;
    this.now = null;
    clearTimeout(o.timer);
    this.input.blur();
    this.box.hidden = this.pin.hidden = true;
    this.highlight(null);
    this.ed.vp.requestRender();
  }

  /** Gone when what it was opened on is: another floor, view, selection or a changed house. */
  private check(): void {
    const o = this.now, vp = this.ed.vp;
    if (o && (vp.floor !== o.floor || !vp.drafting || vp.site || vp.roof || this.selectionKey() !== o.selection || this.ed.doc?.toString() !== o.doc)) this.close();
  }

  private highlight(trial: Trial | null): void {
    for (const g of document.querySelectorAll('#plan-autodims .would-change')) g.classList.remove('would-change');
    const o = this.now, vp = this.ed.vp;
    if (!o) return this.ed.overlay.set('type-length', null);
    const z = vp.floorZ(), group = new THREE.Group();
    group.add(polyline([[o.span.a[0], o.span.a[1], z + 0.12], [o.span.b[0], o.span.b[1], z + 0.12]], DRAW));
    if (trial) {
      const fi = o.floor, was = new Map(floorWalls(this.ed.raw, fi).map((w) => [w.index, w]));
      for (const w of floorWalls(trial.raw, fi)) {
        const old = was.get(w.index);
        const moved = !old || String([old.from, old.to]) !== String([w.from, w.to]);
        if (moved) group.add(prismEdges(wallShape(w, w.thickness + 0.02), z, z + 0.1, ACCENT));
        const before = this.ed.raw.floors[fi].walls[w.index]?.openings ?? [];
        (trial.raw.floors[fi].walls[w.index]?.openings ?? []).forEach((p: any, j: number) => {
          if (!moved && JSON.stringify(p) === JSON.stringify(before[j])) return;
          const width = +(p.width ?? (p.type === 'door' ? 0.9 : 1.2)), off = +(p.offset ?? 0);
          group.add(prismEdges(wallShape(w, w.thickness + 0.08, off, off + width), z, z + 0.2, ACCENT));
        });
      }
      const rooms = new Map((this.ed.raw.floors[fi].rooms ?? []).map((r: any) => [String(r?.key), JSON.stringify([r?.rects, r?.points])]));
      for (const r of trial.raw.floors[fi].rooms ?? []) {
        if (rooms.get(String(r?.key)) === JSON.stringify([r?.rects, r?.points])) continue;
        const shape = roomShape(r);
        for (const ring of shape ? shapeRings(shape) : []) group.add(polyline(ring.map((p) => [p[0], p[1], z + 0.11]), ROOMS, true));
      }
      for (const d of trial.preview.dimensions ?? []) document.querySelector(`#plan-autodims g[data-key="${CSS.escape(d.id)}"]`)?.classList.add('would-change');
    }
    this.ed.overlay.set('type-length', group);
  }

  private place(): void {
    const o = this.now, vp = this.ed.vp;
    if (!o) return;
    const screen = (p: [number, number]) => vp.toScreen([p[0], p[1], vp.floorZ()]);
    const [px, py] = screen(o.choice.at);
    this.pin.hidden = false;
    this.pin.style.transform = `translate(${px}px, ${py}px)`;
    const W = vp.el.clientWidth, H = vp.el.clientHeight;
    const narrow = W < NARROW;
    this.box.classList.toggle('docked', narrow);
    if (narrow) {
      this.box.style.left = this.box.style.top = '';
      // at the top, unless it would hide the measured line there and fits under it, above the keyboard
      const ys = [screen(o.span.a)[1], screen(o.span.b)[1], py], h = this.box.offsetHeight;
      const under = Math.max(...ys) + 20, room = Math.min(H, window.innerHeight * 0.55 - vp.el.getBoundingClientRect().top);
      if (Math.min(...ys) - 26 < h + 8 && under + h <= room) this.box.style.top = under + 'px';
      return;
    }
    // beside the measured line, so that line and pin stay in sight
    const [ax, ay] = screen(o.span.a), [bx, by] = screen(o.span.b);
    const cx = (ax + bx) / 2, cy = (ay + by) / 2, w = this.box.offsetWidth, h = this.box.offsetHeight;
    const flat = Math.abs(bx - ax) >= Math.abs(by - ay), gap = 26;
    let x = flat ? cx - w / 2 : cx + gap, y = flat ? cy + gap : cy - h / 2;
    if (flat && y + h > H - 8) y = cy - gap - h;
    if (!flat && x + w > W - 8) x = cx - gap - w;
    this.box.style.left = Math.max(8, Math.min(x, W - w - 8)) + 'px';
    this.box.style.top = Math.max(8, Math.min(y, H - h - 8)) + 'px';
  }
}
