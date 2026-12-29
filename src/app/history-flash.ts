// After undo, redo or a jump in the history (#339): what came back or changed is outlined for a moment, and what
// went away is left as a dashed ghost at its old place. Marks only: the selection, the camera, the floor and the
// clicks stay as they are. Something on another level is named in a toast with a button that goes there.
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { House } from '../core/spec.ts';
import type { Editor } from './editor.ts';
import { wallLine } from './edits.ts';
import { diffHouse, type Altered, type Thing } from './history-diff.ts';
import { t, tn } from './i18n.ts';
import { wallPoly } from './overlay.ts';
import { boxRing, roofShapes } from './plan-roof.ts';
import { wallsNow } from './cutaway.ts';
import { floorObjects, siteObjects, type P, type PlanObject } from './selection-set.ts';

/** How long the marks stay, and the fading end of it (ms). */
export const SHOWN_MS = 1200;
const FADE_MS = 500;
/** A difference that was asked for stays longer: the view moves there first. */
const POINTED_MS = 4000;
/** With more changes than this only their number is said. */
export const MANY = 40;
const CHANGED = '#e8590c', GONE = '#c2255c';

interface Box { polys: P[][]; z0: number; z1: number }
interface Mark { level: string; ghost: boolean; src: string; box: Box }

/** Where a thing is, from the house it belongs to; null when it has no place to draw (a setting, a hidden object). */
function boxer(ed: Editor, raw: any, house: House) {
  const floors = new Map<number, Map<string, PlanObject>>();
  let garden: Map<string, PlanObject> | null = null;
  const byRef = (list: PlanObject[]) => new Map(list.map((o) => [o.ref, o]));
  // furniture, lamps, devices and garden things go by their uid, which the built house holds beside the src
  let ids: Map<string, string> | null = null;
  const uidOf = (src: string) => (ids ??= new Map([...house.floors.flatMap((f) => [...f.furniture, ...f.lamps, ...f.devices]),
    ...house.site.outdoor, ...(house.site.features ?? []), ...(house.site.ramps ?? [])].flatMap((x: any) => (x.src && x.uid ? [[x.src, x.uid]] : [])))).get(src);
  // the model's matrices and the way back to house coordinates, once for all the things
  let inverse: THREE.Matrix4 | null = null;
  const heights = (src: string, uid: string | undefined, z0: number, z1: number): { z0: number; z1: number } => {
    if (!inverse) { ed.vp.root.updateMatrixWorld(true); inverse = ed.vp.root.matrixWorld.clone().invert(); }
    const box = new THREE.Box3();
    for (const o of ed.vp.objectsWhere((x) => (uid ? x.uid === uid : x.src === src))) box.union(new THREE.Box3().setFromObject(o).applyMatrix4(inverse));
    return box.isEmpty() ? { z0, z1 } : { z0: box.min.z, z1: box.max.z };
  };
  return (thing: Thing): Box | null => {
    const uid = uidOf(thing.src);
    if (!ed.alternative && ed.states.hides(uid ?? thing.src)) return null;        // an alternative is shown whole (#388)
    if (thing.level === 'roof') {
      const i = /\[(\d+)\]$/.exec(thing.src)?.[1], shape = roofShapes(house)[Number(i ?? 0)];
      const z = house.floors.find((f) => f.id === house.roofLevel?.on) ?? house.floors.at(-1);
      return shape && z ? { polys: [boxRing(shape.outline) as P[]], z0: z.z + z.height, z1: z.z + z.height } : null;
    }
    if (thing.level === 'site') {
      garden ??= byRef(siteObjects(house));
      const o = uid ? garden.get(uid) : undefined, z = house.site.grade;
      return o ? { polys: o.polys, ...heights(thing.src, uid, z, z) } : null;
    }
    const fi = house.floors.findIndex((f) => f.id === thing.level), floor = house.floors[fi];
    if (!floor) return null;
    let objects = floors.get(fi);
    if (!objects) floors.set(fi, objects = byRef(floorObjects(raw, floor, fi)));
    const o = objects.get(uid ?? thing.src);
    const full = wallsNow(ed.vp).whole || ed.vp.mode === 'plan' ? floor.height : Math.min(floor.cut, floor.height);
    if (thing.list === 'walls') {
      const line = wallLine(thing.raw);
      const polys = o?.polys ?? (line ? [wallPoly(line[0], line[1], 0.2) as P[]] : null);
      const low = floor.walls.find((w) => w.src === thing.src)?.height ?? full;
      return polys ? { polys, z0: floor.z, z1: floor.z + Math.min(low, full) } : null;
    }
    if (!o) {                                                   // a socket or switch is not among the objects
      const q = thing.list === 'electrical' ? floor.electrical?.find((p) => p.src === thing.src) : undefined;
      if (!q) return null;
      const [x, y] = q.at, z = floor.z + Math.min(q.at[2], full);
      return { polys: [[[x - 0.1, y - 0.1], [x + 0.1, y - 0.1], [x + 0.1, y + 0.1], [x - 0.1, y + 0.1]]], z0: z, z1: z };
    }
    if (thing.list === 'openings') {
      const door = thing.raw?.type === 'door';
      const sill = door || thing.raw?.type === 'open' ? 0 : Number(thing.raw?.sill ?? floor.sill);
      const head = Number(thing.raw?.head ?? (door ? floor.door_height : floor.head));
      return { polys: o.polys, z0: floor.z + Math.min(sill, full), z1: floor.z + Math.min(head, full) };
    }
    if (thing.list === 'rooms' || thing.list === 'voids') return { polys: o.polys, z0: floor.z + 0.02, z1: floor.z + 0.02 };
    return { polys: o.polys, ...heights(thing.src, uid, floor.z + 0.02, floor.z + 0.02) };
  };
}

