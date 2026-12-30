// The Paint tool's panel (#1003): the colour in use first, then a field for any other, the house's own colours and the
// recent ones as squares; colour sets, patterns and paint makers' colours are folded lines. Loaded when Paint is first
// chosen (tool-paint.ts), so nothing here is in the first visit. The logic without a page is in paint-colours.ts.
//
// Places kept for what comes next. Each is an element of `places`, hidden while it is empty; fill it, unhide it, and
// call `sync()` when the tool changes and `fit()` when a place gets another height. They are never emptied here, so what
// is put there stays. All but `parts` also show in the phone's low sheet, where a place is one row at most.
//   places.second   beside the colour in use: the second colour, a button that swaps them (#1007; X does the same)
//   places.reach    how far a click goes, This part | Whole room | All like it (#1006). Ceilings and whole wall lines are
//                   chosen in the folded line under it; one that is on shows here, with a way out of it.
//   places.original the first square before "In this house": Original, which takes a thing's own colour away (#1007)
//   places.parts    the parts of what is under the pointer with their colours (#1005), below everything else
import { swatchUrl, materialEntries, materialItems } from './materials-library.ts';
import { builtInName } from './material-names.ts';
import { searchMenu, type MenuItem } from './controls.ts';
import type { Editor } from './editor.ts';
import type { Reach } from './paint-reach.ts';
import { swedishComing } from './lang/pack.ts';
import { COLOUR_SETS, HEX, houseColours, setOf, squareTo, steadyOrder } from './paint-colours.ts';
import { COMPACT_TOUCH } from './panel-layout.ts';
import { sheetFit } from './phone-sheet.ts';
import { PALETTES_CHANGED } from './palette-import.ts';
import { loadPalettes, paintLabel, paintMaterialId, palettePicker, usePaintColour } from './palette-picker.ts';
import { searchPalettes, type Palette, type PaletteMatch } from '../core/palette.ts';
import { LIBRARY } from '../geom/materials.ts';
import { msg, t, tn } from './i18n.ts';

/** What the panel needs of the Paint tool. */
export interface PaintHost {
  /** '' is the original: the thing's own colour is taken away */
  readonly material: string;
  readonly second: string;
  /** The two colours change places. */
  swap(): void;
  /** Recent colours, #rrggbb, the latest first. */
  readonly recent: readonly string[];
  readonly sampling: boolean;
  reach: Reach;
  ceilings: boolean;
  /** Paint with this from now on, and say so. */
  take(material: string, name?: string): void;
  /** The same without a message: typed, or from the colour well. `done` false while the well is still being dragged. */
  use(material: string, done: boolean): void;
  sample(on: boolean): void;
}
export interface PaintPicker {
  el: HTMLElement;
  places: Record<'second' | 'reach' | 'original' | 'parts', HTMLElement>;
  /** The tool's colour, recent colours or picking up changed: show it. */
  sync(): void;
  /** Something in `places` came or went: the phone's sheet takes its new height. */
  fit(): void;
}

/** So many squares of the house at first; the rest behind a button. */
const SHOWN = 24;
/** So many of the makers' colours in the field's list. */
const FOUND = 12;
const PAINT = 'paint:';
const FOLDS = 'home-studio:paint-folds';

