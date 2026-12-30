// How a device looks (#459): the names and pictures of core/device-looks.ts, the rest of the catalogue as looks, and
// the chooser shown in "Place devices" and in Properties: the looks that suit the device first, "More…" for all of
// them with a search, and "Create with AI…" when an AI is connected. Nothing is changed here: the chooser only says
// what was picked.
import { deviceLooks, lampLooks, LOOKS, suggestLooks, type Look } from '../core/device-looks.ts';
import { lampPairs } from '../core/ops/rest.ts';
import { changeLampLook, changeLookCommand } from '../core/ops/place-guide.ts';
import type { GuideKind } from '../core/placement-guide.ts';
import type { Editor, Selection } from './editor.ts';
import type { ModelSpec } from '../core/model-spec.ts';
import { HOUSE_MODEL } from '../core/model-spec.ts';
import { CATALOGUE, LIBRARY_MODELS } from './catalogue.ts';
import { modelName } from './model-names.ts';
import { openFurnitureAI } from './ai-furniture.ts';
import { canCreateFurniture } from './library.ts';
import { modelPicture } from './model-view.ts';
import { houseModelFor, myModels } from './my-models.ts';
import { thumbUrl } from './thumbs.ts';
import { h } from './panel.ts';
import { msg, t } from './i18n.ts';
import { applyCommands, type EditCommand } from './commands.ts';

/** A look, and for a piece of the person's own (#418) the description that goes into the house with it. */
export interface ChosenLook extends Look { piece?: { id: string; spec: ModelSpec } }

const NAMES: Record<string, string> = {
  'lamp:ceiling': msg('Ceiling lamp'), 'lamp:spots': msg('Recessed spots'), 'lamp:pendant': msg('Pendant lamp'), 'lamp:chandelier': msg('Chandelier'),
  'lamp:crystal': msg('Crystal lamp'), 'lamp:floor': msg('Floor lamp'), 'lamp:table': msg('Table lamp'), 'lamp:mushroom': msg('Mushroom lamp'),
  'lamp:ball': msg('Globe lamp'), 'lamp:window': msg('Window lamp'), 'lamp:candles': msg('Candle bridge'), 'lamp:wall': msg('Wall lamp'),
  'lamp:lantern': msg('Outdoor lantern'), 'lamp:bollard': msg('Garden post light'), 'lamp:string': msg('String lights'), 'lamp:spot': msg('Garden spotlight'),
  'lamp:strip': msg('LED strip'),
  'device:tv': msg('TV on the wall'), 'device:tv-stand': msg('TV on a stand'), 'device:tv-old': msg('Old TV'), 'device:monitor': msg('Computer screen'),
  'device:speaker': msg('Small speaker'), 'device:speaker-shelf': msg('Shelf speaker'), 'device:speaker-floor': msg('Floor speaker'), 'device:soundbar': msg('Soundbar'),
  'device:radio': msg('Radio'), 'device:media-box': msg('Media box'), 'device:receiver': msg('Receiver'), 'device:turntable': msg('Record player'),
  'device:camera': msg('Camera'), 'device:doorbell': msg('Doorbell'),
  'device:radiator': msg('Radiator'), 'device:wall-unit': msg('Wall heat pump'), 'device:thermostat': msg('Thermostat'), 'device:water-heater': msg('Water heater'),
  'device:heat-pump': msg('Heat pump cabinet'),
  'device:plug': msg('Smart plug'), 'device:washer': msg('Washing machine'), 'device:dryer': msg('Tumble dryer'), 'device:dishwasher': msg('Dishwasher'),
  'device:coffee': msg('Coffee machine'), 'device:microwave': msg('Microwave'), 'device:kettle': msg('Kettle'), 'device:fridge': msg('Fridge'),
  'device:ceiling-fan': msg('Ceiling fan'), 'device:fan': msg('Standing fan'), 'device:dehumidifier': msg('Dehumidifier'), 'device:vacuum': msg('Robot vacuum'),
  'device:small-box': msg('Small box on the wall'), 'device:siren': msg('Siren'), 'device:panel': msg('Electrical panel'), 'device:ev-charger': msg('Car charger'),
  'device:home-battery': msg('Home battery'), 'device:inverter': msg('Solar inverter'), 'device:power-meter': msg('Electricity meter'),
  'device:3d-printer': msg('3D printer'), 'device:server-rack': msg('Server rack'), 'device:nas': msg('Network storage (NAS)'), 'device:network-switch': msg('Network switch'), 'device:ups': msg('UPS (backup power)'),
  'device:car': msg('Car'), 'device:mower': msg('Robot mower'), 'device:mower-dock': msg('Mower dock'), 'device:garden-tap': msg('Garden tap'), 'device:valve': msg('Valve'),
};

