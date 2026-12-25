// The "Add room by dimensions" dialog (#402) and the "Add your first room" card on an empty floor.
import { taskProviders } from './ai-task.ts';
import { openSketchAI } from './ai-sketch.ts';
import { fieldUnit } from '../core/display-units.ts';
import { plainRefusal } from './refusals.ts';
import { HouseDocument } from '../core/document.ts';
import { confirmedRefusal } from '../core/certainty.ts';
import { inlineError, readNumber, lengthText } from './controls.ts';
import type { Editor } from './editor.ts';
import { addRoomBySize, planRoom, SIDES, type RoomRequest, type Side } from './room-by-size.ts';
import { DEFAULTS } from '../core/normalize.ts';
import * as THREE from 'three';
import { t } from './i18n.ts';

const SIDE_LABEL: Record<Side, string> = { east: t('Right'), south: t('Below'), west: t('Left'), north: t('Above') };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
}

function selectedRoom(ed: Editor): number | null {
  const s = ed.selection;
  return s?.kind === 'room' && s.path[0] === 'floors' && s.path[1] === ed.vp.floor ? Number(s.path[3]) : null;
}

/** The floor point in the middle of the view. */
function viewCentre(ed: Editor): [number, number] {
  const b = ed.vp.renderer.domElement.getBoundingClientRect();
  const p = ed.vp.floorPoint({ clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 } as PointerEvent);
  return p ? [p[0], p[1]] : [0, 0];
}

/** Frame the floor when some corner of the new room is off screen (or nothing else was there to frame). */
function reveal(ed: Editor, rect: number[], first: boolean): void {
  const vp = ed.vp, b = vp.renderer.domElement.getBoundingClientRect(), z = vp.floorZ();
  const [x0, y0, x1, y1] = rect as [number, number, number, number];
  const off = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].some(([x, y]) => {
    const [sx, sy] = vp.toScreen([x!, y!, z]);
    return sx < 20 || sx > b.width - 20 || sy < 60 || sy > b.height - 60;      // toScreen is viewport-relative
  });
  if (!off && !first) return;
  const box = new THREE.Box3();
  const add = (x: number, y: number) => box.expandByPoint(new THREE.Vector3(x, y, z)).expandByPoint(new THREE.Vector3(x, y, z + 1.25));
  add(x0, y0);
  add(x1, y1);
  for (const w of ed.raw.floors[vp.floor].walls ?? []) for (const p of [w.from, w.to]) if (p) add(+p[0], +p[1]);
  vp.frame(box.expandByVector(new THREE.Vector3(1, 1, 0)));
}

let open: HTMLDialogElement | null = null;
export const roomDialogOpen = () => !!open;

