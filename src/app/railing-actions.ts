// What the editor does with railings (#762): "Make railing editable" on a deck, terrace or balcony that has one
// as a property (railing.free, one undo step; the new railing is selected), and the selected railing's own
// actions: split it, join it to the railing whose end meets its own, take a segment out; and a deck's or terrace's
// steps made a stair of its own (#793, stair.free). Each is one command
// through applyCommands, the same op `home-studio edit` runs. The Properties panel and Ctrl/Cmd+K call these.

import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';

/** The `from` railing.free takes for the selection, when it has a railing as a property: a deck's or terrace's
 *  feature, a balcony, a stair or a void; null otherwise. */
export function attachedRailingOf(ed: Editor, s: Selection | null | undefined): string | null {
  const p = s?.path, raw = ed.raw;
  if (!p || !raw) return null;
  if (p[0] === 'site' && p[1] === 'features' && typeof p[2] === 'number' && p.length === 3) {
    const e = raw.site?.features?.[p[2]];
    return (e?.type === 'deck' || e?.type === 'terrace') && e.railing ? `site.features[${p[2]}]` : null;
  }
  if (p[0] === 'floors' && p[2] === 'balconies' && typeof p[1] === 'number' && typeof p[3] === 'number' && p.length === 4) {
    const fl = raw.floors?.[p[1]], b = fl?.balconies?.[p[3]];
    return b && b.railing !== false ? `${fl.id}.balconies[${p[3]}]` : null;
  }
  // #764: a stair's railing (left, right, both or a component's), a void's guard
  if (p[0] === 'floors' && (p[2] === 'stairs' || p[2] === 'voids') && typeof p[1] === 'number' && typeof p[3] === 'number' && p.length === 4) {
    const id = raw.floors?.[p[1]]?.id, fl = ed.house?.floors.find((x) => x.id === id);
    if (!fl) return null;
    if (p[2] === 'stairs') { const st = fl.stairs[p[3]]; return st?.railing && st.railing !== 'none' ? st.src : null; }
    const v = fl.voids?.[p[3]];
    return v && fl.wells?.some((w) => w.src === v.src && w.rail.length) ? v.src : null;
  }
  return null;
}

/** The selected railing (a site.features entry of type railing): its index, or null. */
export function selectedRailing(ed: Editor, s: Selection | null | undefined = ed.selection): number | null {
  const p = s?.path;
  if (!p || p[0] !== 'site' || p[1] !== 'features' || typeof p[2] !== 'number' || p.length !== 3) return null;
  return ed.raw?.site?.features?.[p[2]]?.type === 'railing' ? p[2] : null;
}

/** One command, one undo step; the change it reports, or null (a toast says why). */
function run(ed: Editor, c: Record<string, unknown>): Record<string, any> | null {
  let out: Record<string, any> | null = null, message = '';
  const ok = ed.edit((d) => {
    try { out = applyCommands(d, [c as EditCommand]).at(-1) ?? null; d.house(); } catch (e) { message = (e as Error).message; throw e; }
  });
  if (!ok) { ed.toast(message || t('the change was refused')); return null; }
  return out;
}

/** Make the selection's attached railing railings of their own, and select the first. `split`: one for each side of
 *  a deck, so each can have its own style (#847). */
export function makeRailingEditable(ed: Editor, from: string, split = false): boolean {
  const r = run(ed, { op: 'railing.free', from, ...(split ? { split } : {}) });
  const uid = r?.railings?.[0];
  if (!uid) return false;
  ed.select(ed.selectionFrom({ uid }));
  return true;
}

/** The `from` stair.free takes for the selection (#793): a deck or terrace with steps; null otherwise. */
export function stepsOf(ed: Editor, s: Selection | null | undefined): string | null {
  const p = s?.path;
  if (!p || p[0] !== 'site' || p[1] !== 'features' || typeof p[2] !== 'number' || p.length !== 3) return null;
  const e = ed.raw?.site?.features?.[p[2]];
  return (e?.type === 'deck' || e?.type === 'terrace') && e.steps ? `site.features[${p[2]}]` : null;
}

/** Make a deck's or terrace's steps a stair of its own (#793, stair.free, one undo step), and select the stair. */
export function makeStepsStair(ed: Editor, from: string): boolean {
  const r = run(ed, { op: 'stair.free', from });
  const src = r?.stair;
  if (typeof src !== 'string') return false;
  const sel = ed.selectionFrom({ src });
  if (sel) ed.select(sel);
  return true;
}