export function lookName(l: ChosenLook): string {
  if (NAMES[l.id]) return t(NAMES[l.id]!);
  if (l.piece) return l.piece.spec.name;
  if (l.id.startsWith('type:')) return t(CATALOGUE.find((c) => c.type === l.type)?.name ?? l.type!);
  return LIBRARY_MODELS.some((m) => m.model === l.model) ? modelName(l.model!) : l.id;
}

// pictures of the looks the catalogue has none for: 24 x 24, stroked
const GLYPHS: Record<string, string> = {
  'lamp:spots': 'M3 5h18M7 5v3M17 5v3M5 14l2-4M9 14l-2-4M15 14l2-4M19 14l-2-4',
  'lamp:chandelier': 'M12 3v10M4 11c0 6 16 6 16 0M4 11V8M20 11V8M9 15V9M15 15V9',
  'lamp:crystal': 'M12 3v4M6 7h12l-2 7H8zM8 14l4 6 4-6',
  'lamp:lantern': 'M8 8h8l-1 10H9zM7 8l5-4 5 4M12 18v3',
  'lamp:bollard': 'M10 9h4v12h-4zM9 9h6l-3-4z',
  'lamp:string': 'M3 7c5 6 13 6 18 0M7 11v3M12 12v3M17 11v3',
  'lamp:strip': 'M3 9h18v3H3zM6 15l-1 3M12 15v3M18 15l1 3',
  'device:soundbar': 'M2 10h20v5H2zM6 12.5h.1M18 12.5h.1M10 12.5h4',
  'device:media-box': 'M5 10h14v6H5zM8 13h.1',
  'device:receiver': 'M3 8h18v9H3zM7 12.5h.1M12 12.5h6M5 17v2M19 17v2',
  'device:turntable': 'M3 6h18v12H3zM14 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 8v6',
  'device:camera': 'M4 8h12v8H4zM16 11l5-3v8l-5-3',
  'device:doorbell': 'M8 3h8v18H8zM12 14a2 2 0 1 0 0 4 2 2 0 0 0 0-4M10 7h4',
  'device:wall-unit': 'M3 6h18v7H3zM6 10h12M7 16l-1 3M12 16v3M17 16l1 3',
  'device:thermostat': 'M5 5h14v14H5zM9 12h6M12 9v6',
  'device:water-heater': 'M7 3h10v16H7zM9 19v2M15 19v2M10 14h4',
  'device:plug': 'M6 6h12v12H6zM10 10v3M14 10v3',
  'device:fan': 'M12 10a5 5 0 1 0 0-8 5 5 0 0 0 0 8M12 10v11M8 21h8',
  'device:vacuum': 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M9 8h6',
  'device:small-box': 'M7 7h10v10H7zM12 11v2',
  'device:siren': 'M7 18v-6a5 5 0 0 1 10 0v6M4 18h16M12 2v2M4 6l2 2M20 6l-2 2',
  'device:valve': 'M3 15h18M12 15V8M8 8h8',
};

export function lookPicture(l: ChosenLook): Element {
  const url = l.piece ? modelPicture(l.piece.spec) : l.thumb ? thumbUrl(l.thumb) : null;
  if (url) return h('img', { class: 'look-pic', src: url, alt: '', loading: 'lazy', draggable: 'false' });
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('class', 'look-pic glyph');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', GLYPHS[l.id] ?? 'M4 8h16v11H4zM4 8l3-4h10l3 4');
  svg.append(path);
  return svg;
}

const myLook = (id: string, spec: ModelSpec): ChosenLook => ({ id: `my:${id}`, type: 'box', model: `${HOUSE_MODEL}${id}`, size: spec.size, sized: true, z: 0, piece: { id, spec } });

/** Every look for the "More…" list: a lamp takes the lamp kinds and lamp models, a device the whole catalogue. */
export function allLooks(family: 'lamp' | 'device'): ChosenLook[] {
  const mine = myModels().map((e) => myLook(e.id, e.spec));
  const library = LIBRARY_MODELS.filter((m) => family === 'device' || m.category === 'Lamps')
    .map((m): ChosenLook => ({ id: m.model, type: 'box', model: m.model, size: m.size, thumb: m.model, z: m.z ?? 0 }));
  if (family === 'lamp') return [...lampLooks(), ...library, ...mine];
  const types = CATALOGUE.map((c): ChosenLook => ({ id: `type:${c.type}`, type: c.type, size: c.size!, thumb: c.type, z: 0 }));
  return [...deviceLooks(), ...types, ...library, ...mine];
}

