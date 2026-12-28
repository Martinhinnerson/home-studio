// Whether the editor says so while one works when a drag puts furniture into a wall (#361) or a replaced piece does not
// fit (#724). Off unless chosen (#827): the design rules are checked when asked. Kept per browser.
const KEY = 'home-studio:work-hints';
let on: boolean | null = null;

export function hintsWhileWorking(): boolean {
  if (on === null) { try { on = localStorage.getItem(KEY) === '1'; } catch { on = false; } }
  return on;
}
export function setHintsWhileWorking(v: boolean): void {
  on = v;
  try { if (v) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* for this page only */ }
}
