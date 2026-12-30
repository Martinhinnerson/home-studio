// Solar panels in the Roof tool (#878): with "+ Solar panels" chosen the slope under the pointer shows where a group
// would lie, a click puts it there, Enter puts one where there is most sun, Escape stops. And the group's fields in
// Properties. The commands are solar.add, solar.set and solar.remove.
import { areaText, pairText } from '../core/display-units.ts';
import { PEAK_W, SOLAR_PANEL, solarSize, solarSum } from '../core/solar-panels.ts';
import { roofIndexOfSrc, roofRef } from '../core/roof-level.ts';
import type { House, Roof } from '../core/spec.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { ACCENT, DRAW, polyline } from './overlay.ts';
import { solarPick } from './solar-pick.ts';
import { solarSpot, type SolarSpot } from './solar-spot.ts';
import { toolOverlay } from './tool-overlay.ts';

type P3 = [number, number, number];

/** "8 · 15.6 m²" for a list of groups. */
export const solarText = (list: Parameters<typeof solarSum>[0]): string => { const { count, area } = solarSum(list); return `${count} · ${areaText(area)}`; };

/** Go to the roof level and place some; the panel's button and the command box. */
export function startSolar(ed: Editor): void {
  if (ed.alternative) return void ed.lookOnly();
  (document.activeElement as HTMLElement | null)?.blur?.();      // Enter is for the drawing now, not for the button
  solarPick.open();
}

/** The placing itself, held by the Roof tool. `here`: the roofs that can be changed now, the topmost first. */
export class SolarPlacer {
  on = false;
  constructor(private readonly ed: Editor, private readonly house: () => House | null, private readonly here: () => number[], private readonly commit: (cmds: EditCommand[]) => Record<string, any>[] | null) {}
  private get ov() { return toolOverlay(this.ed.vp); }
  get step(): string { return t('Click a roof slope, or press Enter for the sunniest'); }

  start(): void { this.on = true; this.ed.vp.requestRender(); }
  stop(): void { this.on = false; this.clear(); }

  private spot(ev: PointerEvent): SolarSpot | 'none' | 'full' {
    const h = this.house(), vp = this.ed.vp, here = this.here();
    if (!h) return 'none';
    if (vp.mode !== 'plan') {
      const hit = vp.pick(ev, (x) => roofIndexOfSrc(String(x.src ?? '')) !== null), i = hit && h.site.roofs.findIndex((r) => String(hit.extras.src).startsWith(r.src));
      return hit && here.includes(i!) ? solarSpot(h, i!, [hit.point[0], hit.point[1]]) : 'none';
    }
    const p = vp.floorPoint(ev);
    for (const i of p ? here : []) { const s = solarSpot(h, i, p!); if (s !== 'none') return s; }
    return 'none';
  }

  hover(ev: PointerEvent): void {
    const s = this.spot(ev), vp = this.ed.vp;
    if (typeof s === 'string') {
      this.clear();
      const p = s === 'full' ? vp.floorPoint(ev) : null;
      if (p) this.ov.tag('solar', t('There is no room for solar panels on this slope'), [p[0], p[1], vp.floorZ() + 0.05], 'warning');
      return;
    }
    const pts = s.corners.map(([x, y, z]) => [x, y, vp.mode === 'plan' ? vp.floorZ() + 0.05 : z] as P3);
    this.ov.set('solar-ghost', polyline(pts, DRAW, true));
    this.ov.tag('solar', `${t('Solar panels')} · ${s.roof.name} · ${s.panels.rows} × ${s.panels.columns}`, pts[2]!, 'plain');
  }

  click(ev: PointerEvent): void {
    const s = this.spot(ev);
    if (s === 'none') return void this.ov.note(t('Click a sloping roof. A flat roof takes no solar panels.'), 'warning', 4000);
    if (s === 'full') return void this.ov.note(t('There is no room for solar panels on this slope'), 'warning', 4000);
    this.place(s.cmd);
  }

  /** Enter: on the selected roof, else the first that takes them. */
  auto(selected: number | null): void {
    const h = this.house();
    if (!h) return;
    for (const i of selected !== null ? [selected] : this.here()) if (this.ed.doc && this.place({ op: 'solar.add', roof: roofRef(h, i) } as EditCommand, selected === null)) return;
    if (selected === null) this.ov.note(t('There is no room for solar panels on the roofs here'), 'warning', 4000);
  }

