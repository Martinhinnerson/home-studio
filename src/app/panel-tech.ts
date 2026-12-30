// Properties of a battery, charger, inverter, printer, UPS, rack or NAS (#981): the entities it shows the state of
// and its readings (`tags`). Placed as a device or as a piece of furniture with an entity, the fields are the same.
// Which there are: core/device-looks.ts. Every change is one edit, so one undo step.
import { pieceKind, techFields } from '../core/device-looks.ts';
import { MAX_TAGS } from '../core/edit-ops.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';

type Path = (string | number)[];
export interface TechUi {
  ed: Editor;
  path: Path;
  row(label: string, ...controls: (Node | string)[]): HTMLElement;
  /** An entity field with the picker, not yet tied to a change. */
  ha(path: Path, value: unknown, domain?: string): HTMLInputElement;
  set(path: Path, value: unknown): void;
  unset(path: Path): void;
}

const LABELS: Record<string, () => string> = {
  soc: () => t('Charge|battery'), power: () => t('Power'), progress: () => t('Progress'), remaining: () => t('Time left'), status: () => t('Status'),
};
type Tag = { entity: string; label?: string };

/** The rows under a thing's Entity row. */
export function techRows(ui: TechUi, thing: Record<string, any>): HTMLElement[] {
  const fields = techFields(thing);
  const rows = fields.keys.map((key) => {
    const path = [...ui.path, key], input = ui.ha(path, thing[key], 'sensor');
    input.onchange = () => {
      const x = input.value.trim();
      if (x === String(thing[key] ?? '')) return;
      if (x) ui.set(path, x); else ui.unset(path);
    };
    return ui.row(LABELS[key]!(), input);
  });
  if (!fields.tags) return rows;
  const path = [...ui.path, 'tags'];
  const tags: Tag[] = Array.isArray(thing.tags) ? thing.tags : [];
  const write = (next: Tag[]) => { if (next.length) ui.set(path, next); else ui.unset(path); };
  // one row per reading, and an empty one while there is room for more
  for (let i = 0; i < Math.min(tags.length + 1, MAX_TAGS); i++) {
    const tag = tags[i];
    const name = h('input', { type: 'text', value: tag?.label ?? '', placeholder: t('Name'), 'aria-label': t('Name') }) as HTMLInputElement;
    const entity = ui.ha([...path, i, 'entity'], tag?.entity);
    entity.setAttribute('aria-label', t('Entity'));
    const save = () => {
      const id = entity.value.trim(), label = name.value.trim();
      if (id === (tag?.entity ?? '') && label === (tag?.label ?? '')) return;
      if (!id && !tag) return;                     // a name alone waits for its entity
      const next = [...tags];
      if (id) next[i] = { entity: id, ...(label ? { label } : {}) }; else next.splice(i, 1);
      write(next);
    };
    name.onchange = entity.onchange = save;
    const remove = tag ? h('button', { type: 'button', 'aria-label': t('Remove reading {n}', { n: i + 1 }), title: t('Remove') }, '×') as HTMLButtonElement : null;
    if (remove) remove.onclick = () => write(tags.filter((_, k) => k !== i));
    const row = ui.row(t('Reading {n}', { n: i + 1 }), name, entity, ...(remove ? [remove] : []));
    row.dataset.reading = String(i);
    rows.push(row);
  }
  return rows;
}

/** Linking a piece of furniture that is a technical thing also says what it is, in the same step. */
export function linkPiece(ed: Editor, path: Path, thing: Record<string, any>, input: HTMLInputElement, fallback: (((e: Event) => unknown) | null)): void {
  input.onchange = (e) => {
    const x = input.value.trim(), kind = pieceKind(thing.model);
    if (!x || thing.kind !== undefined || !kind) { void fallback?.call(input, e); return; }
    ed.edit((d) => { d.set([...path, 'entity'], x); d.set([...path, 'kind'], kind); });
  };
}
