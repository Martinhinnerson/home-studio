// The part of the window clear of a phone's notch and home indicator (#991): what is left inside the body's
// padding (safe-area.css). The whole window everywhere else. For what is placed by script over the whole window.
import { placeMenu } from './context-entries.ts';

export function safeBox(): { left: number; top: number; right: number; bottom: number } {
  const s = getComputedStyle(document.body), px = (v: string) => parseFloat(v) || 0;
  return { left: px(s.paddingLeft), top: px(s.paddingTop), right: document.documentElement.clientWidth - px(s.paddingRight), bottom: window.innerHeight - px(s.paddingBottom) };
}

/** placeMenu, inside it. */
export function placeSafeMenu(x: number, y: number, width: number, height: number): { left: number; top: number } {
  const b = safeBox(), p = placeMenu(x - b.left, y - b.top, width, height, b.right - b.left, b.bottom - b.top);
  return { left: p.left + b.left, top: p.top + b.top };
}
