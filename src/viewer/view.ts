// @ts-nocheck — ported verbatim from ha-home-studio's home-studio-view.js (95213fb) for the viewer (#78). `card` is the viewer core.
// Where the card opens, and the way back there.
//
// - Start view per device type: the `start` option ({phone: ground, tablet: outdoor, desktop: all}) picks
//   the floor a phone, a tablet or a desktop opens on (a floor key, outdoor, all or saved); `floor` stays the
//   default for any type not named.
// - A saved view: ⚙ → "Save this view" keeps the floor and the camera (target, distance, angles) in this
//   browser, per card (its model) and device type; the card then opens there. "Forget saved view" drops it.
// - Home: a small ⌂ button (and a double tap on empty sky or ground) glides back to the saved or start view.
import { t as tr } from './i18n.ts';
import { readStored, removeStored } from './stored.ts';

const KEY = 'home-studio-view:';
const HOME = 'M12 5.69L17 10.19V18H15V12H9V18H7V10.19L12 5.69M12 3L2 12H5V20H11V14H13V20H19V12H22L12 3Z';
const SAVE = 'M17 3H5C3.89 3 3 3.9 3 5V19C3 20.1 3.89 21 5 21H19C20.1 21 21 20.1 21 19V7L17 3M19 19H5V5H16.17L19 7.83V19M12 12C10.34 12 9 13.34 9 15S10.34 18 12 18 15 16.66 15 15 13.66 12 12 12M6 6H15V10H6V6Z';
const FORGET = 'M19,4H15.5L14.5,3H9.5L8.5,4H5V6H19M6,19A2,2 0 0,0 8,21H16A2,2 0 0,0 18,19V7H6V19Z';
const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

// phone: a narrow card on a touch screen; tablet: any other touch screen; desktop: a mouse or trackpad.
// window.HOME_STUDIO_DEVICE ('phone', 'tablet', 'desktop') overrides it (tests, the preview).
// HOUSE3D_DEVICE is its old name, kept for older installations.
export function deviceType(width) {
  const forced = typeof window !== 'undefined' && (window.HOME_STUDIO_DEVICE || window.HOUSE3D_DEVICE);
  if (['phone', 'tablet', 'desktop'].includes(forced)) return forced;
  let coarse = false;
  try { coarse = matchMedia('(pointer: coarse)').matches; } catch (e) { /* old browser */ }
  if (!coarse) return 'desktop';
  return width < 600 ? 'phone' : 'tablet';
}

export class View {
  constructor(card) {
    this.c = card;
    this.device = deviceType(card._wrap ? card._wrap.clientWidth : window.innerWidth);
    this.key = KEY + location.pathname + '|' + (card._config.model || '') + '|' + this.device;
    this.saved = this.read();
    this.lastTap = null;
  }

  read() {
    try {
      const v = JSON.parse(readStored(this.key) || 'null');
      return v && typeof v.floor === 'string' && ['x', 'y', 'z', 'dist', 'az', 'pol'].every((k) => Number.isFinite(v[k])) ? v : null;
    } catch (e) { return null; }
  }

  valid(k) { const c = this.c; return k === 'outdoor' || k === 'all' || !!(c._floors && c._floors[k]); }

  // the floor this device opens on (before any saved camera)
  startFloor() {
    const c = this.c, s = c._config.start;
    if (this.saved && this.valid(this.saved.floor)) return this.saved.floor;
    const want = s && typeof s === 'object' ? s[this.device] : null;
    if (want && want !== 'saved' && this.valid(want)) return want;
    const f = c._config.floor;
    return f && this.valid(f) ? f : c._base;
  }

  // after the card has set its start floor: put the camera where it was saved
  applySaved() {
    if (!this.saved || this.saved.floor !== this.c._floor) return;
    this.place(this.saved, true);
  }

