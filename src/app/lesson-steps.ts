// The practice lesson's steps (#402), read from the house itself: a step is done when the house shows it,
// however it was made. Pure.
import { wallFrame } from './snap.ts';
import { floorWalls } from './edits.ts';
import { insideShape, roomShape, shapeRings } from './tool-logic.ts';
import { t } from './i18n.ts';

export type StepId = 'room' | 'second' | 'door' | 'window' | 'furniture' | 'view3d';
export const STEPS: { id: StepId; title: string; text: string }[] = [
  { id: 'room', title: t('Add a room'), text: t('Give a room a name, a width and a depth.') },
  { id: 'second', title: t('Add a second room beside it'), text: t('Select the first room, then add another one next to it.') },
  { id: 'door', title: t('Cut a door between them'), text: t('Choose Door and click the wall the two rooms share.') },
  { id: 'window', title: t('Place a window'), text: t('Choose Window and click an outside wall.') },
  { id: 'furniture', title: t('Place a piece of furniture'), text: t('Pick something from the library and click in a room.') },
  { id: 'view3d', title: t('Look in 3D'), text: t('Switch to 3D and drag to look around.') },
];

type Edge = [[number, number], [number, number]];
const edgesOf = (room: any): Edge[] => {
  const s = roomShape(room);
  return s ? shapeRings(s).flatMap((ring) => ring.map((p, i) => [p, ring[(i + 1) % ring.length]!] as Edge)) : [];
};
/** Two rooms side by side: parallel edges at most a wall apart that run past each other for 30 cm. */
function touching(a: any, b: any): boolean {
  return edgesOf(a).some(([p, q]) => edgesOf(b).some(([r, s]) => [0, 1].some((k) => {
    const o = 1 - k;
    return Math.abs(p[k]! - q[k]!) < 0.01 && Math.abs(r[k]! - s[k]!) < 0.01 && Math.abs(p[k]! - r[k]!) <= 0.35 &&
      Math.min(Math.max(p[o]!, q[o]!), Math.max(r[o]!, s[o]!)) - Math.max(Math.min(p[o]!, q[o]!), Math.min(r[o]!, s[o]!)) >= 0.3;
  })));
}

/** A door or opening with one room on one side of its wall and another on the other. */
function doorBetween(raw: any, fi: number): boolean {
  const rooms: any[] = raw.floors[fi].rooms ?? [], walls = floorWalls(raw, fi);
  return walls.some((w) => (raw.floors[fi].walls[w.index]?.openings ?? []).some((o: any) => {
    if (o.type !== 'door' && o.type !== 'open') return false;
    const u = Number(o.offset) + Number(o.width ?? 0.9) / 2, reach = w.thickness / 2 + 0.1;
    const [left, right] = [1, -1].map((side) => {
      const p = wallFrame(w, u, reach * side).p;
      return rooms.findIndex((r) => { const s = roomShape(r); return !!s && insideShape(s, p); });
    });
    return left! >= 0 && right! >= 0 && left !== right;
  }));
}

export function houseSteps(raw: any): Record<Exclude<StepId, 'view3d'>, boolean> {
  const floors: any[] = raw?.floors ?? [];
  const openings = floors.flatMap((f) => (f.walls ?? []).flatMap((w: any) => w?.openings ?? []));
  return {
    room: floors.some((f) => f.rooms?.length),
    second: floors.some((f) => (f.rooms ?? []).some((a: any, i: number) => f.rooms.slice(i + 1).some((b: any) => touching(a, b)))),
    door: floors.some((_, i) => doorBetween(raw, i)),
    window: openings.some((o: any) => (o.type ?? 'window') === 'window'),
    furniture: floors.some((f) => f.furniture?.length),
  };
}

/** The made-up house the lesson runs on: an empty lot, no Home Assistant bindings. */
export const PRACTICE_HOUSE = `# A made-up house for the practice lesson. Metres; x east, y north.
house: ${t('Practice house')}
defaults: {outer_wall: 0.3, wall: 0.12}
site: {ground: grass, grade: -0.3, plot: [-12, -10, 12, 10]}
floors:
  - id: ground
    name: ${t('Ground floor')}
    z: 0
`;
export const PRACTICE_LABEL = 'practice house';
/** A house's source as it is shown: the two the editor names itself are translated, a file's or folder's name is not. */
export const sourceLabel = (l: string): string => (l === PRACTICE_LABEL ? t('practice house') : l === 'new house' ? t('new house') : l);
