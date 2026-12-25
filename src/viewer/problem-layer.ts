// Draws the problems layer (#395, problems.ts) in the viewer core: a mark of constant size at each device with a
// problem (shape and sign, not colour alone), a number shared by the marks of one incident, and a small box that
// says what each incident and the tapped device are. Everything it makes is gone when the layer is off or nothing is
// wrong. Names come from Home Assistant, so every text is escaped.

import * as THREE from 'three';
import { esc } from './html.ts';
import { locale, monthShort, t } from './i18n.ts';
import { causeText, clockText, findProblems, incidentText, problemLines, type DeviceProblem, type ProblemKind, type Problems } from './problems.ts';

const SHAPES: Record<ProblemKind, string> = {
  unavailable: '<path d="M16 3 31 29H1Z" fill="#c62828"/><text x="16" y="26">!</text>',
  stale: '<circle cx="16" cy="16" r="14" fill="#8d6708"/><text x="16" y="22">?</text>',
  // a battery
  battery: '<rect x="11" y="1" width="10" height="5" fill="#b4480a"/><rect x="6" y="5" width="20" height="26" rx="3" fill="#b4480a"/><text x="16" y="25">!</text>',
};
const WORD: Record<ProblemKind, string> = { unavailable: 'Unavailable', stale: 'No news from it', battery: 'Battery low' };

const CSS = `
.label.problem.hv-problem { padding: 0; width: 30px; height: 30px; background: none; backdrop-filter: none; border-radius: 6px; }
.hv-problem svg { display: block; width: 30px; height: 30px; overflow: visible; stroke: #fff; stroke-width: 2; }
.hv-problem text { fill: #fff; stroke: none; font: 800 17px sans-serif; text-anchor: middle; }
.hv-problem b { position: absolute; top: -7px; right: -10px; min-width: 17px; height: 17px; border-radius: 9px; background: #fff; color: #111;
  border: 2px solid #111; font: 800 11px/17px sans-serif; text-align: center; box-sizing: content-box; }
.label.problem.hv-problem.sel { box-shadow: 0 0 0 2px #fff, 0 0 0 4px #111; }
.label.problem.hv-problem.on { background: #ffe14d; box-shadow: 0 0 0 4px #ffe14d, 0 0 0 6px #111; }
.hv-problem:focus-visible { outline: 3px solid #4aa8ff; }
.hv-problems { position: absolute; left: 8px; bottom: 8px; z-index: 6; width: max-content; max-width: min(360px, calc(100% - 16px));
  max-height: 45%; overflow: auto; display: flex; flex-direction: column; gap: 4px; padding: 6px; border-radius: 10px;
  background: rgba(20,20,24,0.9); color: #fff; font: 13px/1.35 sans-serif; pointer-events: auto; text-align: left; }
.hv-problems button { font: inherit; color: inherit; background: none; border: 0; border-radius: 6px; padding: 4px 6px; text-align: left; cursor: pointer; }
.hv-problems button[aria-pressed=true] { background: rgba(255,255,255,0.18); }
.hv-problems .num { display: inline-block; min-width: 17px; margin-right: 6px; border-radius: 9px; background: #fff; color: #111; font-weight: 800; text-align: center; }
.hv-problems .detail { padding: 4px 6px; border-top: 1px solid rgba(255,255,255,0.25); position: relative; padding-right: 36px; }
.hv-problems .detail:first-child { border-top: 0; }
.hv-problems .close { position: absolute; right: 0; top: 0; min-width: 32px; min-height: 32px; text-align: center; font-size: 18px; }
.hv-problems.docked { position: static; width: auto; max-width: none; max-height: none; flex: none; margin: 8px 0 0; }
@media (pointer: coarse) { .hv-problems button { min-height: 44px; } .hv-problems .close { min-width: 44px; } .hv-problems .detail { padding-right: 48px; } }`;

