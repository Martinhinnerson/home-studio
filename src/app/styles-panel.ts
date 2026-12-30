// The home styles in the House tab (#978): a card for each style of library/styles, with its picture and its colours;
// the whole house or the rooms chosen; Preview shows the house with it until it is stopped, Apply puts it on as one
// step of undo, and Keep as an alternative keeps the house with it beside the house (an alternative of the look only).
// What a style leaves as it is (kept by the owner, marked confirmed, linked to Home Assistant, outdoors) is said.
// Furnish a room… opens layouts for one room with the style's furniture (furnish-layouts.ts, #977).
// Loaded with import() by styles-fold.ts when the fold is opened; the styles and their pictures are fetched then
// (library/styles/editor, written by tools/styles/pictures.ts).
import modelIndex from '../../library/models/index.json';
import { parseStyle, type HomeStyle, type StyleMaterial } from '../core/home-style.ts';
import { normalize } from '../core/normalize.ts';
import { planStyle, type StyleKept, type StylePlan } from '../core/style-apply.ts';
import { LIBRARY } from '../geom/materials.ts';
import { keepLook } from './alternatives-panel.ts';
import { applyCommands, stageCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { lang, t, tn } from './i18n.ts';

/** An element: functions become handlers, true and false set `checked` and `disabled` (or the attribute), the rest attributes. */
function h(tag: string, props: Record<string, unknown> = {}, ...kids: (string | Node)[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === 'function') (e as any)[k] = v;
    else if (typeof v === 'boolean') { if (k === 'checked' || k === 'disabled') (e as any)[k] = v; else e.setAttribute(k, String(v)); }
    else if (v !== undefined && v !== null) e.setAttribute(k, String(v));
  }
  e.append(...kids);
  return e;
}
/** Focus what was there before the part was drawn again. */
const focusAgain = (selector: string) => document.querySelector<HTMLElement>(`#properties details.styles ${selector}`)?.focus();

interface Card { style: HomeStyle; picture: string }
interface State {
  session: number;
  cards: Card[] | null; error: string;
  chosen: string | null;
  /** whole: every room; otherwise the room keys chosen */
  whole: boolean; rooms: Set<string>;
  previewing: boolean;
}
let state: State | null = null;
let reading: Promise<Card[]> | null = null;
const roles = new Map((modelIndex.models as { id: string; roles?: Record<string, unknown> }[]).map((m) => [m.id, Object.keys(m.roles ?? {})]));

const stateOf = (ed: Editor): State => {
  if (state?.session !== ed.session) { if (state?.previewing) ed.hold(null); state = { session: ed.session, cards: state?.cards ?? null, error: '', chosen: null, whole: true, rooms: new Set(), previewing: false }; }
  return state;
};

/** The styles with their pictures, fetched once. */
function cards(): Promise<Card[]> {
  reading ??= (async () => {
    const base = new URL('library/styles/editor/', location.href);
    const r = await fetch(new URL('index.json', base));
    if (!r.ok) throw Error(`${r.status} ${r.statusText}`);
    const index = await r.json() as { styles: { style: unknown; picture: { file: string; hash: string } }[] };
    const out: Card[] = [];
    for (const e of index.styles) {
      const p = parseStyle(JSON.stringify(e.style));
      if (p.ok) out.push({ style: p.style, picture: new URL(`${e.picture.file}?v=${e.picture.hash.slice(0, 8)}`, base).href });
    }
    return out;
  })();
  reading.catch(() => { reading = null; });
  return reading;
}

const named = (s: { name?: string; names?: Record<string, string> }, fallback = ''): string => s.names?.[lang] ?? s.name ?? fallback;
const colourOf = (m: StyleMaterial | undefined): { color: string; name: string } | null => {
  if (m === undefined) return null;
  if (typeof m !== 'string') return { color: m.color, name: named(m, m.color) };
  const l = LIBRARY[m];
  return l ? { color: l[1], name: t(l[0]) } : null;
};
/** The colours a card shows: walls, floor, kitchen fronts and worktop, the sofa and the cushions. */
function swatches(s: HomeStyle): { color: string; name: string; what: string }[] {
  const d = s.rooms.default, out: { color: string; name: string; what: string }[] = [];
  const add = (m: StyleMaterial | undefined, what: string) => { const c = colourOf(m); if (c) out.push({ ...c, what }); };
  add(d.walls, t('Walls')); add(d.floor, t('Floor|surface')); add(s.kitchen.fronts, t('Kitchen fronts')); add(s.kitchen.worktop, t('Worktop'));
  add(s.textiles.sofa, t('Sofa'));
  for (const c of s.textiles.cushions ?? []) add(c, t('Cushions|loose'));
  return out.slice(0, 8);
}