function lines(marks: Mark[], color: string, dash: number | null): THREE.Object3D[] {
  const points: number[] = [];
  for (const { box: { polys, z0, z1 } } of marks) for (const poly of polys) for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i]!, [bx, by] = poly[(i + 1) % poly.length]!;
    points.push(ax, ay, z0 + 0.01, bx, by, z0 + 0.01);
    if (z1 - z0 > 0.01) points.push(ax, ay, z1, bx, by, z1, ax, ay, z0, ax, ay, z1);
  }
  if (!points.length) return [];
  // a white edge under the line keeps it readable on dark and light materials
  return ([['#ffffff', 6], [color, 3]] as const).map(([c, linewidth]) => {
    const material = new LineMaterial({ color: c, linewidth, depthTest: false, depthWrite: false, transparent: true, toneMapped: false,
      ...(dash ? { dashed: true, dashSize: dash, gapSize: dash * 0.7 } : {}) });
    const line = new LineSegments2(new LineSegmentsGeometry().setPositions(points), material);
    if (dash) line.computeLineDistances();
    return line;
  });
}

export interface FlashHost {
  /** go to a level ('site', 'roof' or a floor's id) */
  goTo(level: string): void;
  /** a roof on another building than the roof level shows (#738): its level 'roof:<building>', else undefined */
  roofElsewhere(src: string): string | undefined;
  /** frame a box in house coordinates */
  frame(box: THREE.Box3): void;
}

export class HistoryFlash {
  /** what is drawn now (for tests and tools) */
  shown: { changed: string[]; ghosts: string[] } = { changed: [], ghosts: [] };
  /** how long finding and placing the last step's changes took (ms) */
  ms = 0;
  private pending: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private frameId = 0;
  private level = '';
  private session = 0;
  /** floor names by id, from both sides of the step: a floor may be gone */
  private names = new Map<string, string>();

  constructor(private ed: Editor, private host: FlashHost) {
    ed.onHistory = (before, after, oldHouse) => this.step(before, after, oldHouse);
    ed.on((what) => {
      if (what === 'doc' || this.session !== ed.session) this.clear();        // the next edit
      else if (what === 'model' && ed.ready) { const run = this.pending; this.pending = null; run?.(); }
    });
    window.addEventListener('pointerdown', () => this.clear(), true);
    const rendered = ed.vp.onRender;
    ed.vp.onRender = () => { rendered?.(); if (this.level && this.level !== this.here()) this.clear(); };
  }

