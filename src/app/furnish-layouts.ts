// "Furnish a room…" in Home styles (#977): layouts for one room with the style's own furniture (core/furnish, in a worker),
// stepped through one at a time with the house drawn as it would be. Nothing is changed until "Use this layout", one step
// of undo, or "Keep as an alternative…". The card, its keys and its words are those of "Suggest layouts…"
// (fits-layouts.ts), which only moves what is there. Loaded with import() by styles-panel.ts.
import * as THREE from 'three';
import { stageWithConstraints } from '../core/constraints-stage.ts';
import { FURNISH_KINDS, FURNISH_OPS, NAMES, type FurnishKind, type FurnishLayout, type FurnishResult, type SchemeId, type Slot, type StayReason } from '../core/furnish/plan.ts';
import type { HomeStyle } from '../core/home-style.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { keepDesign } from './alternatives-panel.ts';
import { applyCommands } from './commands.ts';
import { refusalWords, type Editor } from './editor.ts';
import { button, card, isOpen } from './fits.ts';
import { thingName } from './fits-logic.ts';
import { searchFurnish, type Search } from './fits-search.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';

const PIECES: Record<Slot, () => string> = {
  sofa: () => t('Sofa'), armchair: () => t('Armchair'), coffee_table: () => t('Coffee table'), side_table: () => t('Side table'), tv_bench: () => t('TV bench'), bookcase: () => t('Bookcase'), dining_table: () => t('Dining table'), dining_chair: () => t('Dining chair'),
  bed: () => t('Bed'), bedside: () => t('Bedside table'), chest: () => t('Chest of drawers'), wardrobe: () => t('Wardrobe'), desk: () => t('Desk'), desk_chair: () => t('Desk chair'), hall_bench: () => t('Hall bench'), coat_rack: () => t('Coats'), mirror: () => t('Mirror'), rug: () => t('Rug'),
  plant: () => t('Plant'), pictures: () => t('Pictures|framed'), tv: () => t('TV'), sideboard: () => t('Sideboard'), daybed: () => t('Daybed'), floor_lamp: () => t('Floor lamp'), table_lamp: () => t('Table lamp'), desk_lamp: () => t('Desk lamp'), pendant: () => t('Pendant lamp'), ceiling_lamp: () => t('Ceiling lamp'),
  shoe_rack: () => t('Shoe rack'), shoe_cabinet: () => t('Shoe cabinet'), console: () => t('Console table'), doormat: () => t('Doormat'), toys: () => t('Toy storage'), kids_table: () => t('Children’s table'), play_tent: () => t('Play tent'), bean_bag: () => t('Bean bag'),
  drawer_unit: () => t('Drawer unit'), monitor: () => t('Computer screen'), cushions: () => t('Cushions|loose'), throw: () => t('Throw|blanket'), books: () => t('Books'), small_plant: () => t('Small plant'), bowl: () => t('Fruit bowl'), sill: () => t('Pots on the sill'), bench: () => t('Bench'),
  fireplace: () => t('Fireplace'), footstool: () => t('Footstool'),
};
const KINDS: Record<FurnishKind, () => string> = { living: () => t('Living room'), dining: () => t('Dining room'), bedroom: () => t('Bedroom'), child: () => t('Child’s room'), office: () => t('Office'), hall: () => t('Hall') };
const WAYS: Record<SchemeId, () => string> = {
  around: () => t('Added round what is there'), 'sofa-facing': () => t('The sofa facing the TV or fireplace'), 'sofa-corner': () => t('A corner sofa'), 'sofa-chaise': () => t('A chaise sofa'), 'two-sofas': () => t('Two sofas at an angle'), 'sofa-side': () => t('The sofa along the side'),
  'table-along': () => t('The table along the room'), 'table-across': () => t('The table across the room'), 'table-round': () => t('A round table'), 'table-bench': () => t('A table with a bench'),
  'bed-wall': () => t('The bed with its head to a wall'), 'bed-window': () => t('The bed with its head to the window'), 'bed-single': () => t('A narrower bed, more floor'),
  'child-bed': () => t('A bed and a desk'), 'child-loft': () => t('A loft bed with play beneath'), 'child-play': () => t('A bed and room to play'),
  'desk-window': () => t('The desk at the window'), 'desk-wall': () => t('The desk at a wall'), 'desk-room': () => t('The desk out in the room'),
  'hall-bench': () => t('A bench with coats above'), 'hall-cabinet': () => t('Coats, shoes and a slim cabinet'), 'hall-wardrobe': () => t('A wardrobe'), 'hall-console': () => t('A narrow table'),
};
const STAYS: Record<StayReason, () => string> = {
  fixed: () => t('TV and fireplace'), 'built-in': () => t('Built in'), plumbing: () => t('Connected to water'), hung: () => t('Hung up'), connected: () => t('Lamps and devices'), confirmed: () => t('Marked confirmed'), rule: () => t('Held by a rule'),
  kept: () => t('Kept by you'), carries: () => t('Belongs with something that stays'), other: () => t('Other things'), 'not-replaced': () => t('Your furniture'),
};

