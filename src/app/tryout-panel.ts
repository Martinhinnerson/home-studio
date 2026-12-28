// "Houses you are trying" (#748), at the Site level and in the House tab: each spot with what can stand on it, one of
// them being "Nothing here". Trying changes nothing in the house: each choice is a design (core/designs.ts) of a
// building the house does not have, shown on the plot like any other. "Choose" makes it part of the house.
import { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import { composeDesigns, mergeDesign } from '../core/designs.ts';
import { buildingsIn, freeSpotName, overlaps, spotsOf, standing, type StandingHouse } from '../core/tryout.ts';
import { loadHouse } from '../core/index.ts';
import { stage } from './perf.ts';
import { altNameFor } from '../core/adopt.ts';
import { altTitle } from './alternatives-logic.ts';
import type { AltEntry, Alternatives } from './alternatives-store.ts';
import { askConfirm } from './ask-dialog.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { designList, designsHost, designsKept, readDesigns, showDesign, shownFiles } from './designs-view.ts';
import type { Editor } from './editor.ts';
import { housesHost } from './houses-panel.ts';
import { t, tn } from './i18n.ts';
import { hasMyHouses, keepHouse } from './my-houses.ts';
import { h } from './panel.ts';
import { altHouseText } from './renovation-logic.ts';
import { siteBuildings } from './site-building.ts';
import type { P } from './snap.ts';
import { templateSay } from './template-say.ts';
import { docHouse } from './tool-roof.ts';
import { openCompare } from './tryout-compare.ts';
import { askWhat } from './tryout-dialog.ts';
import { houseFigures, sizeWords, totalWords, triedLimits } from './tryout-figures.ts';
import { housesOfAlternative, titleOfAlternative, tryDesign } from './tryout-logic.ts';

export interface Spot { name: string; choices: AltEntry[] }
export const spots = (ed: Editor): Spot[] => (ed.fileDoc && ed.source ? spotsOf(ed.fileDoc.raw(), (designList(ed).list?.entries ?? []).map((e) => ({ building: e.alt.building, e })))
  .map((s) => ({ name: s.name, choices: s.choices.map((c) => c.e).reverse() })) : []);

const button = (label: string, act: string, run: () => void, cls = '', about = ''): HTMLButtonElement => {
  const b = h('button', { type: 'button', 'data-try-act': act, ...(cls ? { class: cls } : {}), ...(about ? { 'aria-label': `${label} · ${about}` } : {}) }, label) as HTMLButtonElement;
  b.onclick = run;
  return b;
};

/** Where one choice stands, and how big it is. */
const stood = new Map<string, StandingHouse | null>();
export function placeOf(ed: Editor, e: AltEntry): StandingHouse | null {
  const key = `${ed.session}|${ed.revision}|${e.file}|${e.raw.length}|${e.alt.text?.length}`;
  if (!stood.has(key)) {
    let found: StandingHouse | null = null;
    try {
      const r = composeDesigns(ed.fileDoc!.toString(), [{ alt: e.alt, text: altHouseText(e.alt) }]);
      if (r.applied.length) found = standing(loadHouse(r.text, { lenient: true }).house).find((s) => s.building === e.alt.building) ?? null;
    } catch { found = null; }
    if (stood.size > 60) stood.clear();
    stood.set(key, found);
  }
  return stood.get(key)!;
}

/** How big a tried house is, for the list. It stands in no building of the house's own, so its size comes from the design
 *  itself and the house's default sizes: an edit of the house leaves it. Putting each design on the house to read this,
 *  as placeOf does, held the page for about 0.2 s a design on every edit (#837). */
let now: { doc: unknown; revision: number; buildings: string[]; defaults: unknown } | null = null;
/** The house itself (never a shown design), read once per state of the file. */
function houseNow(ed: Editor) {
  if (now?.doc !== ed.fileDoc || now?.revision !== ed.revision) {
    const raw = (ed.fileDoc === ed.doc ? ed.raw : ed.fileDoc!.raw()) as { defaults?: unknown };
    now = { doc: ed.fileDoc, revision: ed.revision, buildings: buildingsIn(raw), defaults: raw.defaults };
  }
  return now!;
}
const sizes = new Map<string, [number, number] | null>();
export function sizeOf(ed: Editor, e: AltEntry): [number, number] | null {
  const b = e.alt.building, mine = houseNow(ed);
  if (!b || mine.buildings.includes(b)) return placeOf(ed, e)?.size ?? null;
  const key = `${e.file}\n${JSON.stringify(mine.defaults ?? null)}\n${e.raw}`;
  if (!sizes.has(key)) {
    let size: [number, number] | null = null;
    try {
      const own = HouseDocument.parse(altHouseText(e.alt)).raw() as Record<string, unknown>;
      if (mine.defaults === undefined) delete own.defaults; else own.defaults = structuredClone(mine.defaults);
      size = standing(normalize(own)).find((x) => x.building === b)?.size ?? null;
    } catch { size = null; }
    if (sizes.size > 60) sizes.clear();
    sizes.set(key, size);
  }
  return sizes.get(key)!;
}

const fileName = (list: Alternatives, spot: string, title: string): string => {
  const taken = new Set(list.entries.map((e) => e.file.toLowerCase())), stem = altNameFor(`${spot} ${title}`);
  let name = stem;
  for (let n = 2; taken.has(name); n++) name = `${stem}-${n}`;
  return name;
};

/** Run a change of the design files and read them again. Says what went wrong. */
async function files(ed: Editor, run: (write: NonNullable<Alternatives['write']>, list: Alternatives) => Promise<void>): Promise<boolean> {
  let ok = false;
  try {
    await designsKept();
    const list = await readDesigns(ed);
    if (!list?.write) ed.toast(list?.why || t('Open a house first.'));
    else { await run(list.write, list); ok = true; }
  } catch (e) { ed.toast(t('This house cannot be tried: {n}', { n: (e as Error).message })); }
  await readDesigns(ed);
  designsHost()?.redraw();
  return ok;
}

const redraw = () => designsHost()?.redraw();

/** Choose what to try on a spot and put it there. `at`: the point clicked for a new spot. */
export async function addChoice(ed: Editor, spot: Spot | null, at: P | null): Promise<void> {
  const list = await readDesigns(ed);
  if (!list?.write) return ed.toast(list?.why || t('Open a house first.'));
  const current = spot && (spot.choices.find((c) => c.file === shownFiles(ed)[spot.name]) ?? spot.choices[0]);
  const place = current ? placeOf(ed, current) : null;
  const where = at ?? place?.at;
  if (!where) return;
  const raw = ed.fileDoc!.raw(), taken = spots(ed).map((s) => s.name);
  const asked = await askWhat(ed, { spot: spot ? null : freeSpotName(raw, taken, t('New house')), at: spot?.name ?? '', rot: place?.rot ?? 0, alternatives: list.entries.filter((e) => !e.alt.building) });
  if (!asked) return;
  const name = spot ? spot.name : freeSpotName(raw, taken, asked.spot);
  let made = '';
  await files(ed, async (write, now) => {
    const file = fileName(now, name, asked.title);
    const alt = tryDesign(ed.fileDoc!.toString(), { name: file, title: asked.title, spot: name, at: [where[0], where[1]], rot: asked.rot, source: asked.source, say: templateSay() });
    made = (await write.add(alt)).file;
  });
  if (made && await showDesign(ed, name, made) && ed.vp.site) siteBuildings(ed).pick(name);
}

/** "Try a house here…": click the spot, then choose what to try on it. */
export function tryHouse(ed: Editor): void {
  const host = housesHost();
  if (!ed.doc || !host) return;
  host.setSite();
  host.setView('plan');
  host.setTool('select');
  const stop = () => {
    removeEventListener('pointerdown', down, true);
    removeEventListener('pointerup', up, true);
    removeEventListener('keydown', key, true);
    banner.remove();
  };
  const onCanvas = (ev: Event) => ev.target instanceof HTMLCanvasElement && ed.vp.el.contains(ev.target);
  let pressed: [number, number] | null = null;
  const down = (ev: PointerEvent) => {
    if (!onCanvas(ev) || ev.button !== 0) return;
    pressed = [ev.clientX, ev.clientY];
    ev.stopImmediatePropagation();
    ev.preventDefault();
  };
  const up = (ev: PointerEvent) => {
    if (!pressed || !onCanvas(ev)) return;
    ev.stopImmediatePropagation();
    pressed = null;
    const p = ed.vp.sitePoint(ev, ed.house?.site);
    if (!p) return;
    stop();
    const step = ev.altKey ? 0 : ed.gridStep, snap = (v: number) => Math.round((step > 0 ? Math.round(v / step) * step : v) * 1000) / 1000;
    void addChoice(ed, null, [snap(p[0]), snap(p[1])]);
  };
  const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); stop(); } };
  document.getElementById('try-banner')?.remove();
  const banner = h('div', { id: 'try-banner', role: 'status' }, h('span', {}, t('Click on the plan where the house should stand.')), button(t('Cancel'), 'cancel-spot', () => stop()));
  document.getElementById('viewport')!.append(banner);
  addEventListener('pointerdown', down, true);
  addEventListener('pointerup', up, true);
  addEventListener('keydown', key, true);
}

