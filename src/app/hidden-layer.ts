// The "In the walls" layer (#268): off by default, over the plan and the 3D view (a wall's front view draws its own,
// hidden-front.ts). This holds what its parts share: whether it is on, which run is selected, what a new run will be,
// the run commands (each one undo step) and what the private records file says about a run.
import { documentHouse } from './electrical-view.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { hiddenIds, type HiddenKind, type HiddenRun } from '../core/hidden.ts';
import type { House } from '../core/spec.ts';
import { legendMarkup, runShapes, shapesMarkup, type P2, type P3 } from './hidden-draw.ts';
import type { ObjectRecord, Records } from '../core/records.ts';
import { recordsFor } from './records-store.ts';
import { t } from './i18n.ts';

export type Sure = 'measured' | 'guessed' | 'unmarked';
export interface Settings { kind: HiddenKind; where: 'floor' | 'height' | 'ceiling'; height: number | null; depth: number | null; size: number | null; sure: Sure }

const instances = new WeakMap<Editor, HiddenLayer>();
export const hiddenLayer = (ed: Editor): HiddenLayer | undefined => instances.get(ed);

/** The marks a new run or a changed one gets for how sure it is: only quantities it has a value for. */
export function marksFor(sure: Sure, has: { depth: boolean; size: boolean }): { confirmed: string[] | null; guessed: string[] | null } {
  const list = ['position', ...(has.depth ? ['depth'] : []), ...(has.size ? ['size'] : [])];
  return { confirmed: sure === 'measured' ? list : null, guessed: sure === 'guessed' ? list : null };
}
export const sureOf = (run: HiddenRun): Sure => (run.confirmed?.includes('position') ? 'measured' : run.guessed?.includes('position') ? 'guessed' : 'unmarked');

export class HiddenLayer {
  on = false;
  selected: string | null = null;
  /** Ticked by the user: the next changes may move what was measured. */
  unlock = false;
  settings: Settings = { kind: 'wire', where: 'floor', height: null, depth: null, size: null, sure: 'guessed' };
  /** What the plan tool draws over the runs (a draft, handles); in screen units. */
  extra: (() => string) | null = null;
  private listeners = new Set<() => void>();
  private cache: { house: House | null } | null = null;
  private records: { source: unknown; all: Records | null; where: string } | null = null;
  private svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private legend = document.createElement('div');
  private box = document.createElement('input');
  private setting = document.createElement('input');
  private markup = '';
  private keys = '';
  private session = -1;
  private picked: string | null = null;

  constructor(readonly ed: Editor) {
    instances.set(ed, this);
    const vp = ed.vp;
    this.svg.id = 'plan-walls';
    vp.renderer.domElement.after(this.svg);
    this.legend.id = 'walls-legend';
    this.legend.hidden = true;
    vp.el.append(this.legend);
    this.box.type = this.setting.type = 'checkbox';
    this.box.dataset.layer = 'walls-hidden';
    this.setting.id = 'walls-hidden-setting';
    this.box.setAttribute('aria-label', t('Show {layer}', { layer: t('In the walls') }));
    this.box.onchange = () => this.set(this.box.checked);
    this.setting.onchange = () => this.set(this.setting.checked);
    // the plan's layer list is not there in 3D: the settings menu is
    const row = document.createElement('label');
    row.className = 'r';
    row.append(this.setting, ' ' + t('Show what is in the walls'));
    const head = document.createElement('div');        // its own heading: added last, it would read as Side panel (#753)
    head.className = 'head';
    head.textContent = t('Show');
    document.querySelector('#settings-menu')?.append(head, row);
    ed.on((what) => {
      // another thing of the house taken: let go of the run (the same one is also told after every edit)
      if (what === 'selection') { const now = ed.selection?.src ?? null; if (now && now !== this.picked) this.select(null); this.picked = now; }
      if (what !== 'doc' && what !== 'model') return;
      this.cache = null;
      if (ed.session !== this.session) { this.session = ed.session; this.records = null; this.unlock = false; this.selected = null; this.set(false); }
      if (this.selected && !this.run(this.selected)) this.select(null);
      this.changed();
    });
    const before = vp.onRender;
    vp.onRender = () => { before?.(); this.render(); };
  }