export function openRoomDialog(ed: Editor): void {
  if (!ed.doc || ed.error || ed.vp.site || open) return;
  const fi = ed.vp.floor, floor = ed.raw.floors[fi];
  const rooms: any[] = floor.rooms ?? [];
  const beside = selectedRoom(ed);
  // the ceiling height belongs to the floor: asked only while nothing on it would change with it
  const empty = !rooms.length && !(floor.walls ?? []).length;
  const height = Number(floor.height ?? ed.raw.defaults?.height ?? DEFAULTS.height);
  const centre = viewCentre(ed);

  const dialog = el('dialog', { id: 'room-size-dialog', className: 'fr-dialog' });
  dialog.setAttribute('aria-labelledby', 'room-size-title');
  const form = el('form', { noValidate: true });
  const field = (id: string, label: string, value: string, unit?: string) => {
    const input = el('input', { id, type: 'text', value: String(lengthText(value, unit) ?? ''), autocomplete: 'off' });
    if (unit) input.inputMode = 'decimal';
    const error = inlineError(input);
    const row = el('div', { className: 'fr-row' }, el('label', { htmlFor: id, textContent: label }),
      el('span', { className: 'fr-val' }, input, ...(unit ? [el('span', { className: 'fr-unit', textContent: unit === 'm' ? fieldUnit() : unit })] : [])), error.el);
    return { input, error, row };
  };
  const name = field('room-size-name', t('Name'), rooms.length ? t('Room {n}', { n: rooms.length + 1 }) : t('Living room'));
  const width = field('room-size-width', t('Width'), '4', 'm');
  const depth = field('room-size-depth', t('Depth'), '3', 'm');
  const ceiling = empty ? field('room-size-height', t('Ceiling height'), String(height), 'm') : null;
  const walls = el('input', { type: 'checkbox', id: 'room-size-walls', checked: true });
  const note = el('p', { className: 'fr-note' });
  const message = el('p', { className: 'fr-error', id: 'room-size-error' });
  message.setAttribute('role', 'alert');

  let side: Side | null = null, picked = false;
  const sides = el('div', { className: 'fr-sides' });
  sides.setAttribute('role', 'group');
  const length = (f: ReturnType<typeof field>, min: number, max: number) => {
    const r = readNumber(f.input.value, { unit: 'm', min, max, required: true });
    f.error.set(r.ok ? '' : r.message);
    return r.ok ? r.value! : null;
  };
  const request = (at: Side | null): RoomRequest | null => {
    const w = length(width, 0.5, 40), d = length(depth, 0.5, 40), h = ceiling ? length(ceiling, 1.5, 10) : height;
    if (w === null || d === null || h === null) return null;
    return { floor: fi, name: name.input.value, width: w, depth: d, walls: walls.checked,
      ...(beside !== null && at ? { beside: { room: beside, side: at } } : { near: centre }),
      ...(ceiling && h !== height ? { height: h } : {}) };
  };
  const buttons = new Map<Side, HTMLButtonElement>();
  const show = () => {
    for (const [s, b] of buttons) { b.classList.toggle('on', s === side); b.setAttribute('aria-pressed', String(s === side)); }
    note.textContent = walls.checked ? t('Width and depth are inside sizes, wall face to wall face. Width runs left to right on the plan.')
      : t('Without walls, width and depth are the room’s outline. Width runs left to right on the plan.');
  };
  /** Until a side is picked: the first one with room for this size. */
  const suggest = () => {
    if (beside === null || picked) return show();
    side = SIDES.find((s) => { const q = request(s); return !!q && planRoom(ed.raw, q).ok; }) ?? 'east';
    show();
  };
  if (beside !== null) {
    const label = t('Place beside {name}', { name: rooms[beside]?.name || rooms[beside]?.key });
    sides.setAttribute('aria-label', label);
    for (const s of ['west', 'north', 'south', 'east'] as Side[]) {
      const b = el('button', { type: 'button', textContent: SIDE_LABEL[s] });
      b.dataset.side = s;
      b.onclick = () => { side = s; picked = true; message.textContent = ''; show(); };
      buttons.set(s, b);
      sides.append(b);
    }
  }
  form.oninput = () => { message.textContent = ''; suggest(); };

  const cancel = el('button', { type: 'button', textContent: t('Cancel') });
  cancel.onclick = () => dialog.close();
  form.append(
    el('h3', { id: 'room-size-title', textContent: t('Add room by dimensions') }),
    name.row, width.row, depth.row, ...(ceiling ? [ceiling.row] : []),
    ...(beside !== null ? [el('div', { className: 'fr-row' }, el('span', { textContent: t('Beside {name}', { name: rooms[beside]?.name || rooms[beside]?.key }) }), sides)] : []),
    el('label', { className: 'fr-check' }, walls, t(' Build walls around it')),
    note, message,
    el('div', { className: 'fr-acts' }, cancel, el('button', { type: 'submit', className: 'primary', textContent: t('Add room') })),
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    const req = request(side);
    if (!req || !ed.doc) return void (form.querySelector('[aria-invalid=true]') as HTMLElement | null)?.focus();
    const refuse = (why: string) => { message.textContent = confirmedRefusal(why) ?? plainRefusal(why); };
    const planned = planRoom(ed.raw, req);
    if (!planned.ok) return refuse(planned.message);
    // tried on a copy first, so a refusal shows here and changes nothing
    try { addRoomBySize(HouseDocument.parse(ed.doc.toString()), req, planned.plan); }
    catch (x) { return refuse((x as Error).message); }
    let key = '';
    if (!ed.edit((d) => { key = addRoomBySize(d, req, planned.plan); })) return refuse(ed.refusal);
    dialog.close();
    const ri = (ed.raw.floors[fi].rooms ?? []).findIndex((r: any) => r.key === key);
    const sel = ed.selectionFrom({ src: `${ed.floorId}.rooms[${ri}]` });
    if (sel) ed.select(sel);
    reveal(ed, planned.plan.rect, !rooms.length);
  };
  // the editor's keys stay out while the dialog is up (Escape closes it, natively)
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  dialog.onclose = () => { dialog.remove(); open = null; };
  dialog.append(form);
  document.body.append(dialog);
  open = dialog;
  suggest();
  dialog.showModal();
  width.input.focus();
  width.input.select();
}

/** The card on a floor with neither rooms nor walls. */
export function mountFirstRoomCard(ed: Editor): void {
  const button = el('button', { type: 'button', textContent: t('Add your first room'), className: 'primary' });
  button.onclick = () => openRoomDialog(ed);
  const sketch = el('button', { type: 'button', textContent: t('From a sketch…') });     // #419: added when an AI can be asked
  sketch.id = 'first-room-sketch';
  sketch.onclick = () => void openSketchAI(ed);
  const card = el('div', { id: 'first-room', hidden: true }, el('span', { textContent: t('This floor is empty.') }), button);
  void taskProviders().then((p) => { if (p.length) card.append(sketch); });
  document.getElementById('viewport')!.append(card);
  const render = () => {
    const f = ed.doc && !ed.error && !ed.vp.site && !ed.vp.roof ? ed.raw?.floors?.[ed.vp.floor] : null;
    card.hidden = !f || !!f.rooms?.length || !!f.walls?.length;
  };
  ed.on(render);
  render();
}