/** Make this choice part of the house: one step of undo. The other spots stay as they were shown. */
async function choose(ed: Editor, spot: Spot, e: AltEntry): Promise<void> {
  await designsKept();
  const list = await readDesigns(ed);
  const now = list?.entries.find((x) => x.file === e.file);
  if (!now || !ed.doc) return;
  const limits = ((ed.fileDoc!.raw() as any)?.site?.limits ?? []) as { name: string; buildings: string[] }[];
  const free = limits.some((l) => l.buildings.includes(spot.name)) ? [] : limits;
  const boxes = free.map((l) => { const c = h('input', { type: 'checkbox', value: l.name, 'data-try-limit': l.name }) as HTMLInputElement; c.checked = true; return c; });
  const dialog = h('dialog', { class: 'sheet-dialog ask-dialog', 'aria-labelledby': 'try-choose-title' }) as HTMLDialogElement;
  const go = button(t('Choose it'), 'choose-ok', () => { dialog.returnValue = 'ok'; dialog.close('ok'); }, 'primary');
  dialog.append(h('h3', { id: 'try-choose-title' }, t('Make “{name}” part of the house?', { name: altTitle(now.alt) })),
    h('p', {}, t('It is added at {spot}, where it stands now. Nothing else in the house changes. Undo takes it back. The house file changes when you save.', { spot: spot.name })),
    ...(boxes.length ? [h('p', {}, t('Also name it in these limits, so that it is checked from now on:')), ...boxes.map((c) => h('label', { class: 'check-row' }, c, c.value))] : []),
    h('div', { class: 'actions' }, button(t('Cancel'), 'cancel-choose', () => dialog.close()), go));
  dialog.onkeydown = (x) => x.stopPropagation();
  const answer = new Promise<boolean>((done) => { dialog.onclose = () => { dialog.remove(); done(dialog.returnValue === 'ok'); }; });
  document.body.append(dialog);
  dialog.showModal();
  if (!await answer) return;
  const others = Object.entries(shownFiles(ed)).filter(([b]) => b !== spot.name);
  try {
    ed.leaveDesigns();
    const from = ed.doc.toString(), merged = mergeDesign(now.alt, altHouseText(now.alt), from);
    if (merged.text === undefined) throw new Error(t('The house has changed in the same places.'));
    const doc = HouseDocument.parse(merged.text);
    for (const c of boxes.filter((b) => b.checked)) {
      const l = limits.find((x) => x.name === c.value)!;
      applyCommands(doc, [{ op: 'limit.set', name: l.name, buildings: [...l.buildings, spot.name] } as unknown as EditCommand]);
    }
    ed.takeAlternative(doc.toString(), from, t('Chose the house “{name}” at {spot}', { name: altTitle(now.alt), spot: spot.name }));
    for (const [b, file] of others) await showDesign(ed, b, file);
    ed.toast(t('“{name}” is now part of the house. Save to keep it; undo takes it back.', { name: altTitle(now.alt) }));
  } catch (x) { ed.toast(t('It could not be chosen: {n}', { n: (x as Error).message })); }
  redraw();
}

