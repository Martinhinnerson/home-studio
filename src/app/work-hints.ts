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

// Whether an edit that breaks a design rule is refused straight away (#914): a door or window pushed off its wall or into
// another, a wall moved past the end of a neighbour, a rule that holds something in place and no longer can. Off: the
// edit is made, a short note says what it broke, and Check the house lists it. Kept per browser.
const REFUSE = 'home-studio:refuse-breaks';
let refuse: boolean | null = null;

export function refuseBreaks(): boolean {
  if (refuse === null) { try { refuse = localStorage.getItem(REFUSE) === '1'; } catch { refuse = false; } }
  return refuse;
}
export function setRefuseBreaks(v: boolean): void {
  refuse = v;
  try { if (v) localStorage.setItem(REFUSE, '1'); else localStorage.removeItem(REFUSE); } catch { /* for this page only */ }
}
/** Asks for Check the house to be run and shown (house-check.ts): what the note of an edit that broke a rule offers. */
export const CHECK_EVENT = 'home-studio:check-house';
