// "Houses on the plot" (#746): the main house, each building and each shed in one list, in the House tab and at the
// Site level, with what can be done with each. A click selects it and frames it. "Make this a house" turns a shed into
// a building (core/ops/from-shed.ts). Every change is one command, one step of undo.
import { fieldLength, showArea, showLength } from '../core/display-units.ts';
import { plotHouses, type PlotHouse } from '../core/house-list.ts';
import { canBeHouse, DOOR_CLEAR, shedDoorSides, type ShedDoorSide, type ShedSide } from '../core/ops/from-shed.ts';
import { boxOnSite } from '../core/frame.ts';
import type { House, Item } from '../core/spec.ts';
import { floorBox, groundFloorOf, stackFloors } from '../geom/settle.ts';
import { altTitle } from './alternatives-logic.ts';
import { askConfirm, askText, askYes } from './ask-dialog.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { designList } from './designs-view.ts';
import type { Editor } from './editor.ts';
import { buildingsIn } from '../core/tryout.ts';
import { t, tn } from './i18n.ts';
import { sizeWords } from './tryout-figures.ts';
import { h } from './panel.ts';
import { docHouse } from './tool-roof.ts';
import { copyName, copyOffset, siteBuildings, siteBuildingsOf } from './site-building.ts';
import type { ViewMode } from './viewport.ts';

export interface HousesHost {
  setSite(): void;
  setView(mode: ViewMode): void;
  setTool(name: string): void;
  redraw(): void;
  /** draw the plan again (something was hidden or shown) */
  redrawPlan(): void;
  /** start placing a house that is part of the plot (the Building tool) */
  addBuilding(): void;
  /** "Try a house here…" (tryout-panel.ts) */
  tryHouse(): void;
  /** Keep this building for later use, when the server keeps such a library; null when not. */
  keep: ((building: string | null) => void) | null;
}
let host: HousesHost | null = null;
export const housesHost = (): HousesHost | null => host;

/** Wires the list to the editor; hidden buildings are view state and end with the house. */
export function mountHouses(ed: Editor, h_: HousesHost): void {
  host = h_;
  let session = ed.session;
  ed.on(() => {
    if (ed.session === session) return;
    session = ed.session;
    if (ed.vp.hiddenBuildings.size) { ed.vp.hiddenBuildings.clear(); ed.vp.updateVisibility(); }
  });
}

const WINDS = [() => t('north'), () => t('north-east'), () => t('east'), () => t('south-east'), () => t('south'), () => t('south-west'), () => t('west'), () => t('north-west')];

export const houseTitle = (ed: Editor, x: Pick<PlotHouse, 'kind' | 'name'>): string =>
  x.kind === 'main' ? t('Main house') : x.name || t('Shed');

/** The box round a building on the site, from its ground floor up to a little over its walls. */
export function houseBox(house: House, building: string | null): [number[], number[]] | null {
  const floors = stackFloors(house.floors, building);
  const base = groundFloorOf(house.floors, building, house.site), own = base && floorBox(base);
  if (!base || !own) return null;
  const [x0, y0, x1, y1] = boxOnSite(base.frame, own), top = floors.at(-1)!;
  return [[x0, y0, base.z], [x1, y1, top.z + top.height + 1.5]];
}

function run(ed: Editor, command: Record<string, unknown>): boolean {
  return ed.edit((doc) => { applyCommands(doc, [command as unknown as EditCommand]); });
}
const item = (ed: Editor, uid: string): Item | undefined => ed.house?.site.outdoor.find((i) => i.uid === uid);

/** To the whole plot, with this house chosen and in view. */
function showOnPlot(ed: Editor, x: PlotHouse): void {
  host?.setSite();
  const house = docHouse(ed) ?? ed.house;
  if (!house) return;
  if (x.kind === 'shed') {
    // framed, not selected: a selection would put the shed's own properties where this list and its actions are
    siteBuildings(ed).pick(null);
    ed.select(null);
    const it = item(ed, x.uid!);
    if (it?.at) { const [px, py] = it.at.map(Number); const r = Math.max(...x.size!) / 2 + 2; ed.vp.focusBox([px! - r, py! - r, house.site.grade], [px! + r, py! + r, house.site.grade + 3]); }
    return;
  }
  siteBuildings(ed).pick(x.kind === 'building' ? x.name : null);
  const box = houseBox(house, x.name);
  if (box) ed.vp.focusBox(box[0].map((v, i) => v - (i < 2 ? 2 : 0)), box[1].map((v, i) => v + (i < 2 ? 2 : 0)));
}

