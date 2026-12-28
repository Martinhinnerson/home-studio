// The inspector of a solid block (#223): name, height and material, and its recesses and holes with their
// face, size, position and depth. Every change is one command, one undo step.
import { fieldUnit, pairText } from '../core/display-units.ts';
import { blockOutline } from '../core/ops/block.ts';
import { cutVolumes, sideFace, sideIndex, type BlockSide, type CutSpec } from '../geom/block-solid.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, textField } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { fmt } from './inspector.ts';
import { t } from './i18n.ts';
import { oneChimneyButton } from './panel-chimney.ts';
import { inGroup } from './panel-sections.ts';
import { plainRefusal } from './refusals.ts';

interface BlockUi {
  ed: Editor;
  add(title: string, ...rows: (HTMLElement | null | false)[]): void;
  row(label: string, ...controls: (Node | string)[]): HTMLElement;
  material(): HTMLElement;
}
type Outline = ReturnType<typeof blockOutline>;

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** What a side is called: the way it faces when it faces one, else its number. */
export function faceName(outline: Outline, side: BlockSide | 'top'): string {
  if (side === 'top') return t('Top face');
  const named: Record<string, string> = { n: t('North side'), s: t('South side'), e: t('East side'), w: t('West side') };
  if (typeof side === 'string') return named[side]!;
  const n = sideFace(outline, side).n;
  const dir = n[1] > 0.999 ? 'n' : n[1] < -0.999 ? 's' : n[0] > 0.999 ? 'e' : n[0] < -0.999 ? 'w' : null;
  const same = dir && outline.filter((_, i) => { const m = sideFace(outline, i).n; return Math.hypot(m[0] - n[0], m[1] - n[1]) < 1e-3; }).length === 1;
  return same ? named[dir]! : t('Side {n}', { n: side + 1 });
}

/** A new cut where there is room for it: on a side facing south first, then the others and the top (or only on
 *  the faces given), in the middle or off it; null when none has room. */
export function freeCut(outline: Outline, height: number, cuts: readonly CutSpec[], hole: boolean, viewCut: number, on?: (BlockSide | 'top')[]): CutSpec | null {
  const order = on ?? [...outline.map((_, i) => i).sort((a, b) => sideFace(outline, a).n[1] - sideFace(outline, b).n[1]), 'top' as const];
  for (const [w, h] of [[0.6, 0.6], [0.4, 0.4], [0.2, 0.2], [0.05, 0.05]]) {
    for (const side of order) {
      const i = side === 'top' ? 0 : sideIndex(outline, side);
      if (typeof i === 'string') continue;
      const f = sideFace(outline, i);
      const size: [number, number] = [r3(Math.min(w!, f.len * 0.6)), r3(Math.min(h!, side === 'top' ? f.len : height * 0.6))];
      // across the floor view's cut where the face reaches it, so that the plan shows it
      const up = side === 'top' ? 0.1 : r3(Math.max(0, Math.min(height - size[1], viewCut - size[1] / 2)));
      for (const k of [0.5, 0.15, 0.85]) {
        const at: [number, number] = [r3((f.len - size[0]) * k), up];
        for (const depth of hole ? [null] : [0.15, 0.05, 0.02]) {
          const c: CutSpec = hole ? { side, at, size, hole: true } : { side, at, size, depth };
          if (Array.isArray(cutVolumes(outline, height, [...cuts, c]))) return c;
        }
      }
    }
  }
  return null;
}