export interface FurnishRoom { key: string; floor: string; name: string }
export function openFurnish(ed: Editor, style: HomeStyle, styleName: string, rooms: readonly FurnishRoom[], first: FurnishRoom, modelRoles: ReadonlyMap<string, readonly string[]>): void {
  if (!ed.doc || ed.lookOnly() || !rooms.length) return;
  const source = ed.doc.toString(), names = Object.fromEntries((Object.keys(NAMES) as Slot[]).map((s) => [s, PIECES[s]()]));
  const want = { room: first, kind: '' as FurnishKind | '', replace: false, look: true };
  let search: Search<FurnishResult> | null = null, step: ((by: number) => void) | null = null;
  const c = card(ed, 'furnish', t('Furnish with {style}', { style: styleName }), () => { search?.cancel(); ed.hold(null); });

  const select = (id: string, label: string, options: [string, string][], value: string, change: (v: string) => void) => {
    const s = h('select', { id: `furnish-${id}` }, ...options.map(([v, text]) => h('option', { value: v }, text))) as HTMLSelectElement;
    s.value = value;
    s.onchange = () => { change(s.value); run(); };
    return h('div', { class: 'fits-row' }, h('label', { for: s.id }, label), h('div', {}, s));
  };
  const check = (id: string, label: string, on: boolean, change: (v: boolean) => void) => {
    const i = h('input', { type: 'checkbox', id: `furnish-${id}` }) as HTMLInputElement;
    i.checked = on;
    i.onchange = () => { change(i.checked); run(); };
    return h('label', { class: 'fits-check' }, i, ' ', label);
  };
  c.body.append(
    select('room', t('Room'), rooms.map((r, i) => [String(i), r.name]), String(rooms.indexOf(first)), (v) => { want.room = rooms[Number(v)]!; }),
    select('kind', t('Furnish as'), [['', t('By its name')], ...FURNISH_KINDS.map((k): [string, string] => [k, KINDS[k]()])], '', (v) => { want.kind = v as FurnishKind | ''; }),
    check('replace', t('Replace the furniture that is there'), false, (v) => { want.replace = v; }),
    check('look', t('The style’s colours on the room too'), true, (v) => { want.look = v; }),
  );
  c.root.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || !step || (e.target as HTMLElement).matches('select, input')) return;
    e.preventDefault();
    step(e.key === 'ArrowLeft' ? -1 : 1);
  });
  run();

  function run(): void {
    search?.cancel();
    ed.hold(null);
    step = null;
    delete c.out.dataset.engine;
    c.out.replaceChildren(h('p', { class: 'fits-busy' }, t('Searching…')));
    const mine = search = searchFurnish(source, { room: want.room.key, floor: want.room.floor, style, replace: want.replace, look: want.look, modelRoles, names, ...(want.kind ? { kind: want.kind } : {}) });
    mine.done.then(({ result, engine }) => {
      if (search !== mine || !isOpen(c)) return;
      c.out.dataset.engine = engine;
      if (result.feasible) layouts(result); else c.out.replaceChildren(h('p', {}, h('strong', {}, none(result))), ...staying(result));
    }, (e) => {
      if (search !== mine || !isOpen(c)) return;
      if (!/say what/.test((e as Error).message)) console.warn(e);
      c.out.replaceChildren(h('p', { role: 'alert' }, /say what/.test((e as Error).message) ? t('Choose what to furnish this room as. Kitchens, bathrooms, storage and terraces have no layouts here.') : t('This room cannot be searched. Check the sizes and the room outline.')));
    });
  }
  const none = (r: FurnishResult) => (r.why === 'furnished' ? t('There is no room for more beside the furniture that is there. Tick Replace to see whole new layouts.') : t('No layout was found where everything has the room it needs.'));

  /** What is left alone, and why. */
  function staying(r: FurnishResult): HTMLElement[] {
    if (!r.stays.length) return [];
    const by = new Map<StayReason, string[]>();
    for (const x of r.stays) by.set(x.why, [...(by.get(x.why) ?? []), thingName(x)]);
    return [h('details', { class: 'fits-stays' }, h('summary', {}, t('Stays where it is · {n}', { n: r.stays.length })),
      h('ul', { class: 'fits-gaps' }, ...[...by].map(([why, all]) => h('li', {}, `${STAYS[why]()}: ${all.join(', ')}`))))];
  }

  function layouts(r: FurnishResult): void {
    let at = 0;
    const total = r.layouts.length, head = h('strong', { tabindex: '-1' }), about = h('div', { class: 'fits-layout' });
    const prev = button('‹', 'previous', () => go(-1)), next = button('›', 'next', () => go(1));
    prev.setAttribute('aria-label', t('Previous layout'));
    next.setAttribute('aria-label', t('Next layout'));
    prev.disabled = next.disabled = total < 2;
    const go = (by: number) => { at = (at + by + total) % total; draw(); };
    if (total > 1) step = go;
    const keep = button(t('Keep as an alternative…'), 'keep', () => void keepIt(r.layouts[at]!, at));
    keep.disabled = !!ed.editingAlternative || !!ed.designs || !ed.source;
    c.out.replaceChildren(h('div', { class: 'fits-step' }, prev, head, next), about,
      h('div', { class: 'fits-actions' }, button(t('Use this layout'), 'use', () => use(r.layouts[at]!), true), keep), ...staying(r));
    const draw = () => {
      const x = r.layouts[at]!, count = new Map<string, number>();
      for (const p of x.pieces) count.set(p.name, (count.get(p.name) ?? 0) + 1);
      if (x.lamps) count.set(PIECES.ceiling_lamp(), x.lamps);
      if (x.coverings) count.set(t('Window coverings'), x.coverings);
      const list = [...count].map(([name, n]) => (n > 1 ? `${n} × ${name}` : name)).join(', ');
      head.textContent = t('Layout {n} of {total}', { n: at + 1, total });
      about.replaceChildren(h('p', {}, h('strong', {}, WAYS[x.id]())), h('p', {}, list),
        ...(x.left.length ? [h('p', { class: 'fits-warn' }, t('No room for: {what}', { what: x.left.map((q) => q.name).join(', ') }))] : []),
        ...(x.removed.length ? [h('p', { class: 'sub' }, t('Taken away: {what}', { what: x.removed.map(thingName).join(', ') }))] : []));
      ed.hold({ key: `furnish ${style.id} ${want.room.floor}/${want.room.key} ${want.replace} ${want.look} ${want.kind} ${at}`, apply: (d) => { applyCommands(d, x.ops, false, { maxOps: FURNISH_OPS }); } });
    };
    draw();
    inSight();
  }

  /** On a phone the card covers the lower half: bring the room into what is left above it. */
  function inSight(): void {
    const room = ed.house?.floors.find((f) => f.id === want.room.floor)?.rooms.find((r) => r.key === want.room.key);
    if (!room || !matchMedia('(max-width: 640px)').matches) return;
    const view = ed.vp.el.getBoundingClientRect(), z = ed.vp.floorZ(), [x0, y0, x1, y1] = roomGeometry(room).bounds;
    ed.vp.frame(new THREE.Box3(new THREE.Vector3(x0, y0, z), new THREE.Vector3(x1, y1, z + 1)), { top: 64, bottom: Math.max(0, view.bottom - c.root.getBoundingClientRect().top) });
  }

  function use(x: FurnishLayout): void {
    c.close();
    if (ed.edit((d) => { applyCommands(d, x.ops, false, { maxOps: FURNISH_OPS }); })) ed.toast(t('{room} is furnished. One undo takes it back.', { room: want.room.name }));
    else ed.toast(ed.refusal || t('The style could not be put on the house.'));
  }
  async function keepIt(x: FurnishLayout, i: number): Promise<void> {
    let text: string;
    try { text = stageWithConstraints(source, x.ops, false, { maxOps: FURNISH_OPS }).document.toString(); } catch (e) { return ed.toast(refusalWords(e)); }
    if (await keepDesign(ed, text, t('{room}, layout {n}', { room: want.room.name, n: i + 1 })) && isOpen(c)) c.close();
  }
}