/** The plan for the drawn house (an alternative being edited, or the house). */
function planOn(ed: Editor, s: State, style: HomeStyle, raw: any = ed.doc?.raw()): StylePlan | null {
  if (!raw) return null;
  const copy = structuredClone(raw);
  return planStyle(copy, normalize(copy), style, { modelRoles: roles, ...(s.whole ? {} : { rooms: [...s.rooms] }) });
}
const apply = (ops: StylePlan['ops']) => (d: Parameters<typeof applyCommands>[0]) => { applyCommands(d, ops as EditCommand[], false, { maxOps: ops.length }); };

function showPreview(ed: Editor, s: State, style: HomeStyle | undefined): void {
  if (!s.previewing || !style) { ed.hold(null); return; }
  let plan: StylePlan | null = null;
  try { plan = planOn(ed, s, style); } catch (e) { ed.toast((e as Error).message); }
  if (!plan?.ops.length) { ed.hold(null); return; }
  ed.hold({ key: `style ${style.id} ${s.whole ? '*' : [...s.rooms].join(',')} ${ed.fileDoc?.toString().length ?? 0} ${ed.revision}`, apply: apply(plan.ops) });
}
function stopPreview(ed: Editor, s: State): void {
  if (!s.previewing) return;
  s.previewing = false;
  ed.hold(null);
}

const CSS = `
details.styles .style-scope { border: 0; padding: 0; margin: 6px 0; display: flex; flex-wrap: wrap; gap: 4px 14px; }
details.styles .style-scope legend { font-weight: 600; padding: 0; margin-bottom: 2px; }
details.styles .style-rooms { display: flex; flex-wrap: wrap; gap: 2px 12px; margin: 0 0 6px; padding: 0; list-style: none; }
details.styles .style-cards { list-style: none; margin: 6px 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); grid-auto-flow: dense; gap: 8px; }
details.styles .style-cards > li.style-chosen-row { grid-column: 1 / -1; }
details.styles .style-card { display: flex; flex-direction: column; align-items: stretch; gap: 4px; width: 100%; padding: 4px; text-align: left; border: 1px solid var(--line); border-radius: 8px; background: none; color: inherit; font: inherit; cursor: pointer; }
details.styles .style-card[aria-pressed=true] { border: 2px solid var(--btn-on); padding: 3px; }
details.styles .style-card img { width: 100%; height: auto; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 5px; background: var(--soft); display: block; }
details.styles .style-card strong { font-size: 13px; line-height: 1.25; overflow-wrap: anywhere; }
details.styles .swatches { display: flex; gap: 3px; flex-wrap: wrap; }
details.styles .swatches span { width: 14px; height: 14px; border-radius: 3px; border: 1px solid rgba(0,0,0,.18); }
details.styles .style-chosen { border: 2px solid var(--btn-on); border-radius: 8px; padding: 6px 8px; }
details.styles .style-chosen h4 { margin: 2px 0; }
details.styles .style-chosen .actions { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
details.styles .style-chosen ul { margin: 4px 0; padding-left: 18px; }
details.styles .style-chosen dl { display: grid; grid-template-columns: auto 1fr; gap: 1px 8px; margin: 4px 0; font-size: 13px; }
details.styles .style-chosen dt { color: var(--muted); }
details.styles .style-chosen dd { margin: 0; display: flex; align-items: center; gap: 5px; min-width: 0; overflow-wrap: anywhere; }
details.styles .style-chosen dd span { flex: none; width: 12px; height: 12px; border-radius: 3px; border: 1px solid rgba(0,0,0,.18); }
`;
let styled = false;

/** Fill the fold, and keep it filled: called again each time the House tab is drawn and the fold is open. */
export function fillStyles(ed: Editor, fold: HTMLElement): void {
  if (!styled) { styled = true; document.head.append(h('style', { id: 'styles-panel-css' }, CSS)); }
  const s = stateOf(ed);
  const body = h('div', { class: 'styles-body' });
  fold.append(body);
  const draw = () => { if (!body.isConnected) return; body.replaceChildren(...content(ed, s, draw)); };
  if (s.cards) draw();
  else {
    body.append(h('p', { class: 'sub' }, t('Reading…')));
    cards().then((c) => { s.cards = c; s.error = ''; draw(); }, (e) => { s.error = (e as Error).message; draw(); });
  }
  // the fold closed, or the house changed while a style is on show
  fold.addEventListener('toggle', () => { if (!(fold as HTMLDetailsElement).open) stopPreview(ed, s); });
  watch(ed);
}