async function removeChoices(ed: Editor, spot: Spot, choices: AltEntry[], all: boolean): Promise<void> {
  const title = all ? t('Remove the spot {name}?', { name: spot.name }) : t('Delete “{name}”?', { name: altTitle(choices[0]!.alt) });
  const text = all ? tn(choices.length, 'Its one choice is deleted. The house is not changed.', 'Its {n} choices are deleted. The house is not changed.') : t('The house is not changed.');
  if (!await askConfirm(title, text, t('Delete'), true)) return;
  if (choices.some((c) => shownFiles(ed)[spot.name] === c.file)) await showDesign(ed, spot.name, null);
  await files(ed, async (write, list) => {
    for (const c of choices) { const e = list.entries.find((x) => x.file === c.file); if (e) await write.remove(e); }
  });
}

/** The buildings an old whole-house alternative adds, each made a house to try. */
async function useHouses(ed: Editor, from: AltEntry): Promise<void> {
  const real = () => ed.fileDoc!.toString();
  const altText = altHouseText(from.alt), added = housesOfAlternative(real(), altText);
  let made = 0;
  await files(ed, async (write, list) => {
    const known: { spot: string; at: StandingHouse; title: string }[] = spots(ed).flatMap((s) => s.choices.flatMap((c) => { const p = placeOf(ed, c); return p ? [{ spot: s.name, at: p, title: altTitle(c.alt) }] : []; }));
    const entries = [...list.entries];
    for (const house of added) {
      const near = known.find((k) => overlaps(k.at, house)) ?? known.find((k) => k.spot.toLowerCase() === house.building.toLowerCase());
      const spot = near?.spot ?? freeSpotName(ed.fileDoc!.raw(), known.map((k) => k.spot), house.building);
      const own = titleOfAlternative(from.alt, altTitle(from.alt)), title = (added.length > 1 ? `${own}: ${house.building}` : own).slice(0, 80);
      if (known.some((k) => k.spot === spot && k.title === title)) continue;
      const file = fileName({ ...list, entries }, spot, title);
      const alt = tryDesign(real(), { name: file, title, spot, at: house.at, rot: house.rot, source: { kind: 'text', text: altText, building: house.building } });
      entries.push(await write.add(alt));
      known.push({ spot, at: house, title });
      made++;
    }
  });
  ed.toast(made ? tn(made, 'One house to try was made from “{name}”. The alternative is unchanged.', '{n} houses to try were made from “{name}”. The alternative is unchanged.', { name: altTitle(from.alt) })
    : t('Its houses are already among those you try.'));
}