/** The commands to run first so `look` can be used in this house (a piece of the person's own goes into it), and the
 *  look as it is then. */
export function lookInHouse(raw: any, look: ChosenLook): { before: EditCommand[]; look: Look } {
  if (!look.piece) return { before: [], look };
  const { model, add } = houseModelFor(raw, look.piece.id, look.piece.spec);
  return { before: add ? [add] : [], look: { ...look, model } };
}

/** The look a placed lamp or device has now, when it is one there is a name for. */
export function currentLook(raw: any, list: 'lamps' | 'devices', item: any): ChosenLook | null {
  if (list === 'lamps') return item.mesh === false ? null : LOOKS[`lamp:${item.kind ?? 'ceiling'}`] ?? null;
  const type = String(item.type ?? 'box'), model = item.model as string | undefined;
  if (model?.startsWith(HOUSE_MODEL)) {
    const id = model.slice(HOUSE_MODEL.length), spec = raw?.models?.[id];
    return spec ? myLook(id, spec) : null;
  }
  const same = deviceLooks().filter((l) => (model ? l.model === model : !l.model && l.type === type) && (model || !l.sized || String(item.size) === String(l.size)));
  return same.find((l) => l.kind === item.kind) ?? same[0] ?? allLooks('device').find((l) => (model ? l.model === model : l.id === `type:${type}`)) ?? null;
}

/** The library model or own piece a lamp is drawn as. */
function modelLook(raw: any, item: any): ChosenLook | null {
  const model = String(item.model ?? '');
  if (model.startsWith(HOUSE_MODEL)) return currentLook(raw, 'devices', item);
  return allLooks('lamp').find((l) => !l.lamp && l.model === model) ?? currentLook(raw, 'devices', item);
}

export interface ChooserOptions {
  family: 'lamp' | 'device';
  /** The looks that suit it, best first; "More…" holds the rest. */
  suggested: ChosenLook[];
  current: ChosenLook | null;
  /** What the chooser is for, as a screen reader says it. */
  label: string;
  pick(look: ChosenLook): void;
  /** Escape. */
  close(): void;
}

const GUIDE_KIND: Record<string, GuideKind | null> = {
  screen: 'screen', speaker: 'speaker', turntable: 'speaker', camera: 'camera', heat: 'heat', heatpump: 'heat', running: 'running', fridge: 'running',
  mower: 'mower', water: 'water', meter: 'meter', charger: 'meter', car: 'meter', battery: 'meter', inverter: 'meter', lift: null, listening: null, slide: null,
};
/** Network equipment (#860): any look may draw it, but it stays what it is to the radio coverage. */
const KEEPS_KIND = new Set(['access_point', 'router', 'coordinator', 'border_router']);

/** What to suggest looks as. A device written without a kind goes by the furniture it is drawn as. */
function guideKind(item: any): GuideKind | null | undefined {
  if (KEEPS_KIND.has(String(item.kind))) return 'meter';
  if (item.kind === undefined) return deviceLooks().find((l) => l.type === item.type && l.kind)?.kind as GuideKind | undefined ?? 'meter';
  return GUIDE_KIND[String(item.kind)];
}

/** The object whose chooser is open in Properties. */
const openFor = new WeakMap<Editor, string>();