function moveAndTurn(ed: Editor, x: PlotHouse): void {
  host?.setSite();
  host?.setView('plan');
  host?.setTool('select');
  showOnPlot(ed, x);
  if (x.kind === 'shed') ed.select(ed.selectionFrom({ uid: x.uid }));      // selected, to be dragged and turned
}

async function rename(ed: Editor, x: PlotHouse, designs: number): Promise<void> {
  if (x.kind === 'main') {
    const name = await askText(t('Rename the house'), t('Name'), String(ed.raw?.house ?? ''), t('Rename'));
    if (name) run(ed, { op: 'house.set', name });
    return;
  }
  if (x.kind === 'shed') {
    const name = await askText(t('Rename the shed'), t('Name'), x.name ?? '', t('Rename'));
    if (name) run(ed, { op: 'item.set', id: x.uid, name });
    return;
  }
  const title = designs ? tn(designs, 'Rename {name}: its design stays under the old name', 'Rename {name}: its {n} designs stay under the old name', { name: x.name! }) : t('Rename {name}', { name: x.name! });
  const name = await askText(title, t('Name'), x.name!, t('Rename'));
  if (name && name !== x.name && run(ed, { op: 'building.set', building: x.name, name })) siteBuildings(ed).pick(ed.vp.site ? name : null);
}

function duplicate(ed: Editor, x: PlotHouse): void {
  const house = docHouse(ed);
  if (!house) return;
  if (x.kind === 'shed') { run(ed, { op: 'item.copy', id: x.uid, by: [x.size![0] + 1, 0] }); return; }
  const b = siteBuildingsOf(house).find((s) => s.name === x.name);
  if (!b) return;
  const name = copyName(house, b.name);
  if (run(ed, { op: 'building.copy', building: b.name, name, by: copyOffset(house, b) })) ed.toast(t('{name} added. Links to Home Assistant are not copied.', { name }));
}

async function remove(ed: Editor, x: PlotHouse): Promise<void> {
  const name = houseTitle(ed, x);
  const command: Record<string, unknown> = x.kind === 'shed' ? { op: 'item.delete', id: x.uid } : { op: 'building.delete', building: x.name };
  // asked on a copy first: links to Home Assistant are lost only after a yes
  let refs = false;
  try { applyCommands(ed.doc!.clone(), [command as unknown as EditCommand]); } catch (e) { refs = /drop_refs/.test((e as Error).message); }
  if (!await askConfirm(t('Remove {name}?', { name }), refs ? t('Its links to Home Assistant are removed too. Undo takes it back.') : t('Undo takes it back.'), t('Remove'), true)) return;
  if (refs) command.drop_refs = true;
  if (run(ed, command)) { siteBuildings(ed).pick(null); ed.toast(t('{name} deleted', { name })); }
}