export function blockSections(ui: BlockUi, s: Selection, v: any): boolean {
  const { ed } = ui;
  const floor = ed.house?.floors[Number(s.path[1])];
  if (!floor || (!v.rect && !v.points)) return false;
  const outline = blockOutline(v), height = Number(v.height ?? floor.height), cuts: CutSpec[] = Array.isArray(v.cuts) ? v.cuts : [];
  const run = (op: string, fields: Record<string, unknown>) => {
    const refusal = editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op, block: s.src!, ...fields } as unknown as EditCommand]); }));
    return typeof refusal === 'string' ? plainRefusal(refusal) : refusal;
  };
  const metres = (id: string, label: string, value: number | null, commit: (n: number) => string | undefined | object, placeholder = '') => {
    const f = numberField({ unit: 'm', id, label, value: value === null ? null : fmt(value), placeholder, ambiguousAbove: 1000,
      commit: (n) => (n === null || n === value ? undefined : commit(n) as ReturnType<typeof editRefusal>) });
    const unit = document.createElement('span');
    unit.className = 'unit';
    unit.append(f.input, Object.assign(document.createElement('i'), { textContent: fieldUnit() }));
    const out = document.createDocumentFragment();
    out.append(unit, f.nodes.at(-1)!);
    return ui.row(label, out);
  };

  const name = textField<string>({ id: 'block-name', label: t('Name'), value: String(v.name ?? ''), placeholder: t('Solid block'),
    parse: (text) => ({ ok: true, value: text.trim() }), commit: (x) => (x === String(v.name ?? '') ? undefined : run('block.set', { name: x || null })) });
  const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
  ui.add(t('Solid block'),
    ui.row(t('Name'), ...name.nodes),
    metres('block-height', t('Height'), v.height ?? null, (n) => run('block.set', { height: n }), fmt(floor.height)),
    ui.row(t('Outline'), t('{n} corners', { n: outline.length }) + ' · ' + pairText(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))),
    inGroup(ui.material(), 'appearance'));

  cuts.forEach((c, k) => {
    const id = `cut-${k}`, hole = c.hole === true, top = c.side === 'top';
    const set = (fields: Record<string, unknown>) => run('block.cut.set', { cut: k, ...fields });
    const face = document.createElement('select');
    face.id = `${id}-face`;
    face.setAttribute('aria-label', t('Face'));
    const sides: (BlockSide | 'top')[] = [...outline.map((_, i) => i), 'top'];
    if (typeof c.side === 'string' && c.side !== 'top') sides.unshift(c.side);
    for (const side of sides) face.append(new Option(faceName(outline, side), String(side), false, side === c.side));
    face.addEventListener('change', () => {
      const side = (/^\d+$/.test(face.value) ? Number(face.value) : face.value) as BlockSide | 'top';
      // where it was when it fits there too, else where there is room on the new face
      const moved: CutSpec = { ...c, side }, others = cuts.filter((_, j) => j !== k);
      const fits = Array.isArray(cutVolumes(outline, height, [...others, moved]));
      const free = fits ? null : freeCut(outline, height, others, hole, floor.cut, [side]);
      const refusal = set({ side, ...(free ? { at: free.at, size: free.size, ...(hole ? {} : { depth: free.depth }) } : {}) });
      if (refusal) { ed.toast(typeof refusal === 'string' ? refusal : refusal.message); face.value = String(c.side); }
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.dataset.act = 'delete-cut';
    del.textContent = hole ? t('Delete hole') : t('Delete recess');
    del.addEventListener('click', () => { run('block.cut.delete', { cut: k }); });
    ui.add(hole ? t('Hole {n}', { n: k + 1 }) : t('Recess {n}', { n: k + 1 }),
      ui.row(t('Face'), face),
      metres(`${id}-width`, t('Width'), c.size[0], (n) => set({ size: [n, c.size[1]] })),
      metres(`${id}-height`, top ? t('Length') : t('Height'), c.size[1], (n) => set({ size: [c.size[0], n] })),
      metres(`${id}-along`, t('From the left'), c.at[0], (n) => set({ at: [n, c.at[1]] })),
      metres(`${id}-up`, top ? t('In from the first side') : t('Above the floor'), c.at[1], (n) => set({ at: [c.at[0], n] })),
      hole ? null : metres(`${id}-depth`, t('Depth'), c.depth ?? null, (n) => set({ depth: n })),
      del);
  });

  const addButton = (hole: boolean) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.act = hole ? 'add-hole' : 'add-recess';
    b.textContent = hole ? t('Add hole') : t('Add recess');
    b.addEventListener('click', () => {
      const c = freeCut(outline, height, cuts, hole, floor.cut);
      if (!c) return ed.toast(t('There is no free spot on this block for another cut'));
      const refusal = run('block.cut.add', { ...c });
      if (refusal) ed.toast(typeof refusal === 'string' ? refusal : refusal.message);
    });
    return b;
  };
  const buttons = document.createElement('div');
  buttons.className = 'actions';
  buttons.append(addButton(false), addButton(true));
  const chimney = oneChimneyButton(ed, { block: s.src! });   // only when asked for (#859)
  if (chimney) buttons.append(chimney);
  ui.add(t('Recesses and holes'), buttons);
  return true;
}
