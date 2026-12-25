// Notes and wishes people leave in the viewer for whoever works on the model (#396, legacy `notes`, inventory rows 13-14).
// Two places hold them: the house register (register.json, `items.<element id>.requests[]`, used without Home
// Assistant) and a Home Assistant to-do list whose items carry a machine line as the first line of their description
// ("el=<element id> obj=<object> src=… floor=… room=… at=x,y,z view=… cam=…"); further lines are replies.
// Pure: no files, no network. The register keeps every field it does not know about.

export interface Wish {
  n: string;                 // r1, r2 … in the order list shows them (element id, then the order within the element)
  el: string;
  index: number;             // position in items[el].requests
  text: string;
  at: number[] | null;
  created: string | null;
  replies: string[];
  by?: string;               // who, when the file says
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : null);

/** The open wishes of a register (status other than done), numbered r1, r2 … . */
export function openWishes(register: unknown): Wish[] {
  const items = obj(obj(register)?.items) ?? {};
  const out: Wish[] = [];
  for (const el of Object.keys(items).sort()) {
    const reqs = obj(items[el])?.requests;
    if (!Array.isArray(reqs)) continue;
    reqs.forEach((q, index) => {
      const r = obj(q);
      if (!r || r.status === 'done') return;
      out.push({ n: `r${out.length + 1}`, el, index, text: String(r.text ?? ''),
        at: Array.isArray(r.at) ? r.at.map(Number) : null, created: typeof r.created === 'string' ? r.created : null,
        replies: Array.isArray(r.replies) ? r.replies.map(String) : [], ...(typeof r.by === 'string' ? { by: r.by } : {}) });
    });
  }
  return out;
}

export class NotesError extends Error {
  constructor(readonly code: 'not-found' | 'invalid' | 'changed', message: string) { super(message); }
}

/** A copy of the register with the reply "Agent: <text>" added to wish `n` and, when `done`, its status set to done. */
export function answerWish(register: unknown, n: string, text: string, done: boolean): { register: Json; wish: Wish } {
  if (!text.trim()) throw new NotesError('invalid', 'say what was changed or asked');
  const wishes = openWishes(register);
  const wish = wishes.find(w => w.n === n);
  if (!wish) throw new NotesError('not-found', `no open wish ${n} (there ${wishes.length === 1 ? 'is 1' : `are ${wishes.length}`})`);
  const copy = structuredClone(register) as Json;
  const q = ((copy.items as Json)[wish.el] as Json).requests as Json[];
  const r = q[wish.index];
  r.replies = [...(Array.isArray(r.replies) ? r.replies : []), `Agent: ${text.trim()}`];
  if (done) r.status = 'done';
  return { register: copy, wish };
}

// ---- One wish at a time (the editor's Wishes list). A wish is found by what it holds, not by its number, which moves
// when another one is added or closed: a change is refused when the wish is no longer as the person saw it.

export type RawWish = Record<string, unknown>;
const stable = (v: unknown): string => Array.isArray(v) ? `[${v.map(stable).join(',')}]`
  : obj(v) ? `{${Object.keys(v as Json).sort().map(k => `${JSON.stringify(k)}:${stable((v as Json)[k])}`).join(',')}}` : JSON.stringify(v) ?? 'null';
const reserved = new Set(['__proto__', 'constructor', 'prototype']);

/** A copy of the register with the wish `expect` of element `el` replaced by `next`. expect null: `next` is added at
 *  the end. next null: `expect` is removed (and the element's entry, when nothing else is in it). Undo is the swap back. */
export function swapWish(register: unknown, el: string, expect: RawWish | null, next: RawWish | null): Json {
  if (!el || el.length > 300 || reserved.has(el)) throw new NotesError('invalid', 'no such element id');
  if (register !== undefined && register !== null && !obj(register)) throw new NotesError('invalid', 'the register is not an object');
  const copy = structuredClone(obj(register) ?? { version: 1 }) as Json;
  if (copy.items !== undefined && !obj(copy.items)) throw new NotesError('invalid', 'the register\'s items are not an object');
  const items = (copy.items ??= {}) as Json;
  const had = Object.hasOwn(items, el);
  if (had && !obj(items[el])) throw new NotesError('invalid', `the register's entry for ${el} is not an object`);
  const item = had ? items[el] as Json : {};
  if (item.requests !== undefined && !Array.isArray(item.requests)) throw new NotesError('invalid', `the wishes of ${el} are not a list`);
  const list = [...(item.requests as unknown[] ?? [])];
  if (expect) {
    const want = stable(expect), i = list.findIndex(q => stable(q) === want);
    if (i < 0) throw new NotesError('changed', 'the wish was changed somewhere else');
    if (next) list[i] = next; else list.splice(i, 1);
  } else if (next) list.push(next);
  item.requests = list;
  if (!list.length && Object.keys(item).length === 1) delete items[el]; else items[el] = item;
  return copy;
}

