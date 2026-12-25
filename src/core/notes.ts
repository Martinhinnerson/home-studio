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
        replies: Array.isArray(r.replies) ? r.replies.map(String) : [] });
    });
  }
  return out;
}

export class NotesError extends Error {
  constructor(readonly code: 'not-found' | 'invalid', message: string) { super(message); }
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