/** The questions before a shed is made a house: its name, and whether to add the door and window it is drawn with. */
export async function makeHouseOfShed(ed: Editor, uid: string): Promise<void> {
  const it = item(ed, uid);
  if (!it || !canBeHouse(it) || !ed.doc) return;
  const shed = it.type === 'shed';
  const box = h('input', { type: 'checkbox', 'data-from-shed': 'doors' }) as HTMLInputElement;
  box.checked = shed;
  const sides = shed && ed.house ? shedDoorSides(ed.house, it) : [];
  const front = sides[0], clear = sides.filter((s) => s.cover <= DOOR_CLEAR).sort((a, b) => Number(b.side === 'front') - Number(a.side === 'front') || a.cover - b.cover);
  const facing = (s: ShedDoorSide) => WINDS[Math.round(s.bearing / 45) % 8]!();
  const metres = (v: number) => showLength(v, (m) => `${fieldLength(m)} m`);
  // where the ground covers the front, the choice of another side or a higher floor; the first is a door that opens
  const choices: { label: string; opts: { side?: ShedSide; raise?: boolean } | null }[] = [];
  if (front && front.cover > DOOR_CLEAR) {
    const best = sides.reduce((a, b) => (b.cover < a.cover ? b : a));
    const lift = (s: ShedDoorSide) => ({ label: t('Door and window on the {side} side, and the floor {length} higher', { side: facing(s), length: metres(Math.ceil(s.cover * 100) / 100) }), opts: { side: s.side, raise: true } });
    for (const s of clear.slice(0, 2)) choices.push({ label: t('Door and window on the {side} side, where the ground leaves it clear', { side: facing(s) }), opts: { side: s.side } });
    choices.push(lift(front));
    if (!clear.length && best !== front) choices.unshift(lift(best));
    choices.push({ label: t('No door or window'), opts: null });
  }
  const radios = choices.map((c, i) => {
    const r = h('input', { type: 'radio', name: 'shed-door', 'data-from-shed': c.opts ? `${c.opts.side}${c.opts.raise ? '-raise' : ''}` : 'none' }) as HTMLInputElement;
    r.checked = i === 0;
    return r;
  });
  const extra: Node[] = [h('p', {}, t('It stays where it is, with the same size, angle, height, colours and roof. It gets one floor and one room, and then you can go inside it.'))];
  if (shed) extra.push(h('p', {}, t('Buildings have no white corner boards, so those are not kept.')));
  if (!shed) extra.push(h('p', {}, t('It gets no door or window. You add them inside.')));
  else if (!choices.length) extra.push(h('label', { class: 'check-row' }, box, t('Add the door and window the shed is drawn with')));
  else extra.push(h('p', { 'data-from-shed-cover': '' }, t('The ground would cover a door on the {side} side, where it is drawn, by {length}.', { side: facing(front!), length: metres(front!.cover) })),
    ...choices.map((c, i) => h('label', { class: 'check-row' }, radios[i]!, c.label)));
  const taken = new Set((ed.doc.raw() as any).floors?.map((f: any) => f?.building).filter(Boolean));
  let suggested = String(it.name ?? (shed ? t('Shed') : t('Building')));
  for (let n = 2; taken.has(suggested); n++) suggested = `${String(it.name ?? t('Shed'))} ${n}`;
  const name = await askText(t('Make this a house'), t('Name'), suggested, t('Make it a house'), undefined, extra);
  if (name === null) return;
  const picked = choices.length ? choices[Math.max(0, radios.findIndex((r) => r.checked))]!.opts : box.checked && shed ? {} : null;
  if (run(ed, { op: 'building.from-shed', item: uid, name, doors: !!picked, ...(picked ?? {}) })) {
    ed.select(null);
    if (ed.vp.site) siteBuildings(ed).pick(name);
    ed.toast(t('{name} is now a house. Undo takes it back.', { name }));
  }
}