let watching: Editor | null = null;
function watch(ed: Editor): void {
  if (watching === ed) return;
  watching = ed;
  ed.on((what) => {
    const s = state;
    if (!s || s.session !== ed.session) { if (s?.previewing) { s.previewing = false; ed.hold(null); } return; }
    if (what === 'doc' && s.previewing) showPreview(ed, s, s.cards?.find((c) => c.style.id === s.chosen)?.style);
    if (what === 'status' && ed.alternative && s.previewing) stopPreview(ed, s);
  });
}

function content(ed: Editor, s: State, draw: () => void): HTMLElement[] {
  const out: HTMLElement[] = [h('p', { class: 'sub' }, t('A ready-made look for the house: walls, floors, ceilings, the kitchen, textiles and window coverings. Nothing moves or is removed, and Undo takes it off in one step.'))];
  if (s.error) return [...out, h('p', { class: 'err', role: 'alert' }, t('Could not read the styles: {n}', { n: s.error }))];
  if (!s.cards) return [...out, h('p', { class: 'sub' }, t('Reading…'))];
  if (ed.alternative) out.push(h('p', { class: 'alt-why' }, t('An alternative is shown. Go back to the house to put a style on it.'), ' ',
    h('button', { type: 'button', onclick: () => ed.leaveAlternative() }, t('Back to the house'))));

  // which rooms
  const rooms = roomsOf(ed);
  const radio = (whole: boolean, label: string) => h('label', {}, h('input', { type: 'radio', name: 'style-scope', checked: s.whole === whole, onchange: () => { s.whole = whole; showPreview(ed, s, chosen()); draw(); } }), ' ', label);
  out.push(h('fieldset', { class: 'style-scope' }, h('legend', {}, t('Put it on')), radio(true, t('The whole house')), radio(false, t('Chosen rooms'))));
  if (!s.whole) {
    const list = h('ul', { class: 'style-rooms', 'aria-label': t('Rooms') });
    for (const r of rooms) list.append(h('li', {}, h('label', {}, h('input', { type: 'checkbox', checked: s.rooms.has(r.key), onchange: (e: Event) => {
      if ((e.target as HTMLInputElement).checked) s.rooms.add(r.key); else s.rooms.delete(r.key);
      showPreview(ed, s, chosen()); draw();
    } }), ' ', r.name)));
    out.push(rooms.length ? list : h('p', { class: 'sub' }, t('The house has no rooms yet.')));
  }

  // the cards
  const chosen = () => s.cards!.find((c) => c.style.id === s.chosen)?.style;
  const list = h('ul', { class: 'style-cards', 'aria-label': t('Home styles') });
  for (const c of s.cards) {
    const on = s.chosen === c.style.id;
    const sw = h('span', { class: 'swatches', 'aria-hidden': 'true' }, ...swatches(c.style).map((x) => h('span', { style: `background:${x.color}`, title: `${x.what}: ${x.name}` })));
    list.append(h('li', {}, h('button', { type: 'button', class: 'style-card', 'aria-pressed': String(on), 'data-style': c.style.id, onclick: () => {
      s.chosen = on ? null : c.style.id;
      if (!s.chosen) stopPreview(ed, s); else showPreview(ed, s, chosen());
      draw();
      focusAgain(`.style-card[data-style="${c.style.id}"]`);
    } }, h('img', { src: c.picture, alt: '', width: '160', height: '120', loading: 'lazy', decoding: 'async' }), h('strong', {}, named(c.style)), sw)));
    // what the chosen one does, right under its card: on a phone too it is in view
    if (on) list.append(h('li', { class: 'style-chosen-row' }, chosenPart(ed, s, c.style, draw)));
  }
  out.push(list);
  return out;
}

function roomsOf(ed: Editor): { key: string; name: string }[] {
  const out: { key: string; name: string }[] = [], seen = new Set<string>();
  for (const f of ed.raw?.floors ?? []) for (const r of f?.rooms ?? []) {
    const key = typeof r?.key === 'string' ? r.key : typeof r?.name === 'string' ? r.name : '';
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, name: typeof r.name === 'string' ? r.name : key });
  }
  return out;
}

/** The rooms one by one, each with its floor: two floors may have a room of the same key. */
function placesOf(ed: Editor): { key: string; floor: string; name: string; at: string }[] {
  const out: { key: string; floor: string; name: string; at: string }[] = [], floors = ed.house?.floors ?? [];
  floors.forEach((f, fi) => f.rooms.forEach((r, ri) => out.push({ key: r.key, floor: f.id, name: floors.length > 1 ? `${r.name} · ${f.name ?? f.id}` : r.name, at: `${fi}/${ri}` })));
  return out;
}