// How many houses an old whole-house alternative has that the house does not (#748). The alternative is read once (it
// is as large as the house, and there may be several); after an edit only the names of the house's own buildings are
// looked at again. Before, every edit read the house and each alternative anew while the House tab was open (#776).
const adding = new Map<string, string[] | null>();      // by alternative: the buildings standing in it; null: unreadable
let mine: { doc: unknown; revision: number; have: Set<string> | null } | null = null;
function addedCount(ed: Editor, e: AltEntry): number {
  const key = `${ed.session}|${e.file}|${e.raw.length}`;
  if (!adding.has(key)) {
    let names: string[] | null = null;
    try { names = stage('read an alternative', () => standing(loadHouse(altHouseText(e.alt), { lenient: true }).house).map((s) => s.building)); } catch { names = null; }
    if (adding.size > 60) adding.clear();
    adding.set(key, names);
  }
  const names = adding.get(key);
  if (!names?.length) return 0;
  if (mine?.doc !== ed.fileDoc || mine.revision !== ed.revision) {
    let have: Set<string> | null = null;
    try { have = new Set(ed.fileDoc!.house().floors.map((f) => f.building).filter((b): b is string => !!b)); } catch { have = null; }
    mine = { doc: ed.fileDoc, revision: ed.revision, have };
  }
  // a house that does not read as it is: as before, read leniently with the alternative
  if (!mine.have) { try { return housesOfAlternative(ed.fileDoc!.toString(), altHouseText(e.alt)).length; } catch { return 0; } }
  return names.filter((b) => !mine!.have!.has(b)).length;
}

