// What a typed length on the plan changes (#453): which dimension.edit (#208) a clicked figure stands for,
// which ends can stay, a trial on a copy of the house, and the refusals in plain words. DOM-free.
import { showArea } from '../core/display-units.ts';
import { evalLength } from '../core/length-expr.ts';
import { HouseDocument } from '../core/document.ts';
import { constraintSnap, enforceConstraints } from '../core/constraints.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { wallDims } from './plan-dims.ts';
import { project, wallFrame, type WallLine } from './snap.ts';
import type { PlanOpening } from './plan-pick.ts';
import { t } from './i18n.ts';

export type P = [number, number];
export type Keep = 'start' | 'end' | 'centre';

/** One thing that may stay where it is, and the edit that keeps it there. */
export interface LengthChoice {
  id: Keep;
  /** The point that stays (house metres): where the pin goes. */
  at: P;
  /** dimension.edit without its value. */
  cmd: Record<string, unknown>;
}

export interface LengthSpan {
  title: string;
  /** The length as the plan shows it, metres: what "+10 cm" adds to. */
  shown: number;
  /** The measured line. */
  a: P;
  b: P;
  choices: LengthChoice[];
  /** The choice taken when the field opens; else the first in screen order. */
  prefer?: Keep;
  /** A room side only measures a room that is one plain rectangle. */
  exact?: boolean;
}

export type SpanOr = LengthSpan | { refused: string };

const lerp = (a: P, b: P, k: number): P => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
const along = (w: WallLine, u: number): P => wallFrame(w, u).p;

/** Start, centre and end of a span that one command moves; `flipped`: the command's start is at b. */
function threeWay(a: P, b: P, base: Record<string, unknown>, flipped = false): LengthChoice[] {
  const cmd = (keep: Keep) => ({ op: 'dimension.edit', ...base, keep });
  return [
    { id: 'start', at: a, cmd: cmd(flipped ? 'end' : 'start') },
    { id: 'centre', at: lerp(a, b, 0.5), cmd: cmd('centre') },
    { id: 'end', at: b, cmd: cmd(flipped ? 'start' : 'end') },
  ];
}

const KIND = (type: string) => type === 'door' ? t('Door width') : type === 'window' ? t('Window width') : t('Opening width');

/** A piece [a, b] (metres along wall `w` from its from) of a chain along a wall: an opening's width, or the
 *  wall beside openings, which changes by moving one of them. A wall with no opening is its own length. */
export function wallPieceSpan(w: WallLine, openings: PlanOpening[], a: number, b: number): SpanOr {
  const own = openings.filter((o) => o.wall === w.src).sort((p, q) => p.a - q.a);
  const ref = (o: PlanOpening) => `${w.src}.openings[${o.index}]`;
  const shown = b - a, pa = along(w, a), pb = along(w, b);
  const on = own.find((o) => Math.abs(o.a - a) < 0.01 && Math.abs(o.b - b) < 0.01);
  if (on) return { title: KIND(on.type), shown, a: pa, b: pb, prefer: 'centre', choices: threeWay(pa, pb, { opening: ref(on), measure: 'width' }) };
  const before = [...own].reverse().find((o) => o.b <= a + 0.01);
  const after = own.find((o) => o.a >= b - 0.01);
  const choices: LengthChoice[] = [];
  const offset = (o: PlanOpening, from: 'start' | 'end') => ({ op: 'dimension.edit', opening: ref(o), measure: 'offset', from, keep: 'start' });
  if (after) choices.push({ id: 'start', at: pa, cmd: offset(after, 'start') });
  if (before) choices.push({ id: 'end', at: pb, cmd: offset(before, 'end') });
  if (!choices.length) return { title: t('Wall length'), shown, a: pa, b: pb, choices: threeWay(pa, pb, { wall: w.src }) };
  return { title: before && after ? t('Between openings') : t('From the wall end'), shown, a: pa, b: pb, choices };
}

/** The selected wall's "centre" or "clear" length: both set the wall's length. */
export function wallLengthSpan(w: WallLine, walls: WallLine[], clear: boolean): LengthSpan {
  const d = wallDims(w, walls);
  const a = along(w, clear ? d.start : 0), b = along(w, clear ? d.end : d.centre);
  return { title: clear ? t('Clear wall length') : t('Wall length'), shown: clear ? d.clear : d.centre, a, b, choices: threeWay(a, b, { wall: w.src }) };
}

