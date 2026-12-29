// Electrical points in the editor (#435): their symbols on the plan (the electrical drawing's own, so both read
// alike), finding the wall face under the pointer, and the edits the Devices tool, Delete and copy/paste share.
// All writes are the electrical.* commands (src/core/ops/electrical.ts). Planning help, not an approval.
import { askYes } from './ask-dialog.ts';
import { circuitReport, findLamp, lampAt, wallAxis } from '../core/electrical.ts';
import type { ElectricalPoint, ElectricalType, Floor, House } from '../core/spec.ts';
import { CIRCUIT_COLOURS, symbolSvg } from '../export/electrical-plan.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { isPointPath, SYMBOL_R } from './electrical-mark.ts';
import { planScene } from './plan-pick.ts';
import { r3, type P } from './snap.ts';
import { t } from './i18n.ts';

const NO_CIRCUIT = '#4d5359';

export { isPointPath };
export const isPointSelection = (s: Selection | null): boolean => !!s && isPointPath(s.path);

export function typeName(type: ElectricalType | string): string {
  const names: Record<string, string> = { switch: t('Switch'), outlet: t('Socket'), sensor: t('Sensor'), data: t('Network point'), tv: t('TV point'), thermostat: t('Thermostat') };
  return names[type] ?? type;
}

/** Where a point's symbol is drawn: out from the wall face into the room, `k` symbol sizes. */
export const symbolAt = (p: ElectricalPoint, k = 1.6): P => [p.at[0] + p.normal[0] * SYMBOL_R * k, p.at[1] + p.normal[1] * SYMBOL_R * k];

const f = (n: number) => String(Math.round(n * 1000) / 1000);
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

/** The floor's points, their circuits' ids and the switch -> lamp links, in plan coordinates (y up). */
export function electricalMarkup(house: House, floor: Floor): string {
  const points = floor.electrical ?? [];
  if (!points.length) return '';
  const report = circuitReport(house);
  const colour = (cid: string | undefined) => {
    const i = report.circuits.findIndex((c) => c.id === cid);
    return i < 0 ? NO_CIRCUIT : CIRCUIT_COLOURS[i % CIRCUIT_COLOURS.length]!;
  };
  const out: string[] = [];
  for (const c of house.circuits ?? []) for (const [sw, lamps] of Object.entries(c.switches)) {
    const p = points.find((q) => q.id === sw);
    if (!p) continue;
    const a = symbolAt(p);
    for (const ref of lamps) {
      const hit = findLamp(house, ref), b = hit && hit.floor.id === floor.id ? lampAt(hit.lamp) : null;
      if (!b) continue;
      const ctl: P = [(a[0] + b[0]) / 2 - (b[1] - a[1]) * 0.22, (a[1] + b[1]) / 2 + (b[0] - a[0]) * 0.22];
      out.push(`<path data-link="${esc(sw)}" d="M${f(a[0])} ${f(-a[1])} Q${f(ctl[0])} ${f(-ctl[1])} ${f(b[0])} ${f(-b[1])}" fill="none" stroke="${colour(c.id)}" stroke-width="0.015" stroke-dasharray="0.08 0.05"/>`);
    }
  }
  // outside the plan's mirrored group, so the letters in the symbols read the right way
  for (const p of points) {
    const cid = report.circuitOf[p.id], c = colour(cid);
    const rot = Math.atan2(-p.normal[0], -p.normal[1]) * 180 / Math.PI;
    const lab = symbolAt(p, 4);
    out.push(`<g data-point="${esc(p.id)}" data-type="${p.type}"><g transform="translate(${f(p.at[0])} ${f(-p.at[1])}) rotate(${f(rot)})">${symbolSvg(p, SYMBOL_R, c)}</g>` +
      (cid ? `<text x="${f(lab[0])}" y="${f(-lab[1] + 0.04)}" font-size="0.12" font-weight="600" text-anchor="middle" fill="${c}" stroke="#fff" stroke-width="0.03" paint-order="stroke">${esc(cid)}</text>` : '') + '</g>');
  }
  return `<g class="plan-electrical" font-family="Helvetica Neue, Helvetica, Arial, sans-serif">${out.join('')}</g>`;
}

