// The inspector of a floor opening without a stair (#486): kind, guard, name and size. Every change is a
// void.set, one undo step.
import { fieldUnit, pairText } from '../core/display-units.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, textField } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { fmt } from './inspector.ts';
import { t } from './i18n.ts';
import { attachedRailingOf, makeRailingEditable } from './railing-actions.ts';

interface VoidUi {
  ed: Editor;
  add(title: string, ...rows: (HTMLElement | null | false)[]): void;
  row(label: string, ...controls: (Node | string)[]): HTMLElement;
  seg(options: [string, string][], current: string, pick: (k: string) => void): HTMLElement;
}

export function voidSections(ui: VoidUi, s: Selection, v: any): boolean {
  const { ed } = ui;
  const set = (fields: Record<string, unknown>) => editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'void.set', void: s.src!, ...fields } as unknown as EditCommand]); }));
  const kind = v.kind === 'hatch' ? 'hatch' : 'void';
  const guard = typeof v.guard === 'boolean' ? v.guard : kind === 'void';
  const name = textField<string>({ id: 'void-name', label: t('Name'), value: String(v.name ?? ''), placeholder: kind === 'hatch' ? t('Hatch') : t('Void'),
    parse: (text) => ({ ok: true, value: text.trim() }), commit: (x) => (x === String(v.name ?? '') ? undefined : set({ name: x || null })) });
  ui.add(t('Floor opening'),
    ui.row(t('Kind'), ui.seg([['void', t('Void')], ['hatch', t('Hatch')]], kind, (k) => set({ kind: k }))),
    ui.row(t('Guard'), ui.seg([['true', t('On')], ['false', t('Off')]], String(guard), (k) => set({ guard: k === 'true' }))),
    ui.row(t('Name'), ...name.nodes),
    guard ? editableRow(ui, s) : null);

  const metres = (id: string, label: string, value: number, commit: (n: number) => Record<string, unknown>, size = false) => {
    const f = numberField({ unit: 'm', id, label, value: fmt(value), required: true, ambiguousAbove: 1000, ...(size ? { min: 0.06 } : {}),
      commit: (n) => (n === null || n === value ? undefined : set(commit(n))) });
    const unit = document.createElement('span');
    unit.className = 'unit';
    unit.append(f.input, Object.assign(document.createElement('i'), { textContent: fieldUnit() }));
    const out = document.createDocumentFragment();
    out.append(unit, f.nodes.at(-1)!);
    return ui.row(label, out);
  };
  if (Array.isArray(v.rect)) {
    const [a, b, c, d] = v.rect.map(Number), x0 = Math.min(a, c), y0 = Math.min(b, d), w = Math.round(Math.abs(c - a) * 1000) / 1000, h = Math.round(Math.abs(d - b) * 1000) / 1000;
    ui.add(t('Size'),
      metres('void-width', t('Width'), w, (n) => ({ rect: [x0, y0, x0 + n, y0 + h] }), true),
      metres('void-depth', t('Depth'), h, (n) => ({ rect: [x0, y0, x0 + w, y0 + n] }), true));
    ui.add(t('Position'),
      metres('void-x', t('West edge'), x0, (n) => ({ rect: [n, y0, n + w, y0 + h] })),
      metres('void-y', t('South edge'), y0, (n) => ({ rect: [x0, n, x0 + w, n + h] })));
  } else if (Array.isArray(v.points)) {
    const xs = v.points.map((p: number[]) => Number(p[0])), ys = v.points.map((p: number[]) => Number(p[1]));
    ui.add(t('Size'), ui.row(t('Outline'), t('{n} corners', { n: v.points.length }) + ' · ' + pairText(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))));
  }
  return true;
}

/** #764: the guard as railings of their own, held at the floor, to drag, split and restyle. */
function editableRow(ui: VoidUi, s: Selection): HTMLElement | null {
  const from = attachedRailingOf(ui.ed, s);
  if (!from) return null;
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.makeEditable = '';
  b.textContent = t('Make railing editable');
  b.title = t('Turn this railing into railings of their own at the same place and height, to drag, split and change like walls (one undo step)');
  b.onclick = () => makeRailingEditable(ui.ed, from);
  return ui.row(t('Guard'), b);
}
