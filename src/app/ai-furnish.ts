// "Furnish with AI…" for one room (#419): words and photos in, a draft in the plan and in 3D with a list where single
// pieces can be unticked, then "Add" as one undo step. What stands there is never moved or removed.
import type { FurnishInput, LeftOutReason, Placement } from '../agent/task-protocol.ts';
import { showLength } from '../core/display-units.ts';
import { HouseDocument } from '../core/document.ts';
import { layoutFindings } from '../core/inspect/layout.ts';
import { fitAll } from '../geom/furnish-fit.ts';
import { openAiCard, showDraft, type AiCard } from './ai-card.ts';
import { roomContext } from './ai-room-context.ts';
import { runTask } from './ai-task.ts';
import { CATALOGUE, insertFurniture, LIBRARY_MODELS } from './catalogue.ts';
import type { Editor } from './editor.ts';
import { icon } from './icons.ts';
import { msg, t, tn } from './i18n.ts';
import { h } from './panel.ts';

const WHY: Record<LeftOutReason, string> = {
  type: msg('not a kind that can be placed'), size: msg('an impossible size'), outside: msg('outside the room'), wall: msg('into a wall'),
  overlap: msg('on top of something else'), door: msg('in the way of a door'), window: msg('in front of a window'),
};

const typeLabel = (type: string) => {
  const lib = LIBRARY_MODELS.find((m) => m.model === type);
  const cat = CATALOGUE.find((c) => c.type === type);
  return lib ? t(lib.name) : cat ? t(cat.name) : t('a piece');
};

interface Piece { item: Placement; on: boolean; blocks: boolean; id?: string }

/** The selected room as floor index and room index, or null. */
export function selectedRoom(ed: Editor): { fi: number; ri: number } | null {
  const s = ed.selection;
  return s?.kind === 'room' && s.path[0] === 'floors' && ed.selected.length === 1 ? { fi: Number(s.path[1]), ri: Number(s.path[3]) } : null;
}

export function furnishButton(ed: Editor): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'ai-furnish', 'data-act': 'ai-furnish' }, icon('sparkle'), h('span', {}, t('Furnish with AI…'))) as HTMLButtonElement;
  b.onclick = () => void openFurnishAI(ed);
  return b;
}