export interface Face { wall: string; offset: number; side: 'left' | 'right'; at: P; length: number }

/** The wall face nearest `p` within `reach` metres on the viewed floor; `step` rounds the distance along the wall. */
export function faceAt(ed: Editor, p: P, reach: number, step = 0): Face | null {
  let best: (Face & { err: number; d: number }) | null = null;
  for (const w of ed.house?.floors[ed.vp.floor]?.walls ?? []) {
    if (!/\.walls\[\d+\]$/.test(w.src) || ed.states.hides(w.src)) continue;
    const { origin, u, length, thickness } = wallAxis(w);
    if (!(length > 0)) continue;
    const dx = p[0] - origin[0], dy = p[1] - origin[1];
    const along = dx * u[0] + dy * u[1], d = dy * u[0] - dx * u[1];
    const err = Math.max(0, Math.abs(d) - thickness / 2);
    if (err > reach || along < -thickness / 2 || along > length + thickness / 2) continue;
    if (best && (err > best.err || (err === best.err && Math.abs(d) >= Math.abs(best.d)))) continue;
    const edge = Math.min(0.05, length / 2);
    const offset = r3(Math.max(edge, Math.min(length - edge, step > 0 ? Math.round(along / step) * step : along)));
    const sign = d >= 0 ? 1 : -1;
    const at: P = [origin[0] + u[0] * offset - u[1] * sign * thickness / 2, origin[1] + u[1] * offset + u[0] * sign * thickness / 2];
    best = { wall: w.src, offset, side: sign > 0 ? 'left' : 'right', at, length, err, d };
  }
  return best;
}

/** Why a point cannot sit at this place of the wall (a door or window is there), or ''. */
export function blocked(ed: Editor, face: Face, height: number): string {
  const fi = ed.vp.floor, floor = ed.stateHouse?.floors[fi];
  if (!floor) return '';
  for (const o of planScene(ed.raw, null, fi, (src) => ed.states.out(src)).openings) {
    if (o.wall !== face.wall || face.offset <= o.a || face.offset >= o.b) continue;
    const op: any = ed.doc!.get([...ed.doc!.pathOf(face.wall), 'openings', o.index]);
    const sill = o.type === 'window' ? Number(op?.sill ?? floor.sill) : 0;
    const head = Number(op?.head ?? (o.type === 'door' ? floor.door_height : floor.head));
    if (height > sill && height < head) return t('There is a door or window there. Choose a spot beside it.');
  }
  return '';
}

/** The house as the file says now (the built one lags an edit by a moment). */
export function documentHouse(ed: Editor): House | null {
  try { return ed.doc?.house({ dir: '.' }) ?? null; } catch { return null; }
}

export function pointOf(house: House | null, src: string | undefined): ElectricalPoint | null {
  for (const floor of house?.floors ?? []) for (const p of floor.electrical ?? []) if (p.src === src) return p;
  return null;
}

/** The selected points, with their ids, the leading one first. */
export function selectedPoints(ed: Editor): { s: Selection; p: ElectricalPoint }[] {
  const house = documentHouse(ed);
  return ed.selected.filter(isPointSelection).flatMap((s) => { const p = pointOf(house, s.src); return p ? [{ s, p }] : []; });
}

/** How a command names a point: its id, or its place when the file gives it none. */
export const pointRef = (p: { id: string; src: string }) => (p.id === p.src ? { place: p.src } : { id: p.id });

/** Run electrical commands as one undo step; the changes, or null when refused. */
export function runCommands(ed: Editor, cmds: EditCommand[]): Record<string, any>[] | null {
  let changes: Record<string, any>[] = [];
  return ed.edit((d) => { changes = applyCommands(d, cmds) as Record<string, any>[]; }) ? changes : null;
}