  private place(cmd: EditCommand, quiet = false): boolean {
    const id = this.commit([cmd])?.[0]?.id;
    if (typeof id !== 'string') { if (!quiet) this.ov.note(this.ed.refusal || t('There is no room for solar panels on this slope'), 'warning', 5000); return false; }
    this.stop();
    this.ed.select(this.ed.selectionFrom({ src: id }));
    this.ov.note(t('Solar panels added. Drag them along the slope; Properties has their rows and columns.'), 'info', 5000);
    return true;
  }

  private clear(): void { this.ov.set('solar-ghost', null); this.ov.tag('solar', null); }
}

export interface SolarUi {
  choose: (label: string, values: [string, string][], value: string, onSet: (v: string) => void) => HTMLElement;
  metres: (label: string, value: number | null | undefined, onSet: (v: number | null) => void) => HTMLElement;
  /** the slopes there are, named */
  slopes: [string, string][];
  row: (label: string, control: HTMLElement) => HTMLElement;
  entity: (row: HTMLElement) => HTMLElement;
  run: (cmd: Record<string, unknown>) => boolean;
}

/** One group's fields in Properties. */
export function solarSection(ed: Editor, h: House, i: number, k: number, ui: SolarUi): HTMLElement[] {
  const roof = h.site.roofs[i]!, p = roof.solar?.[k];
  if (!p) return [];
  const ref = `${roofRef(h, i)}.solar[${k}]`, { width, height } = solarSize(p), [short, long] = p.panel ?? SOLAR_PANEL;
  const set = (f: Record<string, unknown>) => { if (!ui.run({ op: 'solar.set', solar: ref, ...f })) ed.toast(ed.refusal); };
  const el = (tag: string, attrs: Record<string, string>, ...kids: (string | Node)[]) => { const e = document.createElement(tag); for (const [a, v] of Object.entries(attrs)) e.setAttribute(a, v); e.append(...kids); return e; };
  const ro = (id: string, text: string) => el('span', { class: 'ro', 'data-solar': id }, text);
  const count = (label: string, key: 'rows' | 'columns') => {
    const f = el('input', { type: 'number', min: '1', max: '30', step: '1', 'aria-label': label, value: String(p[key]) }) as HTMLInputElement;
    f.onchange = () => { const v = Number(f.value); if (Number.isInteger(v) && v >= 1 && v <= 30) set({ [key]: v }); else { f.value = String(p[key]); ed.toast(t('Give a whole number from 1 to 30')); } };
    return ui.row(label, f);
  };
  const entity = el('input', { type: 'text', 'aria-label': t('Entity'), placeholder: 'sensor.…', value: p.entity ?? '' }) as HTMLInputElement;
  entity.onchange = () => set({ entity: entity.value.trim() || null });
  const watts = el('input', { type: 'number', min: String(PEAK_W[0]), max: String(PEAK_W[1]), step: '5', 'data-solar': 'peak', 'aria-label': t('Watts a panel'), placeholder: t('from its size'), value: p.peak_w ? String(p.peak_w) : '' }) as HTMLInputElement;
  watts.onchange = () => set({ peak_w: watts.value.trim() ? Number(watts.value) : null });
  return [el('div', { class: 'sec' }, el('h4', {}, t('Solar panels · {name}', { name: roof.name })),
    count(t('Rows'), 'rows'),
    count(t('Columns'), 'columns'),
    ui.choose(t('Laid'), [['portrait', t('upright|panels')], ['landscape', t('lying down|panels')]], p.lay, (v) => set({ lay: v })),
    ui.row(t('Panels'), ro('sum', solarText([p]))),
    ui.row(t('Covers'), ro('covers', pairText(width, height))),
    ui.choose(t('Slope'), ui.slopes, p.side, (v) => set({ side: v })),
    ui.metres(t('Middle at'), p.at, (v) => v !== null && set({ at: v })),
    ui.metres(t('Up the slope'), p.up, (v) => v !== null && set({ up: v })),
    ui.metres(t('Panel width'), short, (v) => set({ panel: v === null ? null : [v, long] })),
    ui.metres(t('Panel length'), long, (v) => set({ panel: v === null ? null : [short, v] })),
    ui.row(t('Watts a panel'), watts),
    ui.entity(ui.row(t('Entity'), entity)))];
}

/** The roof's own row and button. */
export const solarRow = (roof: Roof): string => (roof.solar?.length ? solarText(roof.solar) : '0');