  private here(): string {
    const vp = this.ed.vp;
    return vp.site ? 'site' : vp.roof ? 'roof' : vp.floors[vp.floor]?.id ?? '';
  }

  /** The Site level shows the roofs too. */
  private visible(level: string, src: string): boolean {
    const here = this.here();
    if (here === 'roof' && level === 'roof' && this.host.roofElsewhere(src) !== undefined) return false;
    return level === here || (here === 'site' && level === 'roof');
  }

  clear(): void {
    this.pending = null;
    if (this.timer) clearTimeout(this.timer);
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.timer = null;
    this.frameId = 0;
    if (!this.level) return;
    this.level = '';
    this.shown = { changed: [], ghosts: [] };
    this.ed.overlay.set('history-flash', null);
  }

  private step(before: any, after: any, oldHouse: () => House | null): void {
    this.clear();
    this.session = this.ed.session;
    const start = performance.now();
    this.names = new Map([before, after].flatMap((raw) => (raw.floors ?? []).map((f: any) => [String(f?.id), String(f?.name ?? f?.id)] as [string, string])));
    const changes = diffHouse(before, after);
    this.ms = performance.now() - start;
    if (!changes.length) return;
    if (changes.length > MANY) return this.ed.toast(tn(changes.length, '{n} object changed', '{n} objects changed'));
    // the ghosts are placed now, while the model and the house are still those from before
    let ghosts: Mark[] = [];
    if (changes.some((c) => c.kind === 'removed')) {
      const old = oldHouse();
      if (old) {
        const box = boxer(this.ed, before, old);
        ghosts = changes.flatMap((c) => {
          const at = c.kind === 'removed' ? box(c.before!) : null;
          return at ? [{ level: c.before!.level, ghost: true, src: c.before!.src, box: at }] : [];
        });
      }
    }
    this.ms = performance.now() - start;
    const place = (): Mark[] => {
      const house = this.ed.house;
      if (!house) return ghosts;
      const t0 = performance.now(), box = boxer(this.ed, this.ed.raw, house);
      const marks = changes.flatMap((c) => {
        const at = c.after ? box(c.after) : null;
        return at ? [{ level: c.after!.level, ghost: false, src: c.after!.src, box: at }] : [];
      });
      this.ms += performance.now() - t0;
      return [...marks, ...ghosts];
    };
    this.pending = () => this.draw(place().filter((m) => this.visible(m.level, m.src)));
    const elsewhere = changes.filter((c) => !this.visible((c.after ?? c.before)!.level, (c.after ?? c.before)!.src));
    if (elsewhere.length) this.say(elsewhere, place);
  }

  /** "Removed on Upper floor: Sofa", with a button that goes there. */
  private say(list: Altered[], place: () => Mark[]): void {
    const of = (c: Altered) => (c.after ?? c.before)!;
    const level = of(list[0]!).level, one = list.every((c) => of(c).level === level);
    const floor = level === 'site' ? t('Whole plot') : level === 'roof' ? t('Roof')
      : this.names.get(level) ?? level;
    const what = list.length > 1 ? tn(list.length, '{n} object', '{n} objects') : nameOf(of(list[0]!));
    const kinds = new Set(list.map((c) => c.kind)), kind = kinds.size === 1 ? list[0]!.kind : 'altered';
    const text = !one ? t('Changed on other floors: {what}', { what })
      : kind === 'added' ? t('Added on {floor}: {what}', { floor, what })
        : kind === 'removed' ? t('Removed on {floor}: {what}', { floor, what }) : t('Changed on {floor}: {what}', { floor, what });
    const there = level === 'site' || level === 'roof' || (this.ed.raw.floors ?? []).some((f: any) => String(f?.id) === level);
    const src = of(list[0]!).src;
    this.ed.toast(text, there ? { label: t('Show'), run: () => this.show(level, src, place) } : undefined);
  }