function folds(): Record<string, boolean> {
  try { const v = JSON.parse(localStorage.getItem(FOLDS) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

/** How far a click goes; Alt takes the next one. */
const FAR: [Reach, string, string][] = [
  ['this', msg('This part'), msg('A wall up to the next corner or full-height opening; one floor; one piece')],
  ['room', msg('Whole room'), msg('Every wall of the room; every piece like it in the room')],
  ['house', msg('All like it'), msg('Every wall of the same colour, every piece like it, in the whole house')],
];

const PEN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13l.7-3L10.5 3.2l2.3 2.3L6 12.3z"/></svg>';

export function paintPicker(ed: Editor, host: PaintHost): PaintPicker {
  const el = document.createElement('section');
  el.className = 'paint-picker';
  const touch = matchMedia('(pointer: coarse)').matches;
  el.innerHTML = `<h3>${t('Paint')}</h3>
    <p class="pk-line">${touch ? t('Tap to paint. Hold to pick up a colour.') : t('Click: paint. Alt: one step wider. Shift: pick up.')}</p>
    <div class="pk-now">
      <label class="pk-well" title="${t('Custom colour')}"><i></i>${PEN}<input type="color" id="paint-color" aria-label="${t('Custom colour')}"></label>
      <div class="pk-name" role="status"><b></b><span></span></div>
      <div class="pk-second"><button type="button" id="paint-swap" aria-keyshortcuts="X"><i></i><span aria-hidden="true">⇄${touch ? '' : ' X'}</span></button></div>
    </div>
    <div class="pk-reach">
      <div class="seg pk-far" role="radiogroup" aria-label="${t('How far a click goes')}">${FAR.map(([r, name, title]) => `<button type="button" role="radio" data-reach="${r}" title="${t(title)}">${t(name)}</button>`).join('')}</div>
      <button type="button" class="pk-on" data-on="line" hidden></button><button type="button" class="pk-on" data-on="ceiling" hidden></button>
    </div>
    <details class="pk-fold pk-ways" data-fold="ways"><summary>${t('Ceilings and whole wall lines')}</summary></details>
    <div class="pk-find"><button type="button" id="paint-sample" aria-pressed="false">${t('Pick up')}</button></div>
    <div class="pk-rows">
      <div class="pk-group pk-house" role="group" aria-label="${t('In this house')}"><h4>${t('In this house')}</h4><div class="pk-squares"><span class="pk-original"><button type="button" class="pk-sq pk-own" data-material="" title="${t('Original: takes the colour away again')}" aria-label="${t('Original: takes the colour away again')}"></button></span></div></div>
      <div class="pk-group pk-recent" role="group" aria-label="${t('Recent')}"><h4>${t('Recent')}</h4><div class="pk-squares"></div></div>
    </div>
    <button type="button" class="pk-more"></button>
    <details class="pk-fold" data-fold="sets"><summary>${t('Colour sets')} <small>${COLOUR_SETS.slice(0, 3).map((s) => t(s.name)).join(', ')} …</small></summary></details>
    <details class="pk-fold" data-fold="patterns"><summary>${t('Wood, tiles and stone')}</summary></details>
    <details class="pk-fold" data-fold="makers"><summary>${t('Paint makers’ colours')} <small>${t('your palettes')}</small></summary></details>
    <div class="pk-parts" hidden></div>`;
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const places = { second: $('.pk-second'), reach: $('.pk-reach'), original: $('.pk-original'), parts: $('.pk-parts') };

  // --- squares -------------------------------------------------------------------------------------------
  interface Look { name: string; color: string; pattern?: string; code: string }
  let own = new Map<string, ReturnType<typeof materialEntries>[number]>();
  const readOwn = (raw: any) => { own = new Map(materialEntries(raw.materials ?? {}).map((e) => [e.id, e])); };
  /** What a material is called and looks like. `code`: the maker's code, else the colour. */
  const look = (id: string): Look => {
    if (!id) return { name: t('Original|colour'), color: '#ffffff', code: t('takes the colour away') };
    if (HEX.test(id)) { const set = setOf(id); return { name: set ? t(set) : id.toLowerCase(), color: id.toLowerCase(), code: id.toLowerCase() }; }
    if (!own.has(id) && ed.raw?.materials?.[id] && !ed.alternative) readOwn(ed.raw);      // made a moment ago
    const e = own.get(id), said = e?.color ?? LIBRARY[id]?.[1], color = typeof said === 'string' && HEX.test(said) ? said.toLowerCase() : '#cccccc';
    return { name: e?.name ?? builtInName(id) ?? id, color, pattern: e?.pattern, code: e?.paint ? `${e.paint.vendor} ${e.paint.code}` : color };
  };
  const paintOn = (box: HTMLElement, l: Look, id = ' ') => { box.classList.toggle('pk-own', !id); box.style.background = l.pattern ? `${l.color} url("${swatchUrl({ color: l.color, pattern: l.pattern })}") center / 72px` : l.color; };
  const usesText = (n: number) => tn(n, 'used in {n} place', 'used in {n} places');
  const square = (id: string, more = '', pick: () => void = () => take(id, look(id).name)) => {
    const b = document.createElement('button'), l = look(id);
    b.type = 'button';
    b.className = 'pk-sq';
    b.dataset.material = id;
    b.title = [l.name === l.code ? l.name : `${l.name} ${l.code}`, more].filter(Boolean).join(' · ');
    b.setAttribute('aria-label', b.title);
    paintOn(b, l);
    b.onclick = pick;
    return b;
  };
  /** One Tab stop for each group of squares (the one in use, else the first); the arrow keys go among them. */
  const press = () => {
    const now = host.material.toLowerCase();
    for (const row of el.querySelectorAll<HTMLElement>('.pk-squares')) {
      const all = [...row.querySelectorAll<HTMLButtonElement>('.pk-sq')];
      for (const b of all) b.setAttribute('aria-pressed', String((b.dataset.material ?? '').toLowerCase() === now));
      const stop = all.find((b) => b === document.activeElement) ?? all.find((b) => b.getAttribute('aria-pressed') === 'true') ?? all[0];
      for (const b of all) b.tabIndex = b === stop ? 0 : -1;
    }
  };
  /** New squares in a row; the one with the focus keeps it. */
  const fill = (row: HTMLElement, squares: HTMLElement[], keep?: HTMLElement) => {
    const had = document.activeElement instanceof HTMLElement && row.contains(document.activeElement) ? document.activeElement.dataset.material : undefined;
    row.replaceChildren(...(keep ? [keep] : []), ...squares);
    if (had !== undefined) (squares.find((b) => b.dataset.material === had) ?? squares[0])?.focus({ preventScroll: true });
  };
  el.addEventListener('keydown', (e) => {
    const b = e.target as HTMLElement, row = b.closest<HTMLElement>('.pk-squares');
    if (!row || !b.classList.contains('pk-sq') || e.altKey || e.ctrlKey || e.metaKey || !/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();                      // the arrows also move what is selected and the view
    const all = [...row.querySelectorAll<HTMLButtonElement>('.pk-sq')];
    const to = squareTo(all.map((x) => { const r = x.getBoundingClientRect(); return { left: r.left, top: r.top }; }), all.indexOf(b as HTMLButtonElement), e.key);
    if (to === null) return;
    for (const x of all) x.tabIndex = x === all[to] ? 0 : -1;
    all[to]!.focus();
  });

  // --- in this house, recent -----------------------------------------------------------------------------
  let uses = new Map<string, number>(), drawn = '', whole = false;
  const houseRow = $('.pk-house .pk-squares');
  const drawHouse = () => {
    // while an alternative is only looked at, nothing of the open house is shown (#388)
    const raw = ed.alternative ? {} : ed.raw, list = houseColours(raw);
    readOwn(raw);
    uses = new Map(list.map((c) => [c.id, c.uses]));
    const key = JSON.stringify([whole, list, raw.materials]);
    if (key === drawn) return;
    drawn = key;
    const shown = whole || list.length <= SHOWN + 1 ? list : list.slice(0, SHOWN);
    const squares: HTMLElement[] = shown.map((c) => square(c.id, c.uses ? usesText(c.uses) : ''));
    if (shown.length < list.length) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pk-rest';
      b.textContent = t('{n} more…', { n: list.length - shown.length });
      b.onclick = () => { whole = true; drawHouse(); press(); houseRow.querySelectorAll<HTMLElement>('.pk-sq')[SHOWN]?.focus(); };
      squares.push(b);
    }
    fill(houseRow, squares, places.original);
    $('.pk-house').hidden = !list.length;
  };
  let order: string[] = [], drawnRecent: string | null = null;
  const drawRecent = () => {
    order = steadyOrder(order, host.recent);
    if (drawnRecent === order.join()) return;
    drawnRecent = order.join();
    fill($('.pk-recent .pk-squares'), order.map((hex) => square(hex)));
    $('.pk-recent').hidden = !order.length;
  };

  // --- the field: a name, a maker's code, #rrggbb ----------------------------------------------------------
  let palettes: Palette[] | null = null, asked = false, found: { q: string; list: PaletteMatch[] } = { q: '', list: [] };
  const typed = () => el.querySelector<HTMLInputElement>('#paint-mat')?.value.trim() ?? '';
  const makers = (): MenuItem[] => {
    const q = typed();
    if (!palettes || !q || HEX.test(q)) return [];
    if (found.q !== q) found = { q, list: searchPalettes(palettes, q).slice(0, FOUND) };
    return found.list.filter((m) => !paintMaterialId(ed.raw, m.vendor, m.colour.code)).map((m) => (
      { value: `${PAINT}${m.vendor}:${m.colour.code}`, label: paintLabel(m.colour), hint: `${m.vendor} ${m.colour.code}`, color: m.colour.hex, keywords: q }));
  };
  const loadMakers = () => {
    if (asked) return;
    asked = true;
    loadPalettes(ed).then((p) => {
      palettes = p;                           // a list searched meanwhile is searched again; one only opened stays whole
      found = { q: '', list: [] };
      if (field.input.getAttribute('aria-expanded') === 'true' && typed() && typed() !== field.input.dataset.copyShown) field.input.dispatchEvent(new Event('input', { bubbles: true }));
    }, () => { asked = false; });
  };
  const field = searchMenu({
    id: 'paint-mat', label: t('Name, maker’s code or #hex'), placeholder: t('Name, maker’s code or #hex'), value: '', named: true, coming: swedishComing,
    items: () => [...materialItems(ed.raw?.materials ?? {}), ...makers()],
    check: (v) => (!v || HEX.test(v) ? '' : t('No material "{name}": pick one or type #rrggbb', { name: v })),
    commit: (v) => {
      if (!v) return;
      const m = v.startsWith(PAINT) ? found.list.find((x) => v === `${PAINT}${x.vendor}:${x.colour.code}`) : undefined;
      const id = m ? usePaintColour(ed, m.vendor, m.colour) : HEX.test(v) ? v.toLowerCase() : v;
      if (!id) return;
      host.use(id, true);
      lower();
      queueMicrotask(sync);                       // the field writes the list's own value after this: the material's name instead
    },
  });
  field.input.dataset.copy = 'material';          // copy and paste its value (#335)
  field.input.addEventListener('focus', loadMakers);
  field.input.addEventListener('keydown', (e) => e.stopPropagation());
  $('.pk-find').prepend(field.nodes[0]!);
  $('.pk-find').append(field.nodes[1]!);

  const well = $<HTMLInputElement>('#paint-color'), sample = $<HTMLButtonElement>('#paint-sample');
  const swap = $<HTMLButtonElement>('#paint-swap'), far = $('.pk-far'), ons = [...el.querySelectorAll<HTMLButtonElement>('.pk-on')];
  well.oninput = () => host.use(well.value, false);
  well.onchange = () => host.use(well.value, true);
  sample.onclick = () => host.sample(!host.sampling);
  swap.onclick = () => host.swap();
  $('.pk-own').onclick = () => take('', t('Original|colour'));
  const reaches = [...far.querySelectorAll<HTMLButtonElement>('button')];
  const go = (r: Reach) => { host.reach = r; ways(); };
  for (const b of reaches) b.onclick = () => go(b.dataset.reach as Reach);
  far.addEventListener('keydown', (e) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], i = reaches.indexOf(e.target as HTMLButtonElement);
    if (!by || i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    const b = reaches[(i + by + reaches.length) % reaches.length]!;
    go(b.dataset.reach as Reach);
    b.focus();
  });
  const line = (on: boolean) => go(on ? 'line' : 'this'), lid = (on: boolean) => { host.ceilings = on; ways(); };
  for (const b of ons) b.onclick = () => { (b.dataset.on === 'line' ? line : lid)(false); (reaches.find((x) => x.tabIndex === 0) ?? reaches[0])!.focus(); };
  /** What is chosen, where it is chosen: the three, the two in the fold, and what is on from the fold. */
  const ways = () => {
    for (const b of reaches) { const on = b.dataset.reach === host.reach; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); b.tabIndex = on || host.reach === 'line' && b === reaches[0] ? 0 : -1; }
    const is = { line: host.reach === 'line', ceiling: host.ceilings }, was = ons.map((b) => b.hidden).join();
    for (const b of ons) {
      const key = b.dataset.on as keyof typeof is, name = key === 'line' ? t('Whole wall line') : t('Ceilings, not floors');
      b.hidden = !is[key];
      b.textContent = `${name} ×`;
      b.setAttribute('aria-label', t('{name}: turn off', { name }));
      el.querySelector(key === 'line' ? '#paint-whole' : '#paint-ceiling')?.setAttribute('aria-pressed', String(is[key]));
    }
    if (el.isConnected && was !== ons.map((b) => b.hidden).join()) sheetFit();
  };

  // --- on a phone (#1008): a low form with the colour in use, one row of squares and how far; More… for the rest ---
  const phone = matchMedia(COMPACT_TOUCH), more = $<HTMLButtonElement>('.pk-more'), rows = $('.pk-rows');
  let all = false;
  const form = () => {
    const low = phone.matches && !all;
    el.classList.toggle('low', low);
    $(low ? '.pk-now' : '.pk-find').append(sample);      // beside the colour there, beside the field here
    if (!low) $('.pk-find').insertBefore(sample, field.nodes[1]!);
    if (low) rows.prepend($('.pk-recent')); else rows.append($('.pk-recent'));      // the row begins with the recent ones
    more.hidden = !phone.matches;
    more.textContent = low ? t('More…') : t('Fewer colours');
    more.setAttribute('aria-expanded', String(!low));
    sheetFit();
  };
  /** A colour is chosen: on a phone the low form again, so that the drawing is in sight to paint. */
  const lower = () => { if (phone.matches && all) { all = false; form(); } };
  const take = (id: string, name: string) => { lower(); host.take(id, name); };
  more.onclick = () => { all = !all; form(); if (all) $('.pk-now').scrollIntoView({ block: 'nearest' }); };
  const onAll = () => {
    if (!el.isConnected) return document.removeEventListener('studio:paint-all', onAll);
    if (phone.matches && !all) { all = true; form(); }
  };
  const onLid = () => { if (el.isConnected) lid(true); else document.removeEventListener('studio:paint-ceiling', onLid); };      // from Search (command-panels.ts)
  document.addEventListener('studio:paint-ceiling', onLid);
  const onTurn = () => { if (el.isConnected) form(); else phone.removeEventListener('change', onTurn); };
  phone.addEventListener('change', onTurn);
  document.addEventListener('studio:paint-all', onAll);

  // --- the folded lines, each filled when it is first opened -------------------------------------------------
  const inside: Record<string, () => HTMLElement> = {
    ways: () => {
      const box = document.createElement('div');
      for (const [id, name, more, flip] of [
        ['paint-ceiling', t('Ceilings, not floors'), t('A click in a room paints its ceiling, also from above where no ceiling is drawn.'), () => lid(!host.ceilings)],
        ['paint-whole', t('Whole wall line'), t('The wall through every room. Otherwise a click paints up to the next corner or full-height opening.'), () => line(host.reach !== 'line')],
      ] as const) {
        const b = document.createElement('button'), s = document.createElement('small');
        b.type = 'button';
        b.id = id;
        b.className = 'pk-way';
        s.textContent = more;
        b.append(name, s);
        b.onclick = flip;
        box.append(b);
      }
      queueMicrotask(ways);
      return box;
    },
    sets: () => {
      const box = document.createElement('div');
      box.className = 'pk-sets';
      for (const s of COLOUR_SETS) {
        const group = document.createElement('div'), head = document.createElement('h5'), row = document.createElement('div');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', t(s.name));
        head.textContent = t(s.name);
        row.className = 'pk-squares pk-strip';
        row.append(...s.colours.map((c) => square(c)));
        group.append(head, row);
        box.append(group);
      }
      return box;
    },
    patterns: () => {
      const box = document.createElement('div'), row = document.createElement('div'), all = document.createElement('button');
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', t('Wood, tiles and stone'));
      row.className = 'pk-squares';
      row.append(...materialEntries().filter((e) => e.pattern && !['grass', 'lawn', 'soil', 'bark_mulch'].includes(e.id)).map((e) => square(e.id)));
      all.type = 'button';
      all.className = 'link';
      all.textContent = t('All materials');
      all.onclick = () => document.querySelector<HTMLElement>('#panel-tabs [data-tab=materials]')?.click();
      box.append(row, all);
      return box;
    },
    makers: () => palettePicker(ed, { onPick: (id, colour) => take(id, colour.name ?? colour.code) }).el,
  };
  const open = folds();
  for (const d of el.querySelectorAll<HTMLDetailsElement>('.pk-fold')) {
    const key = d.dataset.fold!;
    const show = () => { if (d.childElementCount < 2) { d.append(inside[key]!()); press(); } };
    d.ontoggle = () => {
      if (d.open) show();
      if (!!open[key] === d.open) return;
      open[key] = d.open;
      try { localStorage.setItem(FOLDS, JSON.stringify(open)); } catch { /* for this page only */ }
    };
    if (open[key]) { d.open = true; show(); }
  }

  // --- all of it ---------------------------------------------------------------------------------------------
  const sync = () => {
    const id = host.material, l = look(id), n = uses.get(HEX.test(id) ? id.toLowerCase() : id) ?? 0;
    paintOn($('.pk-well i'), l, id);
    const other = look(host.second);
    paintOn(swap.querySelector('i')!, other, host.second);
    swap.title = t('Swap: paint with {name}', { name: other.name });
    swap.setAttribute('aria-label', swap.title);
    if (HEX.test(l.color)) well.value = l.color;
    $('.pk-name b').textContent = l.name;
    $('.pk-name b').title = l.name;
    $('.pk-name span').textContent = [l.name === l.code ? '' : l.code, !id ? '' : n ? usesText(n) : t('not used yet')].filter(Boolean).join(' · ');
    if (document.activeElement !== field.input || field.input.getAttribute('aria-expanded') !== 'true') field.set(id);
    field.input.dataset.copyValue = id;
    field.input.dataset.copyShown = field.input.value;
    ways();
    sample.setAttribute('aria-pressed', String(host.sampling));
    drawRecent();
    press();
  };
  let soon: ReturnType<typeof setTimeout> | null = null;
  const later = () => { soon ??= setTimeout(() => { soon = null; if (el.isConnected) { drawHouse(); sync(); } }, 60); };
  const onDoc = (what: string) => {
    if (!el.isConnected) return ed.off(onDoc);
    if (what === 'doc') later();              // several changes in a row are one drawing
  };
  const onPalettes = () => {
    if (!el.isConnected) return document.removeEventListener(PALETTES_CHANGED, onPalettes);
    palettes = null;
    asked = false;
  };
  ed.on(onDoc);
  document.addEventListener(PALETTES_CHANGED, onPalettes);
  drawHouse();
  form();
  sync();
  return { el, places, sync, fit: sheetFit };
}