export class ProblemLayer {
  private marks = new Map<string, any>();
  private box: HTMLElement | null = null;
  private style: HTMLStyleElement | null = null;
  private found: Problems = { devices: [], incidents: [] };
  private device: string | null = null;
  private incident: string | null = null;
  private drawn = '';

  constructor(private core: any) {}

  /** Look again and draw what changed. */
  apply(hass: any): void {
    const core = this.core;
    // (a replay or a simulated season shows another time than the other entities' states: nothing then)
    if (!core._showProblems || !core._where || core._seasonSim || (core._replay && core._replay.ready)) return this.clear();
    const lost = core._status === 'stale' || core._status === 'disconnected';
    // a lost connection's states only age: nothing is called silent from that
    const staleAfterMs = lost ? Infinity : core._freshOpts().staleAfterMs;
    this.found = findProblems(hass, { now: core._now().getTime(), staleAfterMs, placed: (e) => (core._where[e] ? 2 : core.placeOf(e)?.pos ? 1 : 0) });
    this.draw();
  }

  /** The entities with a mark now. */
  entities(): string[] { return [...this.marks.values()].map((tag) => tag.entity); }

  private time(ms: number): string { return clockText(ms, this.core._now().getTime(), monthShort); }

  private draw(): void {
    const { devices, incidents } = this.found, core = this.core;
    if (!devices.length) return this.clear();
    if (this.device && !devices.some((d) => d.key === this.device)) this.device = null;
    if (this.incident && !incidents.some((i) => i.id === this.incident)) this.incident = null;
    const time = (ms: number) => this.time(ms);
    const chosen = this.device ? devices.find((d) => d.key === this.device)! : null;
    const lit = this.incident ?? chosen?.incident ?? null;
    const texts = incidents.map((i) => incidentText(i, t, time));
    const state = JSON.stringify([devices, texts, this.device, this.incident, locale()]);
    if (state === this.drawn) return;
    this.drawn = state;

    if (!this.style) {
      this.style = document.createElement('style');
      this.style.textContent = CSS;
      core._wrap.appendChild(this.style);
    }
    const keep = new Set<string>();
    for (const d of devices) {
      const at = core.placeOf(d.entity);
      if (!at?.pos) continue;
      keep.add(d.key);
      let tag = this.marks.get(d.key);
      if (tag && (tag.floor !== at.floor || tag.entity !== d.entity)) { this.drop(tag); tag = null; }
      if (!tag) {
        tag = core._addTag('problem hv-problem', at.floor, at.pos.clone().add(new THREE.Vector3(0, 0.15, 0)));
        tag.view = true;                                  // shown with its floor, also in the whole-house view
        tag.entity = d.entity;
        tag.el.tabIndex = 0;
        tag.el.setAttribute('role', 'button');
        const key = d.key;
        tag.el.addEventListener('keydown', (ev: KeyboardEvent) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); this.select(key); } });
        this.marks.set(d.key, tag);
      }
      const inc = incidents.find((i) => i.id === d.incident);
      tag.el.dataset.entity = d.entity;
      tag.el.dataset.kind = d.kind;
      if (inc) tag.el.dataset.incident = String(inc.n); else delete tag.el.dataset.incident;
      tag.el.classList.toggle('sel', !!lit && d.incident === lit);   // the whole group
      tag.el.classList.toggle('on', d.key === this.device);             // the one asked about
      tag.el.setAttribute('aria-label', [d.name, t(WORD[d.kind]), inc ? incidentText(inc, t, time) : ''].filter(Boolean).join(', '));
      core._setTag(tag, `<svg viewBox="0 0 32 32" aria-hidden="true">${SHAPES[d.kind]}</svg>${inc ? `<b>${inc.n}</b>` : ''}`, true);
    }
    for (const [key, tag] of this.marks) if (!keep.has(key)) { this.drop(tag); this.marks.delete(key); }
    this.drawBox(incidents.map((i, n) => `<button type="button" data-incident="${i.n}" aria-pressed="${i.id === lit}"><span class="num">${i.n}</span>${esc(texts[n]!)}</button>`).join(''), chosen);
    core._invalidate();
  }

  private drawBox(list: string, d: DeviceProblem | null): void {
    let detail = '';
    if (d) {
      const lines = [...problemLines(d, t, (ms) => this.time(ms)), ...d.causes.map((c) => causeText(c, t))];
      detail = `<div class="detail" role="status"><b>${esc(d.name)}</b>${lines.map((l) => `<div>${esc(l)}</div>`).join('')}<button type="button" class="close" aria-label="${esc(t('Close'))}">×</button></div>`;
    }
    if (!list && !detail) { this.box?.remove(); this.box = null; return; }
    if (!this.box) {
      const box = (this.box = document.createElement('div'));
      const host = this.core._opts.problemsBox;
      box.className = host ? 'hv-problems docked' : 'hv-problems';
      for (const ev of ['pointerdown', 'pointerup', 'wheel', 'touchstart']) box.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
      box.addEventListener('click', (ev) => this.click(ev));
      (host ?? this.core._wrap).appendChild(box);
    }
    this.box.innerHTML = list + detail;
    // above the card's chips of who is home, which sit in the same corner
    const chips = this.core._opts.problemsBox ? null : this.core._people;
    this.box.style.bottom = chips?.offsetHeight ? `${this.core._wrap.clientHeight - chips.offsetTop + 8}px` : '';
  }

  private click(ev: Event): void {
    const b = (ev.target as Element).closest('button');
    if (!b) return;
    if (b.classList.contains('close')) { this.device = null; return this.draw(); }
    const inc = this.found.incidents.find((i) => String(i.n) === b.getAttribute('data-incident'));
    if (!inc) return;
    this.incident = this.incident === inc.id ? null : inc.id;
    this.device = null;
    // none of them on the floor looked at: go to the first
    const tags = inc.keys.map((k) => this.marks.get(k)).filter(Boolean);
    if (this.incident && tags.length && !tags.some((tg) => this.core._shows(tg.floor))) this.core._setFloor(tags[0].floor);
    this.draw();
  }

  /** The mark under the pointer (at least 44 px to hit). */
  pick(ev: { clientX: number; clientY: number }): { entity: string; problem: string } | null {
    let best: { entity: string; problem: string } | null = null, near = Infinity;
    for (const [key, tag] of this.marks) {
      if (!tag.show || tag.el.style.display === 'none') continue;
      const b = tag.el.getBoundingClientRect();
      const dx = Math.abs(ev.clientX - (b.left + b.width / 2)), dy = Math.abs(ev.clientY - (b.top + b.height / 2));
      if (dx <= Math.max(22, b.width / 2) && dy <= Math.max(22, b.height / 2) && dx + dy < near) { near = dx + dy; best = { entity: tag.entity, problem: key }; }
    }
    return best;
  }

  /** Say what is wrong with one device (a tap or Enter on its mark). */
  select(key: string): void {
    const tag = this.marks.get(key);
    if (!tag) return;
    this.device = key;
    this.incident = null;
    this.draw();
    this.box?.querySelector('.detail')?.scrollIntoView?.({ block: 'nearest' });   // a host's scrolled panel
    this.core._emit('select', { entityId: tag.entity, elementId: null, floor: this.core._floor || null, problem: true });
  }

  /** Something else was tapped: what was asked about closes. */
  deselect(): void {
    if (!this.device && !this.incident) return;
    this.device = this.incident = null;
    this.draw();
  }

  private drop(tag: any): void {
    tag.el.remove();
    const i = this.core._tags.indexOf(tag);
    if (i >= 0) this.core._tags.splice(i, 1);
  }

  /** Remove everything the layer made. */
  clear(): void {
    if (!this.marks.size && !this.box && !this.style) return;
    for (const tag of this.marks.values()) this.drop(tag);
    this.marks.clear();
    this.box?.remove();
    this.style?.remove();
    this.box = this.style = null;
    this.device = this.incident = null;
    this.drawn = '';
    this.core._invalidate();
  }
}