  private show(level: string, src: string, place: () => Mark[]): void {
    this.host.goTo((level === 'roof' && this.host.roofElsewhere(src)) || level);
    const run = () => {
      const marks = place().filter((m) => m.level === level);
      const box = new THREE.Box3();
      for (const { box: { polys, z0, z1 } } of marks) for (const [x, y] of polys.flat()) {
        box.expandByPoint(new THREE.Vector3(x, y, z0)).expandByPoint(new THREE.Vector3(x, y, z1));
      }
      if (!box.isEmpty()) this.host.frame(box.expandByVector(new THREE.Vector3(2, 2, 0)));
      this.draw(marks);
    };
    if (this.ed.ready) run(); else this.pending = run;
  }

  /** Go to one difference between two houses and mark it (#388): what the drawn house `is` has, outlined; what only the
   *  other (`was`) has, as a dashed ghost at its place. False: it has no place to show here. */
  point(c: Altered, was: { raw: any; house: House }, is: { raw: any; house: House }): boolean {
    this.clear();
    const thing = c.after ?? c.before!, side = c.after ? is : was, level = thing.level;
    if (level !== 'site' && level !== 'roof' && !this.ed.vp.floors.some((f) => f.id === level)) return false;
    this.host.goTo((level === 'roof' && this.host.roofElsewhere(thing.src)) || level);
    const at = boxer(this.ed, side.raw, side.house)(thing);
    if (!at) return false;
    const box = new THREE.Box3();
    for (const [x, y] of at.polys.flat()) box.expandByPoint(new THREE.Vector3(x, y, at.z0)).expandByPoint(new THREE.Vector3(x, y, at.z1));
    this.host.frame(box.expandByVector(new THREE.Vector3(2, 2, 0)));
    this.draw([{ level, ghost: !c.after, src: thing.src, box: at }], POINTED_MS);
    return true;
  }

  private draw(marks: Mark[], ms = SHOWN_MS): void {
    this.clear();
    const changed = marks.filter((m) => !m.ghost), ghosts = marks.filter((m) => m.ghost);
    const dash = 7 * this.ed.vp.metresPerPixel();
    const group = new THREE.Group();
    const drawn = [...lines(ghosts, GONE, dash), ...lines(changed, CHANGED, null)];
    if (!drawn.length) return;                 // add() with nothing is a console error
    group.add(...drawn);
    this.ed.overlay.set('history-flash', group);
    this.level = this.here();
    this.session = this.ed.session;
    this.shown = { changed: changed.map((m) => m.src), ghosts: ghosts.map((m) => m.src) };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.timer = setTimeout(() => this.clear(), ms);
      return;
    }
    const start = performance.now();
    const fade = () => {
      const age = performance.now() - start;
      if (age >= ms) return this.clear();
      const opacity = Math.min(1, (ms - age) / FADE_MS);
      let changedNow = false;
      group.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m && m.opacity !== opacity) { m.opacity = opacity; changedNow = true; }
      });
      if (changedNow) this.ed.vp.requestRender();
      this.frameId = requestAnimationFrame(fade);
    };
    this.frameId = requestAnimationFrame(fade);
  }
}

export function nameOf(thing: Thing): string {
  const raw = thing.raw ?? {};
  const name = raw.name ?? raw.door?.name;
  if (name) return String(name);
  switch (thing.list) {
    case 'walls': return t('Wall');
    case 'openings': return raw.type === 'door' ? t('Door') : raw.type === 'open' ? t('Opening') : t('Window');
    case 'rooms': return String(raw.key ?? t('Room'));
    case 'furniture': return t('Furniture');
    case 'lamps': return t('Lamp');
    case 'devices': case 'sensors': return t('Device');
    case 'electrical': return t('Electrical point');
    case 'stairs': return t('Stairs');
    case 'voids': return t('Floor opening');
    case 'chimneys': return t('Chimney');
    case 'roofs': return t('Roof');
    default: return tn(1, '{n} object', '{n} objects');
  }
}
