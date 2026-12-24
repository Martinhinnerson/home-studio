import { DEVICE_KINDS, LAMP_KINDS, LINE_LAMPS, POINT_LAMPS } from '../core/edit-ops.ts';
import { lampPairs, RESTING_LAMPS, restCommands, surfaceUnder } from '../core/ops/rest.ts';
import type { EditCommand } from './commands.ts';
import type { Selection } from './editor.ts';
import type { P } from './snap.ts';
import { deviceSymbols } from './plan-devices.ts';
import { coverageView } from './coverage-overlay.ts';
import { lightingView } from './lighting-overlay.ts';
import { placeGuideView } from './place-guide-panel.ts';
import { Tool } from './tool-base.ts';
import { POINT_TYPES } from '../core/electrical.ts';
import type { ElectricalPoint, ElectricalType } from '../core/spec.ts';
import { isPointSelection, pointOf, pointRef, typeName } from './electrical-view.ts';
import { noWall, PointPlacer } from './electrical-place.ts';
import { toggle } from './selection-actions.ts';
import { t } from './i18n.ts';

export const DEVICE_LISTS = ['lamps', 'devices', 'motion', 'leaks', 'power'];
export const isDeviceSelection = (s: Selection) => s.path[0] === 'floors' && DEVICE_LISTS.includes(String(s.path[2]));

export class DevicesTool extends Tool {
  readonly name = 'devices';
  readonly hint = t('Click to place. In Plan, drag what you placed to move it. For string lights and strips, click both ends. Alt disables snapping.');
  private category = 'lamp';
  private kind = 'ceiling';
  private first: P | null = null;
  private grabbed: { id: string; offset: P; point?: ElectricalPoint } | null = null;
  private readonly points = new PointPlacer(this.ed);

  options(el: HTMLElement): void {
    el.innerHTML = `<label>${t('Place')} <select aria-label="${t('Device category')}"><option value="lamp">${t('Lamp')}</option><option value="device">${t('Device')}</option><option value="motion">${t('Motion sensor')}</option><option value="leak">${t('Leak sensor')}</option><option value="power">${t('Power sensor')}</option><option value="electrical">${t('Electrical point')}</option></select></label><label>${t('Kind')} <select aria-label="${t('Placement kind')}"></select></label>`;
    const [category, kind] = el.querySelectorAll('select');
    const height = this.points.heightField(el);
    const sync = () => {
      for (const box of el.querySelectorAll('input[type=checkbox]')) box.closest('label')?.classList.toggle('phone-aside', this.category === 'electrical');
      height.sync(this.category === 'electrical');
      this.lend(this.category === 'electrical');
      if (this.category === 'electrical') {
        kind.replaceChildren(...POINT_TYPES.map(k => new Option(typeName(k), k)));
        kind.parentElement!.hidden = false;
        kind.value = this.points.type;
        return;
      }
      const kinds = this.category === 'lamp' ? LAMP_KINDS : this.category === 'device' ? DEVICE_KINDS : [];
      kind.replaceChildren(...kinds.map(k => new Option(k === 'listening' ? t('Listening place') : t(k), k)));
      kind.parentElement!.hidden = !kinds.length;
      kind.value = kinds.some(k => k === this.kind) ? this.kind : kinds[0] ?? '';
      this.kind = kind.value;
    };
    category.value = this.category;
    category.onchange = () => { this.category = category.value; this.first = null; sync(); };
    kind.onchange = () => {
      if (this.category === 'electrical') { this.points.type = kind.value as ElectricalType; height.sync(true, true); return; }
      this.kind = kind.value; this.first = null;
    };
    const coverage = coverageView(this.ed);
    el.append(coverage.toggle(t('Show coverage')));
    coverage.setTool(true);
    const light = lightingView(this.ed);
    el.append(light.toggle(t('Show light levels')));
    light.setTool(true);
    el.append(this.guide.button());
    sync();
  }

  private lend(on: boolean): void { this.ed.vp.lendLayer?.('electrical', on); }
  activate(): void { super.activate(); this.lend(this.category === 'electrical'); this.guide.setTool(true); }