export function deletePoints(ed: Editor): void {
  const plan = pointDeletion(ed);
  if (!plan) return ed.toast(t('This is locked. Unlock it to change it.'));
  const go = () => { if (runCommands(ed, plan.cmds)) ed.select(null); };
  if (!plan.bound.length) return go();
  void askYes(t('Delete this entry and remove its binding to {binding}?', { binding: plan.bound.join(', ') }), t('Delete'), true).then((ok) => { if (ok) go(); });
}
/** What deletePoints() does (null: all locked), and the links it asks about. */
export function pointDeletion(ed: Editor): { cmds: EditCommand[]; bound: string[] } | null {
  const all = selectedPoints(ed), free = all.filter((x) => !ed.states.isLocked(x.s.path));
  if (!free.length) return null;
  const bound = free.flatMap((x) => (x.p.entity ? [x.p.entity] : []));
  // the last on its wall first: a point without an id is named by its place, which the ones before it keep
  const place = (src: string | undefined) => Number(/\[(\d+)\]$/.exec(src ?? '')?.[1] ?? 0);
  const ids = free.sort((a, b) => place(b.s.src) - place(a.s.src)).map((x) => x.p.id);
  return { cmds: ids.map((id) => ({ op: 'electrical.delete', id })), bound };
}

/** What copy takes of a point: what it is and where, not its name in the house or its Home Assistant link. */
export interface PointClip { wall: string; offset: number; circuit?: string; fields: Record<string, unknown> }

export function copyPoints(ed: Editor): PointClip[] {
  const house = documentHouse(ed);
  if (!house) return [];
  const circuitOf = circuitReport(house).circuitOf;
  return selectedPoints(ed).map(({ s, p }) => {
    const { id: _id, entity: _entity, offset, ...fields } = (ed.doc!.get(s.path) ?? {}) as Record<string, unknown>;
    return { wall: p.wall, offset: Number(offset), circuit: circuitOf[p.id], fields };
  });
}

/** Paste at the wall face under `to` (keeping their spacing), else a step along from where they were; one undo step. */
export function pastePoints(ed: Editor, clip: PointClip[], to: P | null, pastes: number): boolean {
  const cmds = pointPasteCommands(ed, clip, to, pastes, (why) => ed.toast(why));
  const changes = cmds && runCommands(ed, cmds);
  if (!changes) return false;
  const sels = changes.map((ch) => ed.selectionFrom({ src: ch.place })).filter((s): s is Selection => !!s);
  ed.select(sels[0] ?? null, sels.slice(1));
  return true;
}
/** What pastePoints() runs; null when what was copied is gone. */
export function pointPasteCommands(ed: Editor, clip: PointClip[], to: P | null, pastes: number, refused?: (why: string) => void): EditCommand[] | null {
  const house = documentHouse(ed);
  if (!house || !clip.length) return null;
  const there = to ? faceAt(ed, to, 0.3, ed.gridStep) : null;
  const circuits = new Set((house.circuits ?? []).map((c) => c.id));
  const cmds: EditCommand[] = [];
  for (const c of clip) {
    const wall = there?.wall ?? c.wall;
    const found = house.floors.flatMap((fl) => fl.walls).find((w) => w.src === wall);
    if (!found) { refused?.(t('What was copied is no longer in the house.')); return null; }
    const { length } = wallAxis(found);
    const step = 0.3 * (pastes + 1);
    let offset = there ? there.offset + c.offset - clip[0]!.offset : c.offset + step;
    if (!there && offset > length) offset = c.offset - step;
    cmds.push({ op: 'electrical.add', ...c.fields, ...(there ? { side: there.side } : {}), wall, offset: r3(Math.max(0, Math.min(length, offset))),
      ...(c.circuit && circuits.has(c.circuit) ? { circuit: c.circuit } : {}) });
  }
  return cmds;
}