/** A segment of an automatic chain (core/auto-dims.ts): `pts` along `axis`, the line drawn at `across`. */
export function chainSpan(chain: { key: string; kind: string; axis: 0 | 1; pts: number[]; side?: string; source: string[] }, seg: number, across: number,
  floor: string, walls: WallLine[], openings: PlanOpening[]): SpanOr {
  const lo = chain.pts[seg]!, hi = chain.pts[seg + 1]!, ax = chain.axis;
  const at = (v: number): P => ax === 0 ? [v, across] : [across, v];
  const a = at(lo), b = at(hi), shown = hi - lo;
  if (chain.kind === 'room') {
    const room = chain.source[0]!;
    return { title: ax === 0 ? t('Room width') : t('Room depth'), shown, a, b, exact: true,
      choices: threeWay(a, b, { room, floor, side: ax === 0 ? 'n' : 'w' }) };
  }
  if (chain.kind === 'openings') {
    const w = walls.find((x) => x.src === chain.source[0]);
    if (w) {
      const ta = project(a, w).t, tb = project(b, w).t;
      const span = wallPieceSpan(w, openings, Math.min(ta, tb), Math.max(ta, tb));
      // the pins stand on the dimension line, not on the wall
      if ('choices' in span) {
        const onLine = (p: P) => at(p[ax]);
        return { ...span, shown, a, b, choices: span.choices.map((c) => ({ ...c, at: onLine(c.at) })) };
      }
      return span;
    }
  }
  if (chain.kind !== 'manual') {
    // an overall or outside segment: the one wall that runs its whole length, the outermost on that side
    const out = chain.side === 'n' || chain.side === 'e' ? 1 : -1;
    const fits = walls.filter((w) => {
      if (Math.abs(w.to[1 - ax]! - w.from[1 - ax]!) > 0.001) return false;
      const w0 = Math.min(w.from[ax]!, w.to[ax]!), w1 = Math.max(w.from[ax]!, w.to[ax]!);
      const slack = Math.max(...walls.map((x) => x.thickness)) / 2 + 0.02;
      return Math.abs(w0 - lo) <= slack && Math.abs(w1 - hi) <= slack;
    }).sort((p, q) => (q.from[1 - ax]! - p.from[1 - ax]!) * out);
    const w = fits[0];
    if (w) return { title: chain.kind === 'overall' ? t('Overall length') : t('Outside length'), shown, a, b,
      choices: threeWay(a, b, { wall: w.src }, w.from[ax]! > w.to[ax]!) };
    return { refused: t('No single wall runs this whole length. Click a wall to change its length.') };
  }
  return { refused: t('This dimension is only a note on the drawing. Click a wall to change its length.') };
}

/** A saved dimension (#227) between `a` and `b`. */
export function linkedSpan(id: string, shown: number, a: P, b: P): LengthSpan {
  return { title: t('Saved dimension'), shown, a, b, choices: threeWay(a, b, { id }) };
}

// ---- the typed text --------------------------------------------------------------------------------

export type Typed = { ok: true; metres: number } | { ok: false; message: string; at?: number };

