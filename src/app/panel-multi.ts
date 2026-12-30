// The inspector of several selected things (#216): only what they all have. A shared field shows "Mixed" when
// they differ, writes only that key to all of them as one undo step, and says where it is set. Fields that
// speak for one thing only (name, place, entity, file keys) are left to selecting it alone.
import { shareMaterial } from './panel-colours.ts';
import { openingShapeRow } from './opening-looks.ts';
import { showLength, fieldUnit } from '../core/display-units.ts';
import type { Inherited, Value } from '../core/inherit.ts';
import type { Path } from './document.ts';
import type { Editor, Selection } from './editor.ts';
import { leastSize, MIXED, numberField, type Field, type Refusal } from './controls.ts';
import { describe, fmt } from './inspector.ts';
import { lampLightSection } from './panel-lighting.ts';
import { circuitsSection } from './panel-electrical.ts';
import { isPointSelection } from './electrical-view.ts';
import { inGroup, type Group } from './panel-sections.ts';
import { sharedValue } from './shared-value.ts';
import { treeKindRow } from './panel-tree.ts';
import { underRow } from './stair-under.ts';
import { t } from './i18n.ts';

/** An object a shared property field reads and writes. */
export interface Target { path: Path; uid?: string; src?: string; info: Inherited }

export interface MultiUi {
  ed: Editor;
  row(label: string, ...controls: (Node | string)[]): HTMLElement;
  /** The selected things that all have the inheritable `key`; none when one has not. */
  targets(key: string): Target[];
  inheritNum(label: string, key: string, targets: Target[], o?: { unit?: string; id?: string; min?: number; max?: number }): HTMLElement | null;
  inheritMat(label: string, key: string, targets: Target[]): HTMLElement | null;
  inheritSize(targets: Target[]): HTMLElement | null;
  write(targets: Target[], key: string, value: unknown | ((t: Target) => unknown)): Refusal | undefined;
  mark(row: HTMLElement, label: string, key: string, targets: Target[], field: Field, inputs: Element[], id: string): void;
  materialInput(value: string, set: (m: string) => void): HTMLElement[];
  /** One row for each part they all have that takes a colour (#999). */
  colours(only?: string[]): HTMLElement[];
  /** Several outer walls' corner boards (#885). */
  corners(walls: { src?: string | null; v: any }[]): HTMLElement[];
}

