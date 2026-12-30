// The entries of the canvas context menu (#332): which actions apply to what was clicked, in which group, and which
// a lock holds. Pure (no DOM): test/context-entries.test.ts. Their words and what they do are in context-menu.ts.

export interface MenuContext {
  /** what is acted on: the selection, or empty canvas */
  on: 'selection' | 'empty';
  /** the kinds of the selected things, the leading one first */
  kinds: string[];
  /** the type of a single selected opening */
  opening?: string;
  /** something selected can be copied; a single piece can be turned */
  duplicable: boolean;
  turnable: boolean;
  locked: 'none' | 'some' | 'all';
  /** the level viewed */
  level: 'floor' | 'site' | 'roof';
  /** how many objects are hidden */
  hidden: number;
  /** a room is isolated; `thisRoom`: it is the selected one */
  isolated: boolean;
  thisRoom?: boolean;
  canPaste: boolean;
  /** opened by the pointer, so "here" means something */
  atPoint: boolean;
  /** the selection can become a component (#549): all furniture and garden things, all lamps or all stairs */
  componentable?: boolean;
  /** furniture of one kind is selected: another piece can take its place (#724) */
  replaceable?: boolean;
  /** a single thing that can be opened in the piece editor, or says why not (#856) */
  piece?: boolean;
  /** furniture or a garden thing is selected that hangs in the air or has sunk in (#1001) */
  droppable?: boolean;
  /** one placed garden thing is selected that can be made a drawn area or line (#861) */
  drawable?: boolean;
  /** the selected thing can be part of an automation, or would if it were linked to Home Assistant (#286) */
  automatable?: boolean;
  /** one garden thing with points is selected (#848): the menu was opened on an edge of it, on a point, or one of its
   *  points is chosen; `fewest`: it has no point to spare */
  point?: 'edge' | 'point';
  fewest?: boolean;
}

export interface Entry {
  id: string;
  group: number;
  /** shown, but a lock holds it */
  held?: boolean;
}

export function menuEntries(c: MenuContext): Entry[] {
  const out: Entry[] = [];
  const add = (group: number, id: string, held = false) => out.push({ id, group, ...(held ? { held: true } : {}) });
  if (c.on === 'empty') {
    if (c.canPaste && c.level !== 'roof') add(0, 'paste');
    add(1, 'fit');
    if (c.hidden) add(1, 'show-all');
    if (c.isolated) add(1, 'whole-house');
    add(2, 'measure');
    return out;
  }
  const one = c.kinds.length === 1 ? c.kinds[0] : null, all = c.locked === 'all', any = c.locked !== 'none';
  if (one === 'room' && c.level === 'floor') {
    add(0, c.thisRoom ? 'whole-house' : 'isolate-room');
    add(0, 'rename', any);
    add(0, 'split-room', any);
    add(0, 'merge-room', any);
  }
  if (one === 'wall' && c.level === 'floor') {
    if (c.atPoint) { add(0, 'add-door', any); add(0, 'add-window', any); }
    add(0, 'offset', any);
    add(0, 'extend', any);
    add(0, 'trim', any);
    add(0, 'split-joints', any);
  }
  if (one === 'opening') {
    if (c.opening === 'door') { add(0, 'flip-hinge', any); add(0, 'flip-swing', any); }
    add(0, 'select-wall');
  }
  if (c.point === 'edge') add(0, 'add-point', any);
  if (c.point === 'point' && !c.fewest) add(0, 'remove-point', any);
  if (c.turnable) { add(1, 'turn', any); add(1, 'turn-back', any); }
  if (one === 'roof' && c.level !== 'roof') add(0, 'edit-roof');      // its handles are at the roof level (#872)
  if (c.piece) add(1, 'edit-piece', any);
  if (c.replaceable) add(1, 'replace', any);
  if (c.droppable) add(1, 'drop-down', any);
  if (c.drawable) add(1, 'make-drawn', any);
  if (c.duplicable) add(1, 'duplicate');
  if (c.componentable) add(1, 'make-component', any);
  if (c.automatable) add(1, 'automate');
  add(1, 'delete', all);
  // a door or window hides with its wall; a roof stays in sight
  if (c.level !== 'roof' && !c.kinds.every((k) => k === 'opening')) {
    add(2, 'hide');
    if (one !== 'room') add(2, 'isolate');
  }
  add(2, all ? 'unlock' : 'lock');
  add(3, 'frame');
  add(3, 'properties');
  if (c.canPaste && c.level !== 'roof' && one === 'room' && c.atPoint) add(3, 'paste');
  if (c.hidden) add(3, 'show-all');
  return out;
}

/** Where a menu of this size goes for a click at (x, y): below and to the right, to the other side where there is no
 *  room, and always inside the window. */
export function placeMenu(x: number, y: number, width: number, height: number, vw: number, vh: number, margin = 8): { left: number; top: number } {
  const side = (at: number, size: number, max: number) => {
    const to = at + size + margin > max ? at - size : at;
    return Math.max(margin, Math.min(to, max - size - margin));
  };
  return { left: side(x, width, vw), top: side(y, height, vh) };
}

/** The entry type-ahead goes to: the next after `from` whose label starts with what was typed. */
export function typeAhead(labels: string[], from: number, typed: string): number {
  const s = typed.toLocaleLowerCase();
  // one letter repeated steps through the entries starting with it
  const same = s.length > 1 && [...s].every((c) => c === s[0]), want = same ? s[0]! : s;
  for (let i = 0; i < labels.length; i++) {
    const at = (from + i + (want.length === 1 ? 1 : 0)) % labels.length;
    if (labels[at]!.toLocaleLowerCase().startsWith(want)) return at;
  }
  return -1;
}