  /** Where the pointer is, or the wall face a point would take. */
  private face(ev: PointerEvent, height = this.points.height) {
    const p = this.pointerPoint(ev);
    return p ? this.points.face(p, this.tolAt(p, 24), ev.altKey, height) : null;
  }

  private commitPoint(cmd: EditCommand): void {
    const change = this.commit([cmd])?.[0];
    const src = change?.place ?? (change?.id ? this.points.srcOf(String(change.id)) : undefined);
    if (src) this.ed.select(this.ed.selectionFrom({ src }));
  }

  /** Home Assistant's devices that are not on the plan yet (#420). */
  private get guide() {
    const view = placeGuideView(this.ed);
    view.commit = (cmds) => this.commit(cmds);
    return view;
  }

  hover(ev: PointerEvent): void {
    this.ov.track(ev);
    const grab = this.grabbed;
    if (this.guide.armed || (this.category !== 'electrical' && !grab?.point)) {
      const snapped = this.snap(ev), at = snapped?.p;
      this.showSnap(snapped);
      if (this.guide.armed) { this.guide.ghost(at ?? null, this.unsnapped(ev)); return this.ed.live(at ? this.guide.trial(at, this.unsnapped(ev)) : []); }
      if (grab) return at ? this.ed.live(this.moveCommands(grab, at)) : undefined;
      // the first end of a strip has nothing to show yet; over something already there a click selects that
      const ends = this.category === 'lamp' && LINE_LAMPS.includes(this.kind) && !this.first;
      return this.ed.live(at && !ends && !this.existing(ev) ? [this.command(at)] : []);
    }
    const face = this.face(ev, grab?.point?.height), ok = face && !face.why;
    this.showSnap(ok ? { p: face.at, kind: 'face' } : null);
    if (grab?.point) { if (ok) this.ed.live([this.pointMove(grab.point, face)]); return; }
    this.ed.live(ok && !this.existing(ev) ? [this.pointCommand(face)] : []);
  }

  private moveCommands(grab: { id: string; offset: P }, at: P): EditCommand[] {
    const to: P = [at[0] + grab.offset[0], at[1] + grab.offset[1]];
    const model = lampPairs(this.ed.raw).get(grab.id)?.itemId;           // a lamp drawn as a model: both
    return [{ op: 'move', id: grab.id, at: to }, ...(model ? [{ op: 'move' as const, id: model, at: to }] : []), ...restCommands(this.ed.raw, [{ id: grab.id, at: to }]) as unknown as EditCommand[]];
  }
  private pointMove(point: Parameters<typeof pointRef>[0], face: { wall: string; offset: number; side: unknown }): EditCommand {
    return { op: 'electrical.set', ...pointRef(point), wall: face.wall, offset: face.offset, side: face.side } as EditCommand;
  }

  down(ev: PointerEvent): boolean {
    if (this.first || this.guide.armed) return false;
    const selection = this.ed.pickSelection(ev, { only: ['devices', 'electrical'] });
    if (selection && isPointSelection(selection)) {
      const point = pointOf(this.ed.house, selection.src);
      if (!point || ev.shiftKey) return false;
      this.ed.select(selection);
      this.grabbed = { id: point.id, offset: [0, 0], point };
      return true;
    }
    if (!selection || !isDeviceSelection(selection)) return false;
    const id = selection.uid ?? selection.src;
    const floor = this.ed.house?.floors[this.vp.floor];
    const start = this.vp.floorPoint(ev);
    if (!id || !floor || !start) return false;
    const symbol = deviceSymbols(floor).find(s => (s.uid ?? s.src) === id);
    if (!symbol) return false;
    const count = symbol.points.length;
    const centre = symbol.points.reduce<P>((p, q) => [p[0] + q[0] / count, p[1] + q[1] / count], [0, 0]);
    this.ed.select(selection);
    this.grabbed = { id, offset: [centre[0] - start[0], centre[1] - start[1]] };
    return true;
  }

  drag(ev: PointerEvent): void { this.hover(ev); }