export function multiSections(ui: MultiUi): HTMLElement[] {
  const ed = ui.ed, all = ed.selected;
  const values = all.map((s) => ed.doc!.get(s.path) as any);
  const out: HTMLElement[] = [];
  const add = (group: Group, ...rows: (HTMLElement | null)[]) => {
    const kids = rows.filter(Boolean) as HTMLElement[];
    if (!kids.length) return;
    const sec = document.createElement('div');
    sec.className = 'sec';
    sec.append(...kids);
    out.push(inGroup(sec, group));
  };
  const every = (test: (s: Selection, v: any) => boolean) => all.every((s, i) => !!values[i] && typeof values[i] === 'object' && test(s, values[i]));
  const walls = every((s) => s.kind === 'wall');
  const features = every((s) => s.path[0] === 'site' && s.path[1] === 'features');
  const furniture = every((s) => s.kind === 'item' && (s.path[2] === 'furniture' || (s.path[0] === 'site' && s.path[1] === 'outdoor')));
  const lamps = every((s) => s.path[2] === 'lamps');

  /** A key with no inherited value of its own: `shown` is what counts when it is not written. */
  const plain = (label: string, key: string, unit: 'm' | '°', shown: string, read: (v: any) => unknown = (v) => v[key]) => {
    const written = values.map(read), sum = sharedValue(written);
    const targets: Target[] = all.map((s, i) => ({ path: s.path, uid: s.uid ?? undefined, src: s.src,
      info: { set: written[i] !== undefined, value: (written[i] ?? shown) as Value, from: written[i] === undefined ? 'built-in' : 'here', back: { value: shown, from: 'built-in' } } }));
    const show = (v: unknown) => (typeof v !== 'number' ? '' : unit === '°' ? String(v) : fmt(v));
    const id = `multi-${key}`;
    const field = numberField({
      id, label: unit, unit, min: unit === 'm' ? leastSize(key) : undefined, value: sum.mixed ? MIXED : show(sum.value), placeholder: sum.set === 'none' ? shown : '',
      commit: (n) => {
        if (n !== null) return sum.set === 'all' && !sum.mixed && n === sum.value ? undefined : ui.write(targets, key, n);
        const set = targets.filter((x) => x.info.set);
        return set.length ? ui.write(set, key, null) : undefined;
      },
    });
    const box = document.createElement('span');
    box.className = 'unit';
    box.append(field.input, Object.assign(document.createElement('i'), { textContent: unit === 'm' ? fieldUnit() : unit }));
    const row = ui.row(label, box, field.nodes[field.nodes.length - 1]!);
    ui.mark(row, label, key, targets, field, [field.input], id);
    return row;
  };

  add('geometry', treeKindRow(ed, all, (l, ...c) => ui.row(l, ...c)));   // #782: several trees

  add('geometry', openingShapeRow(ed, all));              // #884: several windows and passages

  const shared = (label: string, key: string) => ui.inheritNum(label, key, ui.targets(key));
  add('geometry',
    shared(t('Thickness'), 'thickness'),
    walls && every((_, v) => !!v.outer) ? plain(t('Top'), 'top', 'm', t('next floor')) : null,
    walls && every((_, v) => !v.outer) ? plain(t('Height'), 'height', 'm', t('Full height')) : null,   // #888
    shared(t('Width'), 'width'), shared(t('Sill'), 'sill'), shared(t('Leaf height'), 'door.height'), shared(t('Head'), 'head'),
    lamps ? shared(t('Height'), 'z') : null,
    ui.inheritSize(ui.targets('size')) ?? (furniture && every((_, v) => Array.isArray(v.size) && v.size.length >= 3) ? sizeRow(ui, values) : null),
    features ? plain(t('Height'), 'height', 'm', t('the type\'s own')) : null,
    furniture && every((_, v) => Array.isArray(v.at)) ? plain(t('Turned'), 'rot', '°', '0') : null);
  add('appearance',
    ...(walls ? [ui.inheritMat(t('Material'), 'material', ui.targets('material')), ...ui.colours(['plinth'])] : lamps ? [] : shareMaterial(ed, all) ? [ui.inheritMat(t('Material'), 'material', ui.targets('material'))] : ui.colours()),
    ui.inheritMat(t('Façade'), 'facade', ui.targets('facade')),
    ...(walls ? ui.corners(all.map((s, i) => ({ src: s.src, v: values[i] }))) : []),
    ui.inheritMat(t('Floor|surface'), 'floor', ui.targets('floor')),
    ui.inheritMat(t('Ceiling|surface'), 'ceiling', ui.targets('ceiling')));
  add('appearance', underRow(ed, all, (l, ...c) => ui.row(l, ...c)));   // #893: several stairs
  if (lamps) {
    const sec = lampLightSection(ed, values[all.indexOf(ed.selection!)] ?? values[0], () => {},
      (label, key, unit, min, max) => ui.inheritNum(label, key, ui.targets(key), { unit, id: `lamp-${key}`, min, max }));
    for (const row of sec.querySelectorAll(':scope > :not(h4):not([data-inherit])')) row.remove();     // those speak for one lamp
    if (sec.querySelector('[data-inherit]')) out.push(inGroup(sec, 'appearance'));
  }

  // sockets and switches are put on a circuit several at a time (#435)
  const circuits = all.some((s) => isPointSelection(s)) ? circuitsSection(ed) : null;
  if (circuits) out.push(inGroup(circuits, 'relationships'));

  const list = document.createElement('div');
  list.className = 'oplist multi-list';
  all.forEach((s, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    const said = describe(ed, s);
    b.textContent = [said.title, said.where].filter(Boolean).join(' · ');
    b.onclick = () => ed.select(s);
    list.append(b);
  });
  const sec = document.createElement('div');
  sec.className = 'sec';
  sec.append(list);
  out.push(inGroup(sec, 'relationships'));
  return out;
}

/** Width, depth and height of things that state their own size. */
function sizeRow(ui: MultiUi, values: any[]): HTMLElement {
  const targets: Target[] = ui.ed.selected.map((s, i) => ({ path: s.path, uid: s.uid ?? undefined, src: s.src,
    info: { set: true, value: values[i].size.map(Number), from: 'here', back: { value: null, from: 'built-in' } } }));
  const nodes: Node[] = [];
  ['w', 'd', 'h'].forEach((part, i) => {
    const sum = sharedValue(values.map((v) => Number(v.size[i])));
    const field = numberField({
      id: `multi-size-${i}`, label: part, unit: 'm', min: leastSize(i, 'size'), value: sum.mixed ? MIXED : fmt(sum.value as number), required: true,
      commit: (n) => (n === null || (!sum.mixed && n === sum.value) ? undefined
        : ui.write(targets, 'size', (to: Target) => (to.info.value as number[]).map((x, k) => (k === i ? n : x)))),
    });
    const box = document.createElement('span');
    box.className = 'unit';
    box.append(field.input, Object.assign(document.createElement('i'), { textContent: part }));
    nodes.push(box, field.nodes[field.nodes.length - 1]!);
  });
  return ui.row(t('W × D × H'), ...nodes);
}