  /** The house as the file says now. */
  house(): House | null {
    this.cache ??= { house: this.ed.doc ? documentHouse(this.ed) : null };
    return this.cache.house;
  }
  run(id: string): { run: HiddenRun; floor: number } | null {
    const floors = this.house()?.floors ?? [];
    for (let i = 0; i < floors.length; i++) {
      const run = floors[i]!.hidden?.find((r) => r.id === id);
      if (run) return { run, floor: i };
    }
    return null;
  }

  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed(): void {
    this.box.checked = this.setting.checked = this.on;
    for (const fn of [...this.listeners]) fn();
    this.ed.vp.requestRender();
  }
  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    if (!on) this.selected = null;
    this.changed();
  }
  select(id: string | null): void {
    if (id === this.selected) return;
    this.selected = id;
    this.unlock = false;
    this.changed();
  }
  layerRow(): HTMLElement[] {
    const name = document.createElement('span');
    name.textContent = t('In the walls');
    this.box.checked = this.on;
    return [name, this.box, document.createElement('span')];
  }

  /** Run commands on runs as one undo step; `id` names the run that may be unlocked. The changes, or null. */
  commit(cmds: EditCommand[], id?: string): Record<string, any>[] | null {
    const all: EditCommand[] = this.unlock && id ? [{ op: 'unlock', quantities: [`${id}:all`] } as unknown as EditCommand, ...cmds] : cmds;
    let changes: Record<string, any>[] | null = null;
    const ok = this.ed.edit((d) => { changes = applyCommands(d, all) as Record<string, any>[]; });
    if (!ok) return null;
    this.cache = null;
    this.changed();
    return changes;
  }
  remove(id: string): void {
    if (this.commit([{ op: 'hidden.delete', id } as EditCommand])) this.select(null);
  }

  /** What the private file holds on a run (read once per house); null while it is being read or there is none. */
  record(id: string): { record: ObjectRecord; where: string } | null {
    const source = this.ed.source;
    if (!source) return null;
    if (this.records?.source !== source) {
      const mine = this.records = { source, all: null as Records | null, where: '' };
      void recordsFor(source).then(async (r) => {
        if (!r || !('store' in r)) return;
        mine.all = await r.store.load();
        mine.where = r.store.where;
        this.changed();
      }).catch(() => { /* the House tab says why the private file cannot be read */ });
    }
    const all = this.records.all;
    return all && Object.hasOwn(all, id) ? { record: all[id]!, where: this.records.where } : null;
  }

  /** A house point on screen; null when it is behind the camera. */
  project = (p: P3): P2 | null => {
    const vp = this.ed.vp;
    if (vp.mode !== 'plan') {
      const e = vp.camera.matrixWorld.elements;        // the camera looks along -z of its own
      if ((p[0] - e[12]!) * -e[8]! + (p[2] - e[13]!) * -e[9]! + (-p[1] - e[14]!) * -e[10]! < 0.1) return null;
    }
    return vp.toScreen(p);
  };

  /** On screen now: on, over a floor (not the site, the roof or a film), and no front view over it. */
  get visible(): boolean {
    const vp = this.ed.vp;
    return this.on && !!this.ed.doc && !this.ed.alternative && !vp.site && !vp.roof && !vp.filming && !document.getElementById('section-view');
  }

  render(): void {
    const house = this.visible ? this.house() : null, fi = this.ed.vp.floor;
    let markup = '';
    if (house?.floors[fi]) {
      const shapes = runShapes(house, this.ed.raw, fi);
      markup = shapesMarkup(shapes, this.project, { selected: this.selected }) + (this.extra?.() ?? '');
      const keys = shapes.map((s) => s.kind).join(',');
      if (keys !== this.keys || this.legend.hidden) this.legend.innerHTML = legendMarkup(shapes.map((s) => s.kind));
      this.keys = keys;
    }
    this.legend.hidden = !house?.floors[fi];
    if (markup !== this.markup) this.svg.innerHTML = this.markup = markup;
  }

  /** The runs that have something in the private file, for the House tab. */
  noted(records: Records): { id: string; kind: HiddenKind; photos: number; receipts: number }[] {
    const ids = new Set(hiddenIds(this.ed.raw));
    return Object.entries(records).filter(([id]) => ids.has(id)).flatMap(([id, r]) => {
      const hit = this.run(id);
      return hit ? [{ id, kind: hit.run.kind, photos: r.photos?.length ?? 0, receipts: r.receipts?.length ?? 0 }] : [];
    });
  }
}