/** Properties: how a placed lamp or device looks, and "Change look…", which keeps its place and its entity. */
export function lookSection(ed: Editor, s: Selection, item: any, redraw: () => void): HTMLElement | null {
  const list = s.path[2] as 'lamps' | 'devices', id = s.uid;
  const pair = id && (s.path[2] === 'furniture' || (list === 'lamps' && item.mesh === false)) ? lampPairs(ed.raw).get(id) : undefined;     // a lamp drawn as a model
  if (!id || (!pair && ((list !== 'lamps' && list !== 'devices') || (list === 'lamps' && item.mesh === false)))) return null;
  const lamp = !!pair || list === 'lamps', kind = lamp ? 'lamp' : guideKind(item);
  if (!kind) return null;
  const current = pair ? modelLook(ed.raw, pair.item) : currentLook(ed.raw, list, item);
  if (pair) item = pair.lamp;
  const open = openFor.get(ed) === id;
  const change = h('button', { type: 'button', class: 'look-change', 'data-k': 'look-change', 'aria-expanded': String(open) }, t('Change look…')) as HTMLButtonElement;
  const again = () => { redraw(); document.querySelector<HTMLElement>('[data-k="look-change"]')?.focus(); };
  const close = () => { openFor.delete(ed); again(); };
  change.onclick = () => { if (open) return close(); openFor.set(ed, id); redraw(); document.querySelector<HTMLElement>('.look-section .look-choice, .look-section button.look-more')?.focus(); };
  const section = h('div', { class: 'sec look-section' }, h('h4', {}, t('Look')),
    h('div', { class: 'look-now' }, ...(current ? [lookPicture(current), h('span', {}, lookName(current))] : []), change));
  if (pair) {           // what is seen and the light in it are two entries: the way from one to the other
    const other = id === pair.itemId ? pair.lampId : pair.itemId;
    const go = h('button', { type: 'button', class: 'look-light' }, id === pair.itemId ? t('Light and Home Assistant…') : t('Select the lamp')) as HTMLButtonElement;
    go.onclick = () => ed.select(ed.selectionFrom({ uid: other }));
    section.append(h('div', { class: 'actions' }, go));
  }
  if (open) {
    const suggested = suggestLooks({ kind, name: String(item.name ?? ''), entity: String(item.entity ?? '') });
    section.append(lookChooser({
      family: lamp ? 'lamp' : 'device', suggested, current, label: t('Look'),
      close,
      pick: (chosen) => {
        const placed = lookInHouse(ed.raw, chosen), before = placed.before;
        const look = KEEPS_KIND.has(String(item.kind)) ? { ...placed.look, kind: undefined } : placed.look;
        const floor = ed.raw.floors?.[s.path[1] as number];
        const change = lamp ? changeLampLook(ed.raw, floor, id, look) : { commands: [changeLookCommand(ed.raw, floor, id, 'devices', item, look)], at: 0 };
        openFor.delete(ed);
        let now: unknown;
        if (ed.edit((d) => { now = applyCommands(d, [...before, ...change.commands as unknown as EditCommand[]])[before.length + change.at]?.id; }) && typeof now === 'string' && now !== id) ed.select(ed.selectionFrom({ uid: now }));
        again();
      },
    }));
  }
  return section;
}

export function lookChooser(o: ChooserOptions): HTMLElement {
  const root = h('div', { class: 'look-chooser', role: 'group', 'aria-label': o.label });
  const choice = (l: ChosenLook) => {
    const b = h('button', { type: 'button', class: 'look-choice', 'data-look': l.id, 'aria-pressed': String(l.id === o.current?.id) }, lookPicture(l), h('span', {}, lookName(l))) as HTMLButtonElement;
    b.onclick = () => o.pick(l);
    return b;
  };
  const near = h('div', { class: 'look-grid' }, ...o.suggested.map(choice));
  const more = h('button', { type: 'button', class: 'look-more', 'aria-expanded': 'false' }, t('More…'));
  const all = h('div', { class: 'look-all', hidden: '' });
  more.onclick = () => {
    const open = all.hidden;
    all.hidden = !open;
    near.hidden = open;
    more.setAttribute('aria-expanded', String(open));
    if (!open) return;
    const list = allLooks(o.family);
    const search = h('input', { type: 'search', class: 'look-search', placeholder: t('Search'), 'aria-label': t('Search looks') }) as HTMLInputElement;
    const grid = h('div', { class: 'look-grid' });
    const none = h('p', { class: 'sub', role: 'status' });
    const show = () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = list.filter((l) => words.every((w) => `${lookName(l)} ${l.id}`.toLowerCase().includes(w)));
      grid.replaceChildren(...hits.map(choice));
      none.textContent = hits.length ? '' : t('Nothing matches.');
    };
    search.oninput = show;
    search.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); grid.querySelector('button')?.click(); } };
    all.replaceChildren(search, grid, none);
    show();
    search.focus();
  };
  const actions = h('div', { class: 'actions' }, more);
  if (canCreateFurniture()) {
    const ai = h('button', { type: 'button', class: 'look-ai' }, t('Create with AI…'));
    // only what kind of thing it is goes into the words, which the person sees and can change before sending
    ai.onclick = () => void openFurnitureAI((kept) => o.pick(myLook(kept.entry.id, kept.entry.spec)), undefined, lookName(o.current ?? o.suggested[0]!));
    actions.append(ai);
  }
  root.append(near, all, actions);
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    o.close();
  });
  return root;
}