/** A new open wish, as the card writes one without Home Assistant. */
export function newWish(text: string, at: number[] | null, created: string): RawWish {
  if (!text.trim()) throw new NotesError('invalid', 'write the wish first');
  return { text: text.trim(), ...(at ? { at } : {}), created, status: 'open' };
}

/** `wish` with a line of reply added (the person's own, so without the "Agent: " the command line puts first) and,
 *  when `done`, ticked off. */
export function editedWish(wish: RawWish, change: { reply?: string; done?: boolean }): RawWish {
  const reply = change.reply?.trim();
  if (!reply && !change.done) throw new NotesError('invalid', 'write the reply first');
  return { ...wish, ...(reply ? { replies: [...(Array.isArray(wish.replies) ? wish.replies : []), reply] } : {}), ...(change.done ? { status: 'done' } : {}) };
}

// ---- What the editor asks for, the same whether the server writes the file or the browser does (an opened folder)

export type ListedWish = Wish & { wish: RawWish };                     // `wish`: as the file has it, sent back to change it
export const listedWishes = (register: unknown): ListedWish[] =>
  openWishes(register).map((w) => ({ ...w, wish: ((register as { items: Json }).items[w.el] as { requests: RawWish[] }).requests[w.index]! }));

export interface WishSwap { el: string; before: RawWish | null; after: RawWish | null }
export const MAX_WISH = 4000;
const isWish = (v: unknown): v is RawWish => !!obj(v) && typeof (v as RawWish).text === 'string';

/** Now, to the minute, in this computer's time, as the card writes it. */
export const wishStamp = (d = new Date()): string => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/** One change asked for, `{op:'add', el, text, at?} | {op:'reply'|'done', el, wish, text?} | {op:'undo', el, before,
 *  after}`, as the swap to make with swapWish. */
export function wishChange(body: unknown, created = wishStamp()): WishSwap {
  const b = obj(body) as any, bad = () => new NotesError('invalid', 'send {op, el, ...}');
  if (!b || typeof b.el !== 'string' || (b.text !== undefined && (typeof b.text !== 'string' || b.text.length > MAX_WISH))) throw bad();
  if (b.op === 'add') {
    const at = Array.isArray(b.at) && b.at.length === 3 && b.at.every(Number.isFinite) ? b.at as number[] : null;
    return { el: b.el, before: null, after: newWish(b.text ?? '', at, created) };
  }
  if ((b.op === 'reply' || b.op === 'done') && isWish(b.wish)) return { el: b.el, before: b.wish, after: editedWish(b.wish, { reply: b.text, done: b.op === 'done' }) };
  // taken back: what is there now is what the change left
  if (b.op === 'undo' && (b.before === null || isWish(b.before)) && (b.after === null || isWish(b.after))) return { el: b.el, before: b.after, after: b.before };
  throw bad();
}

// ---- Home Assistant to-do notes

export interface TodoItem { uid: string; summary: string; status?: string; description?: string | null; [k: string]: unknown }
export interface Note {
  n: number;                 // 1, 2 … as the card's pins
  uid: string;
  summary: string;
  meta: Record<string, string>;
  replies: string[];
}

/** The key=value pairs of a description's first line; {} when it is not a machine line. */
export function noteMeta(description: string | null | undefined): Record<string, string> {
  const first = (description ?? '').split('\n')[0];
  const out: Record<string, string> = {};
  for (const m of first.matchAll(/(\w+)=(\S+)/g)) out[m[1]] = m[2];
  return out;
}

export function todoNotes(items: TodoItem[]): Note[] {
  return items.filter(i => (i.status ?? 'needs_action') === 'needs_action').map((i, k) => {
    const meta = noteMeta(i.description);
    const lines = (i.description ?? '').split('\n').slice(Object.keys(meta).length ? 1 : 0).map(l => l.trim()).filter(Boolean);
    return { n: k + 1, uid: i.uid, summary: i.summary, meta, replies: lines };
  });
}

/** The data for todo.update_item that answers note `n` (and completes it when `done`). */
export function todoAnswer(items: TodoItem[], entity: string, n: number, text: string, done: boolean): { data: Json; note: Note } {
  if (!text.trim()) throw new NotesError('invalid', 'say what was changed or asked');
  const notes = todoNotes(items);
  const note = notes.find(x => x.n === n);
  if (!note) throw new NotesError('not-found', `no open note ${n} (there ${notes.length === 1 ? 'is 1' : `are ${notes.length}`})`);
  const item = items.find(i => i.uid === note.uid)!;
  const description = `${item.description ?? ''}\nAgent: ${text.trim()}`.trim();
  return { data: { entity_id: entity, item: note.uid, description, ...(done ? { status: 'completed' } : {}) }, note };
}

/** Where a note or wish is, for a listing: "el=… room=… at=…". */
export function placeText(meta: Record<string, string>): string {
  return ['el', 'obj', 'src', 'room', 'floor', 'at'].filter(k => k in meta).map(k => `${k}=${meta[k]}`).join(' ');
}
