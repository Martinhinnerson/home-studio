import { DEVICE_KINDS, LAMP_KINDS, LINE_LAMPS, POINT_LAMPS } from '../core/edit-ops.ts';
import type { EditCommand } from './commands.ts';
import type { Selection } from './editor.ts';
import type { P } from './snap.ts';
import { deviceSymbols } from './plan-devices.ts';
import { coverageView } from './coverage-overlay.ts';
import { lightingView } from './lighting-overlay.ts';
import { placeGuideView } from './place-guide-panel.ts';
import { Tool } from './tool-base.ts';
import { t } from './i18n.ts';

export const DEVICE_LISTS = ['lamps', 'devices', 'motion', 'leaks', 'power'];
export const isDeviceSelection = (s: Selection) => s.path[0] === 'floors' && DEVICE_LISTS.includes(String(s.path[2]));

export class DevicesTool extends Tool {
  readonly name = 'devices';
  readonly hint = t('Click to place. In Plan, drag a lamp, device or sensor to move it. For string lights and strips, click both ends. Alt disables snapping.');
  private category = 'lamp';
  private kind = 'ceiling';
  private first: P | null = null;
  private grabbed: { id: string; offset: P } | null = null;

  options(el: HTMLElement): void {
    el.innerHTML = `<label>${t('Place')} <select aria-label="${t('Device category')}"><option value="lamp">${t('Lamp')}</option><option value="device">${t('Device')}</option><option value="motion">${t('Motion sensor')}</option><option value="leak">${t('Leak sensor')}</option><option value="power">${t('Power sensor')}</option></select></label><label>${t('Kind')} <select aria-label="${t('Placement kind')}"></select></label>`;
    const [category, kind] = el.querySelectorAll('select');
    const sync = () => {
      const kinds = this.category === 'lamp' ? LAMP_KINDS : this.category === 'device' ? DEVICE_KINDS : [];
      kind.replaceChildren(...kinds.map(k => new Option(t(k), k)));
      kind.parentElement!.hidden = !kinds.length;
      kind.value = kinds.some(k => k === this.kind) ? this.kind : kinds[0] ?? '';
      this.kind = kind.value;
    };
    category.value = this.category;
    category.onchange = () => { this.category = category.value; this.first = null; sync(); };
    kind.onchange = () => { this.kind = kind.value; this.first = null; };
    sync();
    const coverage = coverageView(this.ed);
    el.append(coverage.toggle(t('Show coverage')));
    coverage.setTool(true);
    const light = lightingView(this.ed);
    el.append(light.toggle(t('Show light levels')));
    light.setTool(true);
    el.append(this.guide.button());
  }

  /** Home Assistant's devices that are not on the plan yet (#420). */
  private get guide() {
    const view = placeGuideView(this.ed);
    view.commit = (cmds) => this.commit(cmds);
    return view;
  }
  activate(): void { super.activate(); this.guide.setTool(true); }

  hover(ev: PointerEvent): void {
    this.ov.track(ev);
    this.showSnap(this.snap(ev));
  }

  down(ev: PointerEvent): boolean {
    if (this.first || this.guide.armed) return false;
    const selection = this.ed.pickSelection(ev, { only: ['devices'] });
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
    const at = moved && this.snap(ev)?.p;
    if (grab && at) this.commit([{ op: 'move', id: grab.id, at: [at[0] + grab.offset[0], at[1] + grab.offset[1]] }]);
  }

  cancel(): void { this.grabbed = null; }
  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.guide.armed) { this.guide.stop(); return true; }
    if (e.key !== 'Escape' || !this.first) return false;
    this.first = null;
    this.ov.clearNote();
    return true;
  }
  deactivate(): void { this.cancel(); this.first = null; coverageView(this.ed).setTool(false); lightingView(this.ed).setTool(false); this.guide.setTool(false); super.deactivate(); }

  click(ev: PointerEvent): void {
    if (this.guide.armed) {
      const at = this.snap(ev)?.p;
      if (at) this.guide.place(at);
      return;
    }
    const selection = !this.first && this.ed.pickSelection(ev, { only: ['devices'] });
    if (selection && isDeviceSelection(selection)) { this.ed.select(selection); return; }
    const at = this.snap(ev)?.p;
    if (!at) return;
    const floor = this.floorId, kind = this.kind;
    let cmd: EditCommand;
    if (this.category === 'lamp') {
      if (LINE_LAMPS.includes(kind) && !this.first) {
        this.first = at;
        this.ov.note(kind === 'strip' ? t('Click the other end of the strip.') : t('Click the other end of the string lights.'), 'info');
        return;
      }
      cmd = { op: 'lamp.add', floor, kind, ...(POINT_LAMPS.includes(kind) ? { points: this.first ? [this.first, at] : [at] } : { at }) };
    } else if (this.category === 'device') cmd = { op: 'device.add', floor, kind, at };
    else cmd = { op: 'sensor.add', floor, kind: this.category as 'motion' | 'leak' | 'power', at };
    const id = this.commit([cmd])?.[0]?.id;
    if (id) {
      this.first = null;
      this.ed.select(this.ed.selectionFrom(cmd.op === 'sensor.add' ? { src: id } : { uid: id }));
    }
  }
}