/** Split the selected railing at its middle point (the one nearest half its length), or at its middle. */
export function splitRailing(ed: Editor, i: number): boolean {
  const built = ed.house?.site.features?.[i];
  const pts: number[][] = built?.stair ? built.points : ed.raw?.site?.features?.[i]?.points ?? [];
  if (built?.stair && pts.length >= 2) {
    // on a stair (#764): at half its length along the flight
    const acc = [0];
    for (let k = 1; k < pts.length; k++) acc.push(acc[k - 1]! + Math.hypot(pts[k]![0]! - pts[k - 1]![0]!, pts[k]![1]! - pts[k - 1]![1]!));
    const half = acc.at(-1)! / 2, k = Math.max(1, acc.findIndex((s) => s >= half)), a = pts[k - 1]!, b = pts[k]!, L = acc[k]! - acc[k - 1]! || 1, u = (half - acc[k - 1]!) / L;
    return !!run(ed, { op: 'railing.split', railing: `site.features[${i}]`, at: [a[0]! + (b[0]! - a[0]!) * u, a[1]! + (b[1]! - a[1]!) * u] });
  }
  const closed = !!ed.house?.site.features?.[i]?.closed;
  if (pts.length < 2) return false;
  if (closed) return !!run(ed, { op: 'railing.split', railing: `site.features[${i}]`, point: 0 });
  const acc = [0];
  for (let k = 1; k < pts.length; k++) acc.push(acc[k - 1]! + Math.hypot(pts[k]![0]! - pts[k - 1]![0]!, pts[k]![1]! - pts[k - 1]![1]!));
  const half = acc.at(-1)! / 2;
  let best = -1;
  for (let k = 1; k < pts.length - 1; k++) if (best < 0 || Math.abs(acc[k]! - half) < Math.abs(acc[best]! - half)) best = k;
  if (best > 0) return !!run(ed, { op: 'railing.split', railing: `site.features[${i}]`, point: best });
  const [a, b] = [pts[0]!, pts[1]!];
  return !!run(ed, { op: 'railing.split', railing: `site.features[${i}]`, at: [(a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2] });
}

/** The railings an end of railing i meets (within 2 cm): their indices. */
export function joinable(ed: Editor, i: number): number[] {
  const fs = ed.house?.site.features ?? [], f = fs[i];
  if (!f || f.closed) return [];
  const ends = [f.points[0]!, f.points.at(-1)!];
  return fs.flatMap((g, k) => (k !== i && g.type === 'railing' && !g.closed && [g.points[0]!, g.points.at(-1)!].some((q) => ends.some((p) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.02)) ? [k] : []));
}

export function joinRailing(ed: Editor, i: number): boolean {
  const k = joinable(ed, i)[0];
  if (k === undefined) { ed.toast(t('No other railing ends where this one does. Drag an end onto another railing\'s end first.')); return false; }
  return !!run(ed, { op: 'railing.join', railing: `site.features[${i}]`, with: `site.features[${k}]` });
}

/** Take segment k (from point k to k + 1) out of the selected railing. */
export function cutRailing(ed: Editor, i: number, k: number): boolean {
  return !!run(ed, { op: 'railing.cut', railing: `site.features[${i}]`, segment: k });
}

/** An opening `width` metres wide in the middle of segment k of railing i (#847): split on both sides of it and the
 *  piece between taken out, one undo step. The part before it keeps the railing's id; a closed one opens there. */
export function openingCommands(points: number[][], i: number, k: number, width: number, closed = false): EditCommand[] | null {
  const a = points[k], b = points[(k + 1) % points.length];
  if (!a || !b) return null;
  const L = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!), half = Math.min(width, L - 0.2) / 2;
  if (half < 0.1) return null;
  const at = (t: number) => [0, 1].map((x) => Math.round((a[x]! + ((b[x]! - a[x]!) * t) / L) * 1000) / 1000);
  const railing = `site.features[${i}]`;
  const far = { op: 'railing.split', railing, at: at(L / 2 + half) }, near = { op: 'railing.split', railing, at: at(L / 2 - half) };
  // split where it is closed, it starts and ends there: the opening is then its first segment
  return (closed ? [far, near, { op: 'railing.cut', railing, segment: 0 }] : [far, { ...near, as: 'cut' }, { op: 'railing.delete', railing: '@cut' }]) as EditCommand[];
}
export function openRailing(ed: Editor, i: number, k: number, width: number): boolean {
  const raw = ed.raw?.site?.features?.[i], cmds = openingCommands(raw?.points ?? [], i, k, width, !!ed.house?.site.features?.[i]?.closed);
  if (!cmds) { ed.toast(t('This segment is too short for an opening. Take it out instead.')); return false; }
  let message = '';
  const ok = ed.edit((d) => { try { applyCommands(d, cmds); d.house(); } catch (e) { message = (e as Error).message; throw e; } });
  if (!ok) ed.toast(message || t('the change was refused'));
  return ok;
}
