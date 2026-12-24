import type { Floor } from '../core/spec.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import type { P } from './snap.ts';
import { labelObstacles, placePowerLabel } from '../geom/plan-labels.ts';

interface Symbol {
  points: P[];
  uid?: string;
  src?: string;
  label?: string;
  kind: 'lamp' | 'device' | 'motion' | 'leak' | 'power';
  glyph?: string;             // instead of its kind's
}

export function deviceSymbols(f: Floor): Symbol[] {
  const symbols: Symbol[] = [];
  const add = (kind: Symbol['kind'], points: unknown, target: { uid?: string; src?: string; label?: string; glyph?: string }) => {
    if (!Array.isArray(points)) return;
    const valid = points.filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) as P[];
    if (valid.length) symbols.push({ kind, points: valid, ...target });
  };
  for (const lamp of f.lamps) add('lamp', lamp.points ?? [lamp.at], { uid: lamp.uid });
  for (const device of f.devices) add('device', [device.at ?? (device.rect && [(device.rect[0] + device.rect[2]) / 2, (device.rect[1] + device.rect[3]) / 2])], { uid: device.uid, ...(device.kind === 'listening' ? { glyph: LISTENING } : {}) });
  f.motion.forEach((mo, i) => {
    const room = f.rooms.find(r => r.key === mo.room);
    add('motion', [mo.at ?? (room && roomGeometry(room).label)], { src: `${f.id}.motion[${i}]` });
  });
  f.leaks.forEach((leak, i) => add('leak', [leak.at], { src: `${f.id}.leaks[${i}]` }));
  f.power.forEach((power, i) => add('power', [power.at], { src: `${f.id}.power[${i}]`, label: power.label }));
  return symbols;
}

const GLYPHS: Record<Symbol['kind'], string> = {
  lamp: 'M-.07 -.07L.07 .07M.07 -.07L-.07 .07',
  device: 'M-.065 -.055H.065V.055H-.065Z',
  motion: 'M-.07 -.05Q0 .09 .07 -.05M-.035 -.05Q0 .025 .035 -.05',
  leak: 'M0 .075Q.12 -.065 0 -.065Q-.12 -.065 0 .075Z',
  power: 'M.025 .077L-.04 -.01H.035L-.025 -.077',
};
const LISTENING = 'M-.045 0A.045 .045 0 1 0 .045 0A.045 .045 0 1 0 -.045 0M-.085 0H.085M0 -.085V.085';   // #325: a listening place
export const DEVICE_SYMBOL_RADIUS = 0.11;

export function devicesSvg(floor: Floor): string {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const obstacles = deviceSymbols(floor).some(s => s.label) ? labelObstacles(floor) : undefined;
  return `<g class="plan-devices" stroke="#365268" stroke-width=".017" fill="none">${deviceSymbols(floor).map(({ kind, points, label, glyph }) =>
    points.map(([x, y]) => `<g transform="translate(${x} ${y})"><circle r="${DEVICE_SYMBOL_RADIUS}" fill="#fff"/><path d="${glyph ?? GLYPHS[kind]}"/>${label ? powerLabel(floor, label, x, y, esc, obstacles) : ''}</g>`).join('')
  ).join('')}</g>`;
}

function powerLabel(floor: Floor, label: string, x: number, y: number, esc: (t: string) => string, obstacles?: ReturnType<typeof labelObstacles>): string {
  const p = placePowerLabel(floor, label, x, y, obstacles);
  return `<text transform="translate(${p.dx} ${p.baseline}) scale(1 -1)" text-anchor="${p.anchor}" font-size="${p.size}" fill="#365268" stroke="none" data-power-label="1">${esc(label)}</text>`;
}
