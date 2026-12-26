// "New with AI…" in the Materials tab (#419): a material from words, a photo or a link, seen on a swatch and on the
// selected surface before it is kept. Nothing is in the house until "Add to house materials" (material.add).
import type { MaterialDraft, MaterialInput } from '../agent/task-protocol.ts';
import { swatchSvg } from '../core/material-swatch.ts';
import { LIBRARY } from '../geom/materials.ts';
import { openAiCard, type AiCard } from './ai-card.ts';
import { runTask } from './ai-task.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { icon } from './icons.ts';
import { msg, t } from './i18n.ts';
import { newMaterial } from './materials-library.ts';
import { h } from './panel.ts';
import { patternFor } from './patterns.ts';
import { patternName } from './material-names.ts';

const SURFACE: Record<string, string> = { wall: msg('Show on the selected wall'), room: msg('Show on the floor of the selected room'), item: msg('Show on the selected thing') };

/** The command that puts material `id` on what is selected, or null when it has no surface to show it on. */
function onSelection(ed: Editor, id: string): { words: string; command: EditCommand } | null {
  const s = ed.selection;
  if (!s || !ed.doc || s.path[0] !== 'floors' || !SURFACE[s.kind]) return null;
  const floor = ed.raw.floors[Number(s.path[1])], value: any = ed.doc.get(s.path);
  const command = s.kind === 'wall' ? { op: 'wall.set', wall: `${floor.id}.walls[${s.path[3]}]`, material: id, ...(value?.finish ? { finish: null } : {}) }
    : s.kind === 'room' ? { op: 'room.set', floor: String(floor.id), room: String(value?.key ?? value?.id), material: id }
    : s.uid ? { op: 'item.set', id: s.uid, material: id } : null;
  return command ? { words: t(SURFACE[s.kind]!), command: command as EditCommand } : null;
}

const facts = (m: MaterialDraft) => [m.pattern ? patternName(m.pattern) : t('Plain colour'), ...(m.pattern && m.scale ? ['× ' + m.scale] : []), m.color].join(' · ');

export async function openMaterialAI(ed: Editor, done: () => void): Promise<void> {
  const versions: MaterialDraft[] = [];
  let show = true, kept = false, card: AiCard | null = null;
  const current = () => versions.at(-1);

  const spec = (m: MaterialDraft) => {
    const { name, note: _note, pattern, scale, color, rough, metal, kind } = m;
    const taken = [...Object.keys(ed.raw?.materials ?? {}), ...Object.keys(LIBRARY)];
    const made = newMaterial({ name, color, pattern: pattern ?? '', scale: scale ?? 1 }, taken);
    Object.assign(made.spec, { ...(rough !== undefined ? { rough } : {}), ...(metal ? { metal } : {}), ...(kind ? { kind } : {}) });
    return made;
  };

  const picture = h('img', { class: 'ai-swatch', alt: '' }) as HTMLImageElement;
  const name = h('input', { type: 'text', id: 'ai-card-name', maxlength: '60' }) as HTMLInputElement;
  const line = h('p', { class: 'ai-facts' }), note = h('p', { class: 'ai-note' });
  const where = h('input', { type: 'checkbox', checked: '' }) as HTMLInputElement;
  const whereText = h('span', {}), whereRow = h('label', { class: 'ai-check' }, where, whereText);
  const hint = h('p', { class: 'ai-note' }, t('Select a wall, a room or a thing to see it there.'));
  const back = h('button', { type: 'button' }, icon('undo'), h('span', {}, t('Previous version'))) as HTMLButtonElement;
  const keep = h('button', { type: 'button', class: 'primary' }, t('Add to house materials')) as HTMLButtonElement;

  /** The draft on the selected surface, in the plan and in 3D; only shown, not in the house. */
  function preview(): void {
    const m = current();
    const made = m && spec(m), on = made ? onSelection(ed, made.id) : null;
    whereRow.hidden = !on;
    hint.hidden = !!on;
    whereText.textContent = on?.words ?? '';
    ed.hold(made && on && show ? [{ op: 'material.add', id: made.id, ...made.spec } as EditCommand, on.command] : null);
  }
  function draw(): void {
    const m = current();
    if (!m || !card) return;
    card.result.hidden = false;
    const { svg } = swatchSvg({ color: m.color, pattern: patternFor(m.pattern, m.color) ?? undefined, scale: m.scale, rough: m.rough, metal: m.metal, width: 2, height: 1.2, pxPerM: 200, bar: true });
    picture.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    name.value = m.name;
    line.textContent = facts(m);
    note.textContent = m.note ?? '';
    back.hidden = versions.length < 2;
    card.textLabel.textContent = t('What should be different?');
    card.text.placeholder = t('For example: darker, and wider planks');
    card.go.textContent = t('Change it');
    card.go.classList.remove('primary');
    preview();
  }

  card = await openAiCard(ed, {
    title: t('New material with AI'), link: true,
    label: t('What should it be?'), placeholder: t('For example: pale grey limestone tiles, 60 × 30 cm'),
    also: () => (current() ? [t('the material shown')] : []),
    not: t('Not your house.'),
    asking: () => t('Matching the material…'),
    missing: (a) => (current() ? (a.text ? '' : t('Say what should be different')) : a.text || a.link || a.photos ? '' : t('Describe the material, or add a picture or a link')),
    unsaved: () => !!versions.length && !kept,
    discard: t('Close without keeping the material?'),
    async ask(a, provider, step, signal) {
      const was = current();
      const input: MaterialInput = { ...a, ...(was ? { change: { ...was, name: name.value.trim() || was.name } } : {}) };
      const got = await runTask({ provider: provider.id, kind: 'material', input }, step, signal);
      versions.push(got.material);
      draw();
      return true;
    },
    changed: () => preview(),
    closed: () => ed.hold(null),
  });
  if (!card) return;
  card.result.append(picture, h('label', { for: 'ai-card-name' }, t('Name')), name, line, note, whereRow, hint, h('div', { class: 'ai-row ai-keep' }, back, keep));
  where.onchange = () => { show = where.checked; preview(); };
  back.onclick = () => { versions.pop(); draw(); };
  keep.onclick = () => {
    const m = current();
    if (!m || !card) return;
    const made = spec({ ...m, name: name.value.trim() || m.name });
    ed.hold(null);
    kept = true;
    if (!ed.edit((d) => { applyCommands(d, [{ op: 'material.add', id: made.id, ...made.spec } as EditCommand]); })) { kept = false; card.error(ed.refusal || t('The material could not be saved.')); return; }
    card.close();
    done();
    ed.toast(t('Added material {id} to This house', { id: made.id }));
  };
}
