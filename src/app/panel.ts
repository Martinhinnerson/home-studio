// The properties panel: the selected entry's keys from the house file, editable in place (numbers,
// lists of numbers, materials as a picker of library ids and colours, true/false, text). With
// nothing selected: the current floor's settings, adding an item or a floor.

import YAML from 'yaml';
import { LIBRARY } from '../geom/materials.ts';
import type { Path } from './document.ts';
import type { Editor, Selection } from './editor.ts';
import { itemPlace, turnItem, wallLine } from './edits.ts';

const MATERIAL_KEYS = new Set(['material', 'floor', 'facade', 'plinth', 'frame', 'fabric', 'soft', 'metal', 'legs', 'bedding', 'gables', 'gutters', 'ground', 'roof']);
const TEXT_KEYS = new Set(['name', 'key', 'id', 'entity', 'area', 'label', 'type', 'kind', 'model', 'house', 'sensor', 'hinge', 'opens', 'up', 'ridge', 'low', 'out']);

export function materialIds(ed: Editor): string[] {
  return [...new Set([...Object.keys(ed.raw?.materials ?? {}), ...Object.keys(LIBRARY)])];
}

/** The colour a material reference shows as (for its swatch). */
export function swatchColor(ed: Editor, ref: string): string {
  if (/^#[0-9a-f]{6}$/i.test(ref)) return ref;
  const own = ed.raw?.materials?.[ref];
  if (own?.color) return own.color;
  const like = own?.like ?? ref;
  return LIBRARY[like]?.[1] ?? 'transparent';
}

export class Panel {
  constructor(private el: HTMLElement, private ed: Editor, private actions: { remove: () => void }) {
    ed.on((what) => { if (what !== 'status' && what !== 'model') this.render(); });
  }

  render(): void {
    const ed = this.ed;
    this.el.innerHTML = '';
    if (!ed.doc) return;
    const s = ed.selection;
    if (!s) return this.renderFloor();
    const value = ed.doc.get(s.path);
    const head = h('div');
    head.append(h('h3', {}, s.label), h('div', { class: 'sub' }, s.path.join(' › ')));
    this.el.append(head);
    if (s.kind === 'wall') this.wallInfo(value);
    if (value && typeof value === 'object' && !Array.isArray(value)) this.fields(this.el, s.path, value as Record<string, unknown>, s);
    else this.field(this.el, s.path, s.kind === 'wall' ? 'line' : String(s.path[s.path.length - 1]), value);
    const act = h('div', { class: 'actions' });
    if (s.kind === 'item' && s.uid && itemPlace(value)) {
      act.append(btn('Turn 90°', () => ed.edit((d) => turnItem(d, s.uid!, 90))), btn('Turn −90°', () => ed.edit((d) => turnItem(d, s.uid!, -90))));
    }
    if (s.kind === 'opening') act.append(btn('Select wall', () => ed.select(ed.selectionFrom({ src: s.wall }))));
    act.append(btn('Delete', () => this.actions.remove()));
    this.el.append(act);
    if (value && typeof value === 'object' && !Array.isArray(value)) this.addKey(s.path);
  }

  private wallInfo(value: unknown): void {
    const l = wallLine(value);
    if (!l) return;
    const len = Math.hypot(l[1][0] - l[0][0], l[1][1] - l[0][1]);
    this.el.append(h('div', { class: 'sub' }, `length ${len.toFixed(3)} m`));
    const ops = (value as any)?.openings;
    if (Array.isArray(ops) && ops.length) {
      const list = h('div', { class: 'list' });
      list.append(h('span', { class: 'sub' }, 'openings: '));
      ops.forEach((op: any, i: number) => list.append(btn(`${op?.door?.name ?? op?.type ?? 'window'} @ ${op?.offset ?? 0}`, () => this.ed.select(this.ed.openingSel(this.ed.selection!.src!, i)))));
      this.el.append(list);
    }
  }

  private fields(parent: HTMLElement, path: Path, obj: Record<string, unknown>, sel?: Selection): void {
    for (const [k, v] of Object.entries(obj)) {
      if (sel?.kind === 'wall' && k === 'openings') continue;
      this.field(parent, [...path, k], k, v);
    }
  }

  private set(path: Path, value: unknown): void {
    this.ed.edit((d) => d.set(path, value));
  }

  private field(parent: HTMLElement, path: Path, key: string, v: unknown): void {
    const row = h('div', { class: 'row' });
    const label = h('label', { title: path.join('.') }, key);
    const vals = h('div', { class: 'vals' });
    row.append(label, vals);
    const inFinish = path[path.length - 2] === 'finish';
    if (typeof v === 'number') {
      vals.append(num(v, (x) => this.set(path, x)));
    } else if (typeof v === 'boolean') {
      const c = h('input', { type: 'checkbox' }) as HTMLInputElement;
      c.checked = v;
      c.onchange = () => this.set(path, c.checked);
      vals.append(c);
    } else if (Array.isArray(v) && v.every((x) => typeof x === 'number')) {
      const cur = [...v];
      cur.forEach((x, i) => vals.append(num(x, (n) => { cur[i] = n; this.set(path, [...cur]); })));
    } else if (Array.isArray(v) && v.every((x) => Array.isArray(x) && x.every((y) => typeof y === 'number'))) {
      const fs = h('fieldset');
      fs.append(h('legend', {}, key));
      (v as number[][]).forEach((p, i) => {
        const r = h('div', { class: 'vals' });
        p.forEach((x, j) => r.append(num(x, (n) => this.set([...path, i, j], n))));
        fs.append(r);
      });
      parent.append(fs);
      return;
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      const fs = h('fieldset');
      fs.append(h('legend', {}, key));
      this.fields(fs, path, v as Record<string, unknown>);
      parent.append(fs);
      return;
    } else if (typeof v === 'string' && (MATERIAL_KEYS.has(key) || inFinish)) {
      vals.append(...this.materialInput(v, (m) => this.set(path, m)));
    } else if (typeof v === 'string' || v === null || v === undefined) {
      const t = h('input', { type: 'text', value: v == null ? '' : String(v), placeholder: v === null ? 'null' : '' }) as HTMLInputElement;
      t.onchange = () => this.set(path, TEXT_KEYS.has(key) ? t.value : parseScalar(t.value));
      vals.append(t);
    } else {
      const t = h('input', { type: 'text', value: YAML.stringify(v, { collectionStyle: 'flow' }).trim() }) as HTMLInputElement;
      t.onchange = () => { try { this.set(path, YAML.parse(t.value)); } catch (e) { this.ed.toast((e as Error).message); } };
      vals.append(t);
    }
    const x = btn('×', () => this.ed.edit((d) => d.remove(path)));
    x.title = `Remove ${key}`;
    x.style.padding = '1px 6px';
    vals.append(x);
    parent.append(row);
  }

  materialInput(value: string, set: (m: string) => void): HTMLElement[] {
    const sw = h('span', { class: 'swatch' });
    sw.style.background = swatchColor(this.ed, value);
    const t = h('input', { type: 'text', value, list: 'material-list', size: '10' }) as HTMLInputElement;
    t.onchange = () => set(t.value.trim());
    const c = h('input', { type: 'color', title: 'A colour' }) as HTMLInputElement;
    const col = swatchColor(this.ed, value);
    if (/^#[0-9a-f]{6}$/i.test(col)) c.value = col;
    c.onchange = () => set(c.value);
    return [sw, t, c];
  }

  private addKey(path: Path): void {
    const row = h('div', { class: 'row' });
    const k = h('input', { type: 'text', placeholder: 'key' }) as HTMLInputElement;
    const v = h('input', { type: 'text', placeholder: 'value (YAML)' }) as HTMLInputElement;
    const go = () => {
      if (!k.value.trim()) return;
      try { this.set([...path, k.value.trim()], YAML.parse(v.value)); } catch (e) { this.ed.toast((e as Error).message); }
    };
    v.onchange = go;
    const vals = h('div', { class: 'vals' });
    vals.append(v);
    row.append(k, vals);
    const fs = h('fieldset');
    fs.append(h('legend', {}, 'add a key'), row);
    this.el.append(fs);
  }

  private renderFloor(): void {
    const ed = this.ed;
    const fi = ed.floorIndex;
    const f = ed.raw?.floors?.[fi];
    this.el.append(h('h3', {}, String(ed.raw?.house ?? 'House')));
    if (ed.error) this.el.append(h('div', { class: 'err' }, ed.error));
    if (!f) return;
    this.el.append(h('div', { class: 'sub' }, `Floor: ${f.name ?? f.id} — nothing selected. Click something to select it.`));
    const fs = h('fieldset');
    fs.append(h('legend', {}, 'floor'));
    for (const [k, v] of Object.entries(f)) if (v === null || typeof v !== 'object') this.field(fs, ['floors', fi, k], k, v);
    this.el.append(fs);
    // add an item at the middle of the floor
    const add = h('fieldset');
    add.append(h('legend', {}, 'add an item'));
    const type = h('input', { type: 'text', placeholder: 'type (sofa, table, box …)', list: 'type-list' }) as HTMLInputElement;
    const box = ed.vp.modelBox();
    const at: [number, number] = [Math.round(((box.min.x + box.max.x) / 2) * 100) / 100, Math.round(((box.min.y + box.max.y) / 2) * 100) / 100];
    add.append(h('div', { class: 'vals' }, type, btn('Add', () => {
      const t = type.value.trim() || 'box';
      const n = (f.furniture ?? []).length;
      if (ed.edit((d) => d.insert(['floors', fi, 'furniture'], n, { type: t, at, name: `${t[0].toUpperCase()}${t.slice(1).replace(/_/g, ' ')} ${n + 1}` }))) {
        const sel = ed.doc!.get(['floors', fi, 'furniture', n]) as any;
        if (sel) ed.select({ kind: 'item', path: ['floors', fi, 'furniture', n], label: sel.name, uid: findUid(ed, ['floors', fi, 'furniture', n]) });
      }
    })));
    this.el.append(add);
    const act = h('div', { class: 'actions' });
    act.append(btn('Add a floor above', () => {
      const floors = ed.raw?.floors ?? [];
      const top = floors[floors.length - 1] ?? {};
      const ids = new Set(floors.map((x: any) => String(x.id)));
      let k = floors.length + 1;
      while (ids.has(`floor${k}`)) k++;
      const z = Math.round(((top.z ?? 0) + (top.height ?? ed.raw?.defaults?.height ?? 2.5) + 0.25) * 100) / 100;
      ed.edit((d) => d.insert(['floors'], floors.length, { id: `floor${k}`, name: `Floor ${k}`, z, walls: [], rooms: [] }));
    }));
    this.el.append(act);
  }
}

function findUid(ed: Editor, path: Path): string | undefined {
  // the uid normalize() gives the entry at path
  const p = path.join('/');
  const f = ed.doc!.house();
  for (const fl of f.floors) for (const it of [...fl.furniture, ...fl.devices, ...fl.lamps]) {
    try { if (ed.doc!.pathOf(it.src).join('/') === p) return it.uid; } catch { /* */ }
  }
  return undefined;
}

function parseScalar(s: string): unknown {
  if (s === '') return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s === 'true' || s === 'false') return s === 'true';
  return s;
}

export function h(tag: string, attrs: Record<string, string> = {}, ...kids: (string | Node)[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
}

function btn(text: string, fn: () => void): HTMLButtonElement {
  const b = h('button', {}, text) as HTMLButtonElement;
  b.onclick = fn;
  return b;
}

function num(v: number, set: (n: number) => void): HTMLInputElement {
  const i = h('input', { type: 'number', step: '0.01', value: String(v) }) as HTMLInputElement;
  i.onchange = () => { const n = parseFloat(i.value); if (Number.isFinite(n)) set(n); };
  return i;
}
