// How X-ray (#337, xray.ts) is held: the key (shortcuts.ts, `xray`), or the button by the view controls.
// A finger or the mouse holds the button; Enter on it, a screen reader or the command box toggles it.
// Everything lets go on key or pointer release, lost focus, a cancelled pointer and Escape; the viewport
// lets go itself when the view or floor changes.

import { tip } from './shortcuts.ts';
import type { Viewport } from './viewport.ts';
import { isXrayKey, Sources, XRAY_CODES } from './xray.ts';

export interface XRayHost {
  vp: Viewport;
  button: HTMLButtonElement;
  /** A house is open and the 3D view is the editor's (no Render, no film). */
  usable: () => boolean;
  /** A drag or a half-drawn thing that Escape cancels too. */
  busy: () => boolean;
}

/** Returns `release`, for what takes the view over (Render). */
export function mountXray({ vp, button, usable, busy }: XRayHost): () => void {
  const held = new Sources();
  const sync = () => {
    vp.xray.set(held.on && usable() && !vp.filming);
    if (!vp.xray.on) held.clear();
  };
  const release = () => { if (held.on || vp.xray.on) { held.clear(); sync(); } };
  vp.xray.onChange = () => {
    if (!vp.xray.on) held.clear();
    button.hidden = vp.mode === 'plan';
    button.classList.toggle('on', vp.xray.on);
    button.setAttribute('aria-pressed', String(vp.xray.on));
  };
  button.title = tip(button.title, 'xray');

  const typing = (target: EventTarget | null) => !!(target as HTMLElement | null)?.closest?.('input, select, textarea, [contenteditable=""], [contenteditable=true]');
  const modal = () => [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].some((d) => d.getClientRects().length > 0);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Meta' || e.key === 'Control' || e.key === 'Alt') {       // a system shortcut may swallow the key's release
      if (held.key !== null) { held.key = null; sync(); }
      return;
    }
    if (e.key === 'Escape' && vp.xray.on) {
      release();
      if (!busy()) { e.preventDefault(); e.stopImmediatePropagation(); }     // the selection stays
      return;
    }
    if (!isXrayKey(e) || typing(e.target) || modal() || !usable() || vp.mode === 'plan') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    held.key = e.code;
    sync();
  }, true);
  window.addEventListener('keyup', (e) => {
    if (!XRAY_CODES.has(e.code) || e.code !== held.key) return;
    held.key = null;
    sync();
  }, true);
  window.addEventListener('blur', release);
  window.addEventListener('pointercancel', release, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });

  let pressed = false;                        // a click that follows a press is that press, not a toggle
  button.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    pressed = true;
    try { button.setPointerCapture(e.pointerId); } catch { /* the pointer is gone */ }
    held.pointer = e.pointerId;
    sync();
  });
  const up = (e: PointerEvent) => {
    if (e.pointerId !== held.pointer) return;
    held.pointer = null;
    sync();
  };
  button.addEventListener('pointerup', up);
  button.addEventListener('lostpointercapture', up);
  button.addEventListener('contextmenu', (e) => e.preventDefault());         // a long press
  button.addEventListener('click', (e) => {
    const press = pressed && e.detail !== 0;
    pressed = false;
    if (press) return;
    held.latched = !held.latched && !vp.xray.on;
    if (!held.latched) held.clear();
    sync();
  });
  vp.xray.onChange();
  return release;
}