  up(ev: PointerEvent, moved: boolean): void {
    const grab = this.grabbed;
    this.grabbed = null;
    if (grab?.point) {
      this.ov.clear('snap');
      this.ed.overlay.set('tool-snap', null);
      const face = moved ? this.face(ev, grab.point.height) : null;
      if (moved && this.ed.states.isLocked(this.ed.selection!.path)) this.ov.note(t('This is locked. Unlock it to change it.'), 'error', 6000);
      else if (moved && (!face || face.why)) this.ov.note(face?.why ?? noWall(), 'error', 6000);
      else if (face) this.commitPoint(this.pointMove(grab.point, face));
      return;
    }
    const at = moved && this.snap(ev)?.p;
    if (grab && at) this.commit(this.moveCommands(grab, at));
  }

  cancel(): void { this.grabbed = null; }
  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.guide.armed) { this.guide.stop(); return true; }
    if (e.key !== 'Escape' || !this.first) return false;
    this.first = null;
    this.ov.clearNote();
    return true;
  }
  deactivate(): void { this.cancel(); this.first = null; this.lend(false); coverageView(this.ed).setTool(false); lightingView(this.ed).setTool(false); this.guide.setTool(false); super.deactivate(); }

  /** What a click at `at` adds. */
  private command(at: P): EditCommand {
    const floor = this.floorId, kind = this.kind;
    if (this.category === 'lamp') {
      const on = RESTING_LAMPS.includes(kind) ? surfaceUnder(this.ed.raw, this.ed.raw.floors.find((f: any) => String(f.id) === floor), at) : null;
      return { op: 'lamp.add', floor, kind, ...(on ? { z: on.top } : {}), ...(POINT_LAMPS.includes(kind) ? { points: this.first ? [this.first, at] : [at] } : { at }) } as EditCommand;
    }
    if (this.category === 'device') return { op: 'device.add', floor, kind, at } as EditCommand;
    return { op: 'sensor.add', floor, kind: this.category as 'motion' | 'leak' | 'power', at };
  }
  private pointCommand(face: { wall: string; offset: number; side: unknown }): EditCommand {
    return { op: 'electrical.add', wall: face.wall, type: this.points.type, offset: face.offset, side: face.side,
      ...(this.points.typed === null ? {} : { height: this.points.typed }) } as EditCommand;
  }
  /** What a press here takes instead of placing something. */
  private existing(ev: PointerEvent) {
    const s = this.first ? null : this.ed.pickSelection(ev, { only: ['devices', 'electrical'] });
    return s && (isPointSelection(s) || isDeviceSelection(s)) ? s : null;          // in 3D the pick may be the floor
  }

  click(ev: PointerEvent): void {
    if (this.guide.armed) {
      const at = this.snap(ev)?.p;
      if (at) this.guide.place(at, this.floorId, { pointed: true, unsnapped: this.unsnapped(ev) });
      return;
    }
    const selection = this.existing(ev);
    if (selection && isPointSelection(selection)) { if (ev.shiftKey) toggle(this.ed, selection); else this.ed.select(selection); return; }
    if (selection && isDeviceSelection(selection)) { this.ed.select(selection); return; }
    if (this.category === 'electrical') {
      this.ov.track(ev);
      const face = this.face(ev);
      if (!face || face.why) { this.ov.note(face?.why ?? noWall(), 'error', 6000); return; }
      this.commitPoint(this.pointCommand(face));
      return;
    }
    const at = this.snap(ev)?.p;
    if (!at) return;
    const kind = this.kind;
    if (this.category === 'lamp' && LINE_LAMPS.includes(kind) && !this.first) {
      this.first = at;
      this.ov.note(kind === 'strip' ? t('Click the other end of the strip.') : t('Click the other end of the string lights.'), 'info');
      return;
    }
    const cmd = this.command(at);
    const id = this.commit([cmd])?.[0]?.id;
    if (id && this.category === 'device' && kind === 'listening' && this.vp.mode !== 'plan') this.ov.note(t('A listening place is shown in Plan only, not in 3D.'), 'info');
    if (id) {
      this.first = null;
      this.ed.select(this.ed.selectionFrom(cmd.op === 'sensor.add' ? { src: id } : { uid: id }));
    }
  }
}