/** "Add a house…": part of the plot as it is, or only to try. */
function addHouse(ed: Editor): void {
  const choice = (act: string, title: string, text: string, run_: () => void) => {
    const b = h('button', { type: 'button', 'data-add-house': act, class: 'house-choice' }, h('strong', {}, title), h('small', {}, text)) as HTMLButtonElement;
    b.onclick = () => { dialog.close(); run_(); };
    return b;
  };
  const cancel = h('button', { type: 'button' }, t('Cancel')) as HTMLButtonElement;
  const dialog = h('dialog', { class: 'sheet-dialog ask-dialog', 'aria-labelledby': 'add-house-title' },
    h('h3', { id: 'add-house-title' }, t('Add a house')),
    choice('try', t('Try a house here…'), t('See how a house would look on a spot. Nothing changes until you choose it.'), () => host?.tryHouse()),
    choice('build', t('Add it to the plot'), t('It becomes part of the house right away. Draw a box, or place a template or another house file.'), () => host?.addBuilding()),
    h('div', { class: 'actions' }, cancel)) as HTMLDialogElement;
  cancel.onclick = () => dialog.close();
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

/** Which rows are open, so that a redraw keeps them. */
let open: string | null = null;

/** The list; null for a house with nothing but itself, except at the Site level. */
export function housesSection(ed: Editor): HTMLElement | null {
  const house = docHouse(ed);
  if (!house) return null;
  // a house only being tried is in the list under this one (tryout-panel.ts), not among the house's own
  const real = ed.fileDoc ? new Set(buildingsIn(ed.fileDoc.raw())) : null;
  const all = plotHouses(house).filter((x) => x.kind !== 'building' || !real || real.has(x.name!));
  if (all.length < 2 && !ed.vp.site) return null;
  const designs = ed.source ? designList(ed).list?.entries ?? [] : [];
  const section = h('section', { class: 'room-list houses-list', 'aria-label': t('Houses on the plot') }) as HTMLElement;
  section.append(h('h4', {}, t('Houses on the plot · ') + all.length));
  for (const x of all) {
    const key = x.kind === 'main' ? 'main' : x.kind === 'shed' ? x.uid! : x.name!;
    const mine = x.kind === 'building' ? designs.filter((d) => d.alt.building === x.name) : [];
    const attrs: Record<string, string> = x.kind === 'building' ? { 'data-building': x.name! } : x.kind === 'shed' ? { 'data-shed': x.uid! } : { 'data-house': 'main' };
    const head = h('button', { type: 'button', ...attrs, 'aria-expanded': String(open === key) }) as HTMLButtonElement;
    const facts = [
      x.size ? sizeWords(x.size[0], x.size[1]) : '',
      x.area !== null ? t('{area} floor', { area: showArea(x.area, (a) => `${Math.round(a * 10) / 10} m²`) }) : t('shed, not yet a house'),
      x.kind === 'shed' ? '' : x.floors === 1 ? t('1 floor') : t('{n} floors', { n: x.floors }),
    ].filter(Boolean).join(' · ');
    head.append(h('span', {}, houseTitle(ed, x)), h('span', {}, facts));
    head.onclick = () => { open = open === key ? null : key; showOnPlot(ed, x); host?.redraw(); };
    section.append(head);
    if (mine.length) section.append(h('div', { class: 'sub house-designs' }, t('Designs: {names}', { names: mine.map((d) => altTitle(d.alt)).join(', ') })));
    if (open !== key) continue;
    const act = (id: string, label: string, run_: () => void, cls = '') => {
      const b = h('button', { type: 'button', 'data-house-act': id, ...(cls ? { class: cls } : {}) }, label) as HTMLButtonElement;
      b.onclick = run_;
      return b;
    };
    const hidden = x.kind === 'building' && ed.vp.hiddenBuildings.has(x.name!);
    const actions = h('div', { class: 'actions house-actions', role: 'group', 'aria-label': houseTitle(ed, x) });
    if (x.kind === 'shed') actions.append(act('make', t('Make this a house'), () => void makeHouseOfShed(ed, x.uid!), 'primary'));
    else actions.append(act('inside', t('Go inside'), () => { ed.vp.hiddenBuildings.delete(x.name ?? ''); ed.openBuilding(x.name); }, 'primary'));
    if (x.kind !== 'main') actions.append(act('move', t('Move and turn'), () => moveAndTurn(ed, x)), act('duplicate', t('Duplicate'), () => duplicate(ed, x)));
    actions.append(act('rename', t('Rename…'), () => void rename(ed, x, mine.length)));
    if (x.kind === 'building') {
      actions.append(act('hide', hidden ? t('Show in the view') : t('Hide in the view'), () => {
        if (hidden) ed.vp.hiddenBuildings.delete(x.name!); else ed.vp.hiddenBuildings.add(x.name!);
        ed.vp.updateVisibility();
        host?.redrawPlan();
        host?.redraw();
      }));
    }
    if (x.kind !== 'shed' && host?.keep) actions.append(act('keep', t('Save to My houses'), () => host!.keep!(x.name)));
    if (x.kind !== 'main') actions.append(act('remove', t('Remove…'), () => void remove(ed, x), 'danger'));
    section.append(actions);
  }
  const add = h('button', { type: 'button', 'data-house-act': 'add' }, t('Add a house…')) as HTMLButtonElement;
  add.onclick = () => addHouse(ed);
  section.append(h('div', { class: 'actions' }, add));
  return section;
}