  // the camera at a view's target, distance and angles; glides there unless instant
  place(v, instant) {
    const c = this.c;
    c._focusTo = { x: v.x, y: v.y, z: v.z, dist: v.dist };
    if (instant) {
      c._focus = { ...c._focusTo };
      this.aim(v.az, v.pol);
      c._placeCamera();
      return c._invalidate();
    }
    // turn to its angles while the frame loop eases the target and distance
    const cam = c._camera, t = c._controls.target, d = cam.position.clone().sub(t);
    const az0 = Math.atan2(d.x, d.z), pol0 = Math.acos(Math.min(1, Math.max(-1, d.y / (d.length() || 1))));
    const turn = Math.atan2(Math.sin(v.az - az0), Math.cos(v.az - az0)), t0 = performance.now(), dur = 600;
    const step = (now) => {
      if (c._game) return;
      const k = Math.min(1, (now - t0) / dur), e = k * k * (3 - 2 * k);
      this.aim(az0 + turn * e, pol0 + (v.pol - pol0) * e);
      c._invalidate();
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  aim(az, pol) {
    const c = this.c, cam = c._camera, t = c._controls.target, r = cam.position.distanceTo(t) || c._focus.dist;
    cam.position.set(t.x + r * Math.sin(pol) * Math.sin(az), t.y + r * Math.cos(pol), t.z + r * Math.sin(pol) * Math.cos(az));
    cam.lookAt(t);
    c._controls.update();
  }

  save() {
    const c = this.c, t = c._controls.target, d = c._camera.position.clone().sub(t), r = d.length() || 1;
    const v = { floor: c._floor, x: t.x, y: t.y, z: t.z, dist: r, az: Math.atan2(d.x, d.z), pol: Math.acos(Math.min(1, Math.max(-1, d.y / r))) };
    for (const k of ['x', 'y', 'z', 'dist', 'az', 'pol']) v[k] = Math.round(v[k] * 1000) / 1000;
    try { localStorage.setItem(this.key, JSON.stringify(v)); } catch (e) { return; }   // private mode: nothing to keep
    this.saved = v;
    c._focusTo = { x: t.x, y: t.y, z: t.z, dist: r };      // where it is now is where it stays
    c._focus = { ...c._focusTo };
    this.menu();
  }

  forget() {
    try { removeStored(this.key); } catch (e) { /* private mode */ }
    this.saved = null;
    this.menu();
  }

  // back to the saved view, or to this device's start view from the usual direction
  home() {
    const c = this.c;
    if (c._game) return;
    if (c._buzz) c._buzz();
    const s = this.saved && this.valid(this.saved.floor) ? this.saved : null;
    const floor = s ? s.floor : this.startFloor();
    c._setFloor(floor);
    if (s) return this.place(s);
    const VD = c._viewDir();                            // the card's usual direction to look from (view_from)
    this.place({ ...c._focusTo, az: Math.atan2(VD.x, VD.z), pol: Math.acos(VD.y) });
  }

  // a tap on nothing (sky, ground): two within a moment go home
  emptyTap(ev) {
    const now = performance.now(), l = this.lastTap;
    if (l && now - l.t < 350 && Math.hypot(ev.clientX - l.x, ev.clientY - l.y) < 40) { this.lastTap = null; return this.home(); }
    this.lastTap = { t: now, x: ev.clientX, y: ev.clientY };
  }

  // the ⚙ menu's two items and the home button
  build(cfg, tools, close) {
    const item = (d, text) => {
      const b = document.createElement('button');
      b.innerHTML = `<span class="ic">${svg(d)}</span>${text}`;
      cfg.appendChild(b);
      return b;
    };
    this.saveBtn = item(SAVE, tr('Save this view'));
    this.saveBtn.addEventListener('click', () => { this.save(); close(); });
    this.forgetBtn = item(FORGET, tr('Forget saved view'));
    this.forgetBtn.addEventListener('click', () => { this.forget(); close(); });
    if (tools) {
      const h = this.homeBtn = document.createElement('button');
      h.innerHTML = svg(HOME);
      h.title = tr('Back to the start view');
      h.setAttribute('aria-label', h.title);
      h.addEventListener('click', () => this.home());
      tools.appendChild(h);
    }
    this.menu();
  }

  menu() {
    if (this.forgetBtn) this.forgetBtn.style.display = this.saved ? '' : 'none';
    if (this.homeBtn) this.homeBtn.title = tr(this.saved ? 'Back to the saved view' : 'Back to the start view');
  }
}