function spotBlock(ed: Editor, spot: Spot, write: boolean): HTMLElement {
  const shown = shownFiles(ed)[spot.name], current = spot.choices.find((c) => c.file === shown) ?? null;
  const group = `try-${spot.name}`;
  const choice = (e: AltEntry | null) => {
    const r = h('input', { type: 'radio', name: group, 'data-try-choice': e?.file ?? '' }) as HTMLInputElement;
    r.checked = (e?.file ?? null) === (current?.file ?? null);
    r.onchange = () => void showDesign(ed, spot.name, e?.file ?? null).then(redraw);
    const size = e && sizeOf(ed, e);
    return h('li', {}, h('label', {}, r, h('span', {}, e ? altTitle(e.alt) : t('Nothing here'))),
      ...(size ? [h('small', {}, sizeWords(size[0], size[1]))] : []));
  };
  const out = h('div', { class: 'try-spot', 'data-spot': spot.name, role: 'group', 'aria-label': spot.name }, h('h5', {}, spot.name),
    h('ul', { class: 'try-choices' }, choice(null), ...spot.choices.map(choice)));
  const actions = h('div', { class: 'actions' });
  if (current) {
    actions.append(button(t('Move and turn'), 'move', () => { const host = housesHost(); host?.setSite(); host?.setView('plan'); host?.setTool('select'); siteBuildings(ed).pick(spot.name); }, '', spot.name));
    if (write) actions.append(button(t('Choose…'), 'choose', () => void choose(ed, spot, current), 'primary', spot.name));
    if (hasMyHouses()) actions.append(button(t('Save to My houses'), 'keep', () => void keepHouse(ed, ed.doc!.toString(), spot.name, altTitle(current.alt), redraw), '', spot.name));
  }
  if (write) {
    actions.append(button(t('Add another house here…'), 'another', () => void addChoice(ed, spot, null), '', spot.name));
    if (current) actions.append(button(t('Delete this choice…'), 'delete', () => void removeChoices(ed, spot, [current], false), 'danger', spot.name));
    actions.append(button(t('Remove the spot…'), 'remove-spot', () => void removeChoices(ed, spot, spot.choices, true), 'danger', spot.name));
  }
  out.append(actions);
  const house = current && docHouse(ed), figures = house && houseFigures(house, spot.name);
  if (figures) out.append(h('div', { class: 'design-figures' }, figures));
  return out;
}

/** The section; null when there is nothing to show (in the House tab of a house where nothing is being tried). */
export function tryoutSection(ed: Editor): HTMLElement | null {
  if (!ed.fileDoc || !ed.source) return null;
  const { list, error } = designList(ed), all = spots(ed);
  const others = list?.write ? list.entries.filter((e) => !e.alt.building && addedCount(ed, e) > 0) : [];
  if (!all.length && !others.length && !ed.vp.site) return null;
  const out = h('section', { class: 'try-houses', 'aria-label': t('Houses you are trying') }, h('h4', {}, t('Houses you are trying')));
  if (error) { out.append(h('p', { class: 'err', role: 'alert' }, error)); return out; }
  if (!list) { out.append(h('p', { class: 'sub' }, t('Reading…'))); return out; }
  if (!all.length) out.append(h('p', { class: 'sub' }, t('See how other houses would look on the plot, without changing your house.')));
  if (!list.write) out.append(h('p', { class: 'alt-why' }, list.why));
  for (const s of all) out.append(spotBlock(ed, s, !!list.write));
  const house = docHouse(ed), names = all.map((s) => s.name);
  if (house && names.some((n) => house.floors.some((f) => f.building === n))) {
    out.append(h('p', { class: 'try-total', 'data-try-total': '' }, totalWords(house, names)));
    const limits = triedLimits(house, names.filter((n) => house.floors.some((f) => f.building === n)));
    if (limits) out.append(h('h5', {}, t('Limits')), limits);
  }
  const choices = all.reduce((n, s) => n + s.choices.length, 0);
  const actions = h('div', { class: 'actions' });
  if (list.write) actions.append(button(t('Try a house here…'), 'try', () => tryHouse(ed), 'primary'));
  if (choices > 1) actions.append(button(t('Compare as pictures…'), 'compare', () => openCompare(ed, all)));
  out.append(actions);
  if (others.length) {
    out.append(h('h5', {}, t('From your alternatives')), h('ul', { class: 'try-from' }, ...others.map((e) => h('li', { 'data-alternative': e.file },
      h('span', {}, tn(addedCount(ed, e), '“{name}” has one house your house does not have.', '“{name}” has {n} houses your house does not have.', { name: altTitle(e.alt) })),
      button(t('Use its houses as designs'), 'use', () => void useHouses(ed, e), '', altTitle(e.alt))))));
  }
  return out;
}