export async function openFurnishAI(ed: Editor): Promise<void> {
  const at = selectedRoom(ed);
  if (!at || !ed.doc) return;
  const floorId = String(ed.raw.floors[at.fi].id);
  const roomKey = () => ed.raw.floors[at.fi]?.rooms?.[at.ri]?.key;
  const key = roomKey();
  const gather = () => (roomKey() === key ? roomContext(ed.doc!.house({ dir: '.' }), floorId, at.ri) : null);
  if (!gather()) return;
  let pieces: Piece[] = [], dropped: { type: string; why: LeftOutReason }[] = [], origin: [number, number] = [0, 0], card: AiCard | null = null, seen = '';

  const list = h('ul', { class: 'ai-pieces' }), left = h('ul', { class: 'ai-left' }), leftHead = h('p', { class: 'ai-note' }, t('Left out:'));
  const keep = h('button', { type: 'button', class: 'primary' }) as HTMLButtonElement;
  const discard = h('button', { type: 'button' }, t('Discard')) as HTMLButtonElement;
  const gone = h('p', { class: 'ai-note' });

  const insert = (d: HouseDocument, p: Piece) => {
    const lib = LIBRARY_MODELS.find((m) => m.model === p.item.type);
    p.id = insertFurniture(d, at.fi, lib ? lib.type ?? 'box' : p.item.type, [p.item.at[0] + origin[0], p.item.at[1] + origin[1]], p.item.rot, 0,
      { size: p.item.size, ...(lib ? { model: lib.model } : {}), ...(p.item.color ? { material: p.item.color } : {}) }, lib ? t(lib.name) : t(CATALOGUE.find((c) => c.type === p.item.type)!.name));
  };
  const chosen = () => pieces.filter((p) => p.on);

  function preview(): void {
    const some = chosen();
    seen = JSON.stringify(some.map((p) => p.item));
    ed.hold(some.length ? { key: `furnish ${seen} ${ed.revision}`, apply: (d) => { for (const p of some) insert(d, p); } } : null);
    keep.textContent = tn(some.length, 'Add {n} piece', 'Add {n} pieces');
    keep.disabled = !some.length;
  }
  function draw(): void {
    if (!card) return;
    card.result.hidden = !pieces.length && !dropped.length;
    list.replaceChildren(...pieces.map((p) => {
      const box = h('input', { type: 'checkbox' }) as HTMLInputElement;
      box.checked = p.on;
      box.onchange = () => { p.on = box.checked; preview(); };
      return h('li', {}, h('label', { class: 'ai-check' }, box, h('span', {}, typeLabel(p.item.type)),
        h('small', {}, p.item.size.slice(0, 2).map((v) => showLength(v, (m) => `${Math.round(m * 100)} cm`)).join(' × ') + (p.blocks ? ` · ${t('leaves too little room to walk')}` : ''))));
    }));
    left.replaceChildren(...dropped.map((d) => h('li', {}, `${typeLabel(d.type)}: ${t(WHY[d.why] ?? WHY.type)}`)));
    leftHead.hidden = !dropped.length;
    keep.hidden = discard.hidden = !pieces.length;
    preview();
  }

  /** What the layout check finds new with these pieces in: those that shut a way through start unticked. */
  function walkways(): void {
    const doc = ed.doc!;
    try {
      const before = new Set(layoutFindings(doc.house({ dir: '.' })).map((f) => f.reason));
      const copy = HouseDocument.parse(doc.toString());
      for (const p of pieces) insert(copy, p);
      const house = copy.house({ dir: '.' });
      const uids = new Set(layoutFindings(house).filter((f) => f.detector === 'walkway' && !before.has(f.reason)).flatMap((f) => f.uids ?? []));
      const floor = house.floors.find((f) => f.id === floorId);
      for (const p of pieces) {
        const it = floor?.furniture.find((x) => x.id === p.id);
        if (it && uids.has(it.uid)) { p.blocks = true; p.on = false; }
      }
    } catch { /* the check is extra: the placements have passed already */ }
  }

  card = await openAiCard(ed, {
    title: t('Furnish the room with AI'),
    label: t('What is the room for?'), placeholder: t('For example: a bedroom for two with a desk by the window'),
    also: () => [t('the outline of the room, its doors and windows, what stands there already and the list of furniture types with sizes')],
    not: t('No names, addresses or Home Assistant data.'),
    asking: () => t('Placing the furniture…'),
    missing: (a) => (a.text || a.photos ? '' : t('Say what the room is for, or add a picture')),
    unsaved: () => !!pieces.length,
    discard: t('Close without adding the furniture?'),
    async ask(a, provider, step, signal) {
      const room = gather();
      if (!room) throw new Error(t('The room is gone.'));
      const input: FurnishInput = { text: a.text, ...(a.photos ? { photos: a.photos } : {}), room: room.context };
      const got = await runTask({ provider: provider.id, kind: 'furnish', input }, step, signal);
      // checked once more against the house as it is now: it may have been edited while the AI worked
      const now = gather();
      if (!now) throw new Error(t('The room is gone.'));
      const fit = fitAll(now.context, got.items);
      origin = now.origin;
      pieces = fit.ok.map((item) => ({ item, on: true, blocks: false }));
      dropped = [...got.leftOut, ...fit.failed.map((f) => ({ type: f.item.type, why: f.why }))];
      walkways();
      draw();
      const all = now.context.outline.flat(), xs = all.map((p) => p[0] + origin[0]), ys = all.map((p) => p[1] + origin[1]);
      if (matchMedia('(max-width: 700px)').matches) showDraft(ed, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
      return false;
    },
    changed: (what) => {
      if (what !== 'doc') return;
      if (roomKey() !== key) { pieces = []; dropped = []; gone.textContent = t('The room is gone.'); draw(); return; }
      preview();
    },
    closed: () => ed.hold(null),
  });
  if (!card) return;
  card.result.append(list, leftHead, left, gone, h('div', { class: 'ai-row ai-keep' }, discard, keep));
  discard.onclick = () => { pieces = []; dropped = []; draw(); card!.text.focus(); };
  keep.onclick = () => {
    const some = chosen();
    if (!some.length || !card) return;
    ed.hold(null);
    if (!ed.edit((d) => { for (const p of some) insert(d, p); })) { card.error(ed.refusal); preview(); return; }
    pieces = [];
    card.close();
    ed.toast(tn(some.length, 'Added {n} piece', 'Added {n} pieces'));
  };
}