/** What was typed, as metres; "+10 cm" and "*2" work on the length shown. */
export function typedLength(text: string, shown: number): Typed {
  const r = evalLength(text, { current: shown, min: -Infinity, max: Infinity });
  if (!r.ok) {
    const at = r.at;
    const message = r.code === 'empty' ? t('Type a length.')
      : r.code === 'unknown-unit' ? t('Unknown unit. Use m, cm, mm, ft or in.')
      : r.code === 'div-zero' ? t('Dividing by zero does not work.')
      : r.code === 'mixed-units' || r.code === 'not-length' ? t('This gives an area, not a length.')
      : r.code === 'negative' ? t('A length cannot be below zero.')
      : at !== undefined && at >= text.trim().length ? t('Something is missing at the end.')
      : t('This is not a length. Use numbers, + - * / and m, cm or mm.');
    return { ok: false, message, ...(at !== undefined ? { at } : {}) };
  }
  const n = r.metres;
  if (!r.relative && !/[a-z'"′″]/i.test(text) && n > 50) return { ok: false, message: t('{n} m is very long. Add a unit, for example {n} cm or {n} mm.', { n: String(n) }) };
  if (n > 1000) return { ok: false, message: t('That length is too long.') };
  return { ok: true, metres: n };
}

/** The error's place in the text as typed: evalLength counts in the text without a leading "=" and space. */
export function errorPlace(text: string, at: number): [string, string, string] {
  const lead = text.length - text.replace(/^\s*(=\s*)?/, '').length;
  const i = Math.max(0, Math.min(text.length, at + lead));
  const word = /^(\d+([.,]\d*)?|[A-Za-z]+|.)/.exec(text.slice(i))?.[0] ?? '';
  return [text.slice(0, i), word, text.slice(i + word.length)];
}

// ---- the trial -------------------------------------------------------------------------------------

/** The refusal of an edit, in words a person who does not know the file understands. */
export function plainRefusal(message: string): string {
  if (/is confirmed/.test(message)) return t('This would change a measurement marked confirmed (✓). It stays locked.');
  if (/constraint /.test(message)) return t('A rule you set (such as centring or a fixed gap) does not allow this.');
  if (/is locked/i.test(message)) return t('Something this would move is locked.');
  if (/occupies this part/.test(message)) return t('A wall meets there, so a door or window cannot go there.');
  if (/at least|would be .* long/.test(message)) return t('That is too short.');
  if (/below the floor/.test(message)) return t('The sill would end up below the floor.');
  if (/does not fit|overlap|outside (the|its) wall|past the|strand|longer than the wall|wider than the|runs? off/i.test(message)) return t('A door or window would not fit in its wall.');
  if (/something holds it|cannot move that way/.test(message)) return t('Something holds this length. Try keeping the other end.');
  return t('This length cannot be changed this way. Click a wall and change it there.');
}

export interface Trial {
  ok: true;
  cmd: EditCommand;
  /** The house as it would be. */
  raw: any;
  /** What the op's preview lists. */
  preview: Record<string, any>;
  unchanged: boolean;
}
export type TrialResult = Trial | { ok: false; message: string };

const run = (doc: HouseDocument, cmd: Record<string, unknown>) => applyCommands(doc, [cmd as EditCommand])[0] as Record<string, any>;
const measure = (doc: HouseDocument, cmd: Record<string, unknown>): number => Number(run(doc, { ...cmd, value: '+0', preview: true }).before);

/** The edit that would make `span` read `metres`, keeping `choice`, tried on a copy: nothing is written. */
export function trialLength(doc: HouseDocument, span: LengthSpan, choice: LengthChoice, metres: number): TrialResult {
  try {
    const copy = () => HouseDocument.parse(doc.toString());
    const now = measure(doc, choice.cmd);
    if (span.exact && Math.abs(now - span.shown) > 0.002) return { ok: false, message: t('This room is not a plain rectangle. Change its walls instead.') };
    const delta = metres - span.shown;
    // the edit's own measure can differ from the figure (a gap to the wall's face, the clear length)
    const value = Math.abs(now - span.shown) < 0.0015 ? metres : Math.round((now + delta) * 1e6) / 1e6;
    if (value < 0) return { ok: false, message: t('That is too short.') };
    const cmd = { ...choice.cmd, value } as unknown as EditCommand;
    const after = copy();
    if (Math.abs(delta) < 1e-6) return { ok: true, cmd, raw: after.raw(), preview: {}, unchanged: true };
    const preview = run(copy(), { ...cmd, preview: true });
    const rules = constraintSnap(after);                   // as the editor's edit() does
    run(after, cmd as any);
    if (rules) enforceConstraints(after, rules);
    // a rule can move it straight back: the op has no say in that
    if (Math.abs(measure(after, choice.cmd) - value) > 0.002) return { ok: false, message: t('A rule you set (such as centring or a fixed gap) does not allow this.') };
    return { ok: true, cmd, raw: after.raw(), preview, unchanged: false };
  } catch (e) {
    return { ok: false, message: plainRefusal((e as Error).message) };
  }
}

/** One short line about what follows, or '' when nothing else does. `name`: a room key's name. */
export function followLine(preview: Record<string, any>, name: (key: string) => string): string {
  const rooms: { room: string; area: [number, number] | null }[] = preview.rooms ?? [];
  const sized = rooms.filter((r) => r.area && Math.abs(r.area[1] - r.area[0]) >= 0.005);
  const parts: string[] = [];
  if (sized.length) {
    const list = sized.slice(0, 2).map((r) => `${name(r.room)} ${r.area![1] > r.area![0] ? '+' : '−'}${showArea(Math.abs(r.area![1] - r.area![0]), (a) => `${a.toFixed(1)} m²`)}`).join(', ');
    parts.push(t('Also resizes {rooms}', { rooms: list + (sized.length > 2 ? ` +${sized.length - 2}` : '') }));
  }
  const walls = preview.walls?.length ?? 0, openings = preview.openings?.length ?? 0, dims = preview.dimensions?.length ?? 0;
  if (walls) parts.push(walls === 1 ? t('1 wall follows') : t('{n} walls follow', { n: walls }));
  if (openings) parts.push(openings === 1 ? t('1 door or window changes') : t('{n} doors or windows change', { n: openings }));
  if (dims) parts.push(dims === 1 ? t('1 saved dimension changes') : t('{n} saved dimensions change', { n: dims }));
  if (preview.constraints?.length) parts.push(t('a rule moves something along'));
  return parts.join(' · ');
}
