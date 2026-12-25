// "Rooms from a sketch…" (#419): a picture of a drawn plan in, walls, rooms, doors and windows as a draft, then "Add" as
// one undo step. Guessed sizes are marked guessed. A floor with walls keeps them: the new plan goes beside.
import type { SketchInput, SketchPlan } from '../agent/task-protocol.ts';
import { showArea, showLength } from '../core/display-units.ts';
import { HouseDocument } from '../core/document.ts';
import { openAiCard, showDraft, type AiCard } from './ai-card.ts';
import { runTask } from './ai-task.ts';
import type { Editor } from './editor.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { addSketch, sketchPlace } from './sketch-commands.ts';

const size = (points: [number, number][]) => {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)] as const;
};
const area = (p: [number, number][]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
const len = (v: number) => showLength(v, (m) => `${m.toFixed(1)} m`);

export async function openSketchAI(ed: Editor): Promise<void> {
  if (!ed.doc || ed.error || ed.vp.site || ed.vp.roof) return;
  const fi = ed.vp.floor, floorId = String(ed.raw.floors[fi]?.id);
  let plan: SketchPlan | null = null, card: AiCard | null = null;
  const same = () => String(ed.raw.floors[fi]?.id) === floorId;

  const summary = h('p', { class: 'ai-facts' }), beside = h('p', { class: 'ai-note' }), note = h('p', { class: 'ai-note' });
  const rooms = h('ul', { class: 'ai-left' });
  const marks = h('p', { class: 'ai-note' }, t('Sizes read from the picture are estimates and are marked as guessed. Measure and confirm them.'));
  const keep = h('button', { type: 'button', class: 'primary' }, t('Add the rooms')) as HTMLButtonElement;
  const discard = h('button', { type: 'button' }, t('Discard')) as HTMLButtonElement;

  function preview(): void {
    if (!plan || !same()) return ed.hold(null);
    const p = plan, { at } = sketchPlace(ed.raw, fi);
    ed.hold({ key: `sketch ${ed.revision} ${JSON.stringify(p)}`, apply: (d) => addSketch(d, fi, p, at) });
  }
  /** The whole draft in view. */
  function frame(): void {
    if (!plan || !same()) return;
    const { at } = sketchPlace(ed.raw, fi), points = plan.walls.flatMap((w) => [w.from, w.to]);
    const xs = points.map((p) => p[0] + at[0]), ys = points.map((p) => p[1] + at[1]);
    showDraft(ed, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
  }
  function draw(): void {
    if (!card) return;
    card.result.hidden = !plan;
    if (plan) {
      const [w, d] = size(plan.walls.flatMap((x) => [x.from, x.to]));
      const count = (kind: string) => plan!.openings.filter((o) => o.kind === kind).length;
      summary.textContent = [`${len(w)} × ${len(d)}`, tn(plan.walls.length, '{n} wall', '{n} walls'), tn(count('door'), '{n} door', '{n} doors'), tn(count('window'), '{n} window', '{n} windows')].join(' · ');
      rooms.replaceChildren(...plan.rooms.map((r) => h('li', {}, `${r.name}: ${showArea(area(r.points), (a) => `${a.toFixed(1)} m²`)}${r.read ? '' : ` (${t('guessed')})`}`)));
      beside.textContent = sketchPlace(ed.raw, fi).beside ? t('This floor already has walls: the new rooms go beside them, to the east. Nothing there changes.') : '';
      note.textContent = plan.note ?? '';
    }
    preview();
  }

  card = await openAiCard(ed, {
    title: t('Rooms from a sketch'),
    label: t('One measurement you know'), placeholder: t('For example: the living room is 5 by 4 m'),
    not: t('Not your house.'),
    asking: () => t('Reading the sketch…'),
    missing: (a) => (a.photos ? '' : t('Add a picture of the sketch')),
    unsaved: () => !!plan,
    discard: t('Close without adding the rooms?'),
    async ask(a, provider, step, signal) {
      const input: SketchInput = { text: a.text, photos: a.photos! };
      const got = await runTask({ provider: provider.id, kind: 'sketch', input }, step, signal);
      if (!same()) throw new Error(t('The floor is gone.'));
      if (!got.plan) {
        card!.error(t('No measurement could be read. Write one, for example “the living room is 5 by 4 m”, and try again.'));
        return false;
      }
      // tried on a copy first, against the house as it is: what would be refused is said, and nothing is shown
      addSketch(HouseDocument.parse(ed.doc!.toString()), fi, got.plan, sketchPlace(ed.raw, fi).at);
      plan = got.plan;
      draw();
      frame();
      return false;
    },
    changed: (what) => { if (what === 'doc') draw(); },
    closed: () => ed.hold(null),
  });
  if (!card) return;
  card.result.append(summary, rooms, beside, marks, note, h('div', { class: 'ai-row ai-keep' }, discard, keep));
  discard.onclick = () => { plan = null; draw(); card!.text.focus(); };
  keep.onclick = () => {
    if (!plan || !card || !same()) return;
    const p = plan, { at } = sketchPlace(ed.raw, fi);
    ed.hold(null);
    plan = null;
    if (!ed.edit((d) => addSketch(d, fi, p, at))) { plan = p; card.error(ed.refusal); preview(); return; }
    card.close();
    ed.toast(tn(p.rooms.length, 'Added {n} room', 'Added {n} rooms'));
  };
}