const keptWords = (k: StyleKept): string => {
  const what = k.name ?? k.ref;
  switch (k.code) {
    case 'room': return t('{what}: the room is kept, with all that is in it', { what });
    case 'owner': return t('{what}: kept as it is', { what });
    case 'confirmed': return t('{what}: marked confirmed', { what });
    case 'linked': return t('{what}: its covering is linked to Home Assistant', { what });
    case 'outdoor': return t('{what}: an outdoor shade or shutter, not the style’s', { what });
    case 'run': return t('Kitchen “{what}”: one of its cabinets is to stay as it is, so the whole kitchen does', { what });
  }
};

function chosenPart(ed: Editor, s: State, style: HomeStyle, draw: () => void): HTMLElement {
  const part = h('section', { class: 'style-chosen', 'aria-live': 'polite' });
  part.append(h('h4', {}, named(style)), h('p', { class: 'sub' }, style.descriptions?.[lang] ?? (lang === 'en' ? style.description ?? '' : '')));
  const d = style.rooms.default, line = (what: string, m: StyleMaterial | undefined) => { const c = colourOf(m); return c ? [h('dt', {}, what), h('dd', {}, h('span', { style: `background:${c.color}` }), c.name)] : []; };
  part.append(h('dl', {}, ...line(t('Walls'), d.walls), ...line(t('Floor|surface'), d.floor), ...line(t('Kitchen fronts'), style.kitchen.fronts), ...line(t('Worktop'), style.kitchen.worktop), ...line(t('Sofa'), style.textiles.sofa), ...line(t('Curtains'), style.textiles.curtains)));
  let plan: StylePlan | null = null, error = '';
  if (!s.whole && !s.rooms.size) error = t('Choose one or more rooms.');
  else { try { plan = planOn(ed, s, style); } catch (e) { error = (e as Error).message; } }
  if (error) { part.append(h('p', { class: 'err', role: 'alert' }, error)); return part; }
  const n = plan!.ops.length;
  part.append(h('p', {}, n ? tn(n, '{n} change to the house.', '{n} changes to the house.') : t('The house already looks like this.')));
  if (plan!.kept.length) {
    part.append(h('p', {}, t('Left as it is:')), h('ul', {}, ...plan!.kept.map((k) => h('li', {}, keptWords(k)))));
  }
  const blocked = !!ed.alternative;
  const preview = h('button', { type: 'button', 'aria-pressed': String(s.previewing), disabled: blocked || !n, onclick: () => {
    s.previewing = !s.previewing;
    showPreview(ed, s, style); draw();
    focusAgain('.style-preview');
  } }, s.previewing ? t('Stop the preview') : t('Preview'));
  preview.classList.add('style-preview');
  const put = h('button', { type: 'button', class: 'primary style-apply', disabled: blocked || !n, onclick: () => {
    const p = planOn(ed, s, style);
    if (!p?.ops.length) return;
    stopPreview(ed, s);
    if (ed.edit(apply(p.ops))) ed.toast(t('“{name}” is on the house. Undo takes it off.', { name: named(style) }));
    else ed.toast(ed.refusal || t('The style could not be put on the house.'));
    draw();
  } }, t('Apply'));
  const canKeep = !blocked && !ed.editingAlternative && !ed.designs && !!ed.source && !!n;
  const keep = h('button', { type: 'button', class: 'style-keep', disabled: !canKeep, title: t('Keep the house with this style as an alternative beside it: the house itself does not change'), onclick: async () => {
    const doc = ed.fileDoc;
    if (!doc) return;
    let edited: string;
    try {
      const p = planOn(ed, s, style, doc.raw());
      if (!p?.ops.length) return;
      edited = stageCommands(doc.toString(), p.ops as EditCommand[], false, { maxOps: p.ops.length }).document.toString();
    } catch (e) { return void ed.toast(t('Could not keep the alternative: {n}', { n: (e as Error).message })); }
    stopPreview(ed, s); draw();
    await keepLook(ed, edited, named(style));
  } }, t('Keep as an alternative…'));
  const rooms = placesOf(ed);
  const furnish = h('button', { type: 'button', class: 'style-furnish', disabled: blocked || !rooms.length, title: t('Layouts for one room with the furniture, lamps and textiles of this style'), onclick: async () => {
    stopPreview(ed, s); draw();
    const at = ed.selection?.path, here = at?.[2] === 'rooms' ? `${at[1]}/${at[3]}` : '';
    const first = rooms.find((r) => r.at === here) ?? rooms.find((r) => !s.whole && s.rooms.has(r.key)) ?? rooms[0]!;
    try { (await import('./furnish-layouts.ts')).openFurnish(ed, style, named(style), rooms, first, roles); } catch (e) { ed.toast((e as Error).message); }
  } }, t('Furnish a room…'));
  part.append(h('div', { class: 'actions' }, preview, put, keep, furnish));
  if (s.previewing) part.append(h('p', { class: 'sub' }, t('The drawing shows the house with the style. Nothing is changed until you press Apply.')));
  return part;
}
