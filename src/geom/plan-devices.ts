import { isMarker, type Floor } from '../core/spec.ts';
import { floorAudio } from '../core/audio.ts';
import { roomGeometry } from './room-geometry.ts';

type P = [number, number];

export interface Symbol {
  points: P[];
  uid?: string;
  src?: string;
  label?: string;
  kind: 'lamp' | 'device' | 'motion' | 'leak' | 'power';
  glyph?: string;             // instead of its kind's
  marker?: boolean;           // a listening place: no body, this symbol is all of it
  facing?: number;            // of a marker, degrees from east, when it is given or its speakers give one
}

export function deviceSymbols(f: Floor): Symbol[] {
  const symbols: Symbol[] = [];
  const add = (kind: Symbol['kind'], points: unknown, target: Omit<Symbol, 'kind' | 'points'>) => {
    if (!Array.isArray(points)) return;
    const valid = points.filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) as P[];
    if (valid.length) symbols.push({ kind, points: valid, ...target });
  };
  for (const lamp of f.lamps) add('lamp', lamp.points ?? [lamp.at], { uid: lamp.uid });
  const seats = new Map(f.devices.some(isMarker) ? floorAudio(f).listening.map(l => [l.id, l.facing]) : []);
  for (const device of f.devices) {
    const facing = seats.get(device.uid);
    add('device', [device.at ?? (device.rect && [(device.rect[0] + device.rect[2]) / 2, (device.rect[1] + device.rect[3]) / 2])],
      { uid: device.uid, ...(isMarker(device) ? { glyph: LISTENING, marker: true, ...(facing == null ? {} : { facing }) } : {}) });
  }
  f.motion.forEach((mo, i) => {
    const room = f.rooms.find(r => r.key === mo.room);
    add('motion', [mo.at ?? (room && roomGeometry(room).label)], { src: `${f.id}.motion[${i}]` });
  });
  f.leaks.forEach((leak, i) => add('leak', [leak.at], { src: `${f.id}.leaks[${i}]` }));
  f.power.forEach((power, i) => add('power', [power.at], { src: `${f.id}.power[${i}]`, label: power.label }));
  return symbols;
}

export const GLYPHS: Record<Symbol['kind'], string> = {
  lamp: 'M-.07 -.07L.07 .07M.07 -.07L-.07 .07',
  device: 'M-.065 -.055H.065V.055H-.065Z',
  motion: 'M-.07 -.05Q0 .09 .07 -.05M-.035 -.05Q0 .025 .035 -.05',
  leak: 'M0 .075Q.12 -.065 0 -.065Q-.12 -.065 0 .075Z',
  power: 'M.025 .077L-.04 -.01H.035L-.025 -.077',
};
const LISTENING = 'M-.045 0A.045 .045 0 1 0 .045 0A.045 .045 0 1 0 -.045 0M-.085 0H.085M0 -.085V.085';   // #325: a listening place
export const DEVICE_SYMBOL_RADIUS = 0.11;
/** The arrow from a marker's circle the way it faces, in the plan's metres (y north). */
export function facingPath(deg: number): string {
  const at = (r: number, turn = 0) => {
    const a = (deg + turn) * Math.PI / 180;
    return `${+(r * Math.cos(a)).toFixed(4)} ${+(r * Math.sin(a)).toFixed(4)}`;
  };
  return `M${at(0.11)}L${at(0.24)}M${at(0.18, 14)}L${at(0.24)}L${at(0.18, -14)}`;
}

