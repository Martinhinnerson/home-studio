// Garden year (in Studies, #1014): what every named plant of the garden offers through the year, bed by bed, in thirds
// of a month, with the stretches when nothing flowers and the peaks when nearly everything does. Beside the drawing; a row selects its plants on the plan, and a
// bed selected on the plan narrows the chart to it. This file, its styles and the plant library come only when the chart
// is opened (an import() in main.ts): nothing of it is in a first visit. The working out is src/core/garden-calendar.ts.
import type { Editor } from './editor.ts';
import { lang, t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { CHART_KINDS, gardenCalendar, seasonPart, type CalendarBed, type CalendarGap, type CalendarPeak, type CalendarRow, type CalendarSummary, type CalendarThing, type ChartKind, type GardenCalendar, type SeasonPart } from '../core/garden-calendar.ts';
import { THIRDS, type Colour, type Period, type Plant, type Third } from '../core/garden-plants.ts';
import { plannedHouse } from '../core/part-states.ts';

/** The plant library as the editor has it: library/plants/index.json, made by `bun run library:plants`. */
let PLANTS: Plant[] = [];
let fetched: Promise<void> | undefined;
/** Fetches the plant records once, when the chart is first opened: they are not part of any script (#1026). The site's
 *  offline copy keeps the file from then on. Without it the chart shows every plant as unknown. */
export const plantsReady = (): Promise<void> => fetched ??= fetch(new URL('library/plants/index.json', location.href))
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((j: { plants: Plant[] }) => { PLANTS = j.plants; })
  .catch(() => { fetched = undefined; });

export interface GardenYearHost { pick: (things: CalendarThing[]) => void }
let open: { show: () => void } | null = null;

/** The record's colour names as paint. */
const PAINT: Record<Colour, string> = {
  white: '#fbfbf6', cream: '#f3e6b8', yellow: '#f2c81e', orange: '#ee8a2c', red: '#cf3a35', pink: '#ee8fb1', purple: '#8a58b8', blue: '#4a78d0',
  green: '#5f9a48', brown: '#8a5a36', bronze: '#b07a3c', silver: '#b9c3c4', black: '#2a2a2e',
};
const COLOUR_NAME: Record<Colour, () => string> = {
  white: () => t('white|colour'), cream: () => t('cream|colour'), yellow: () => t('yellow|colour'), orange: () => t('orange|colour'), red: () => t('red|colour'),
  pink: () => t('pink|colour'), purple: () => t('purple|colour'), blue: () => t('blue|colour'), green: () => t('green|colour'), brown: () => t('brown|colour'),
  bronze: () => t('bronze|colour'), silver: () => t('silver|colour'), black: () => t('black|colour'),
};
const KIND_NAME: Record<ChartKind, () => string> = {
  bloom: () => t('In bloom'), foliage: () => t('Leaves|garden'), autumn: () => t('Autumn colour'), berries: () => t('Berries or fruit'), winter: () => t('Winter interest'),
};
/** What a lane is painted with when the record names no colour. */
const PLAIN: Record<ChartKind, string> = { bloom: PAINT.pink, foliage: PAINT.green, autumn: PAINT.orange, berries: PAINT.red, winter: '#8c98a4' };

const month = (i: number, width: 'long' | 'narrow') => new Intl.DateTimeFormat(lang, { month: width, timeZone: 'UTC' }).format(new Date(Date.UTC(2001, i, 1)));
/** 18 as "late June". */
export function thirdText(third: Third): string {
  const m = month(Math.floor((third - 1) / 3), 'long');
  return [t('early {month}', { month: m }), t('mid {month}', { month: m }), t('late {month}', { month: m })][(third - 1) % 3]!;
}
const spanText = ([from, to]: Period) => (from === to ? thirdText(from) : t('{from} to {to}|time', { from: thirdText(from), to: thirdText(to) }));

/** A gap as a sentence. */
export function gapText(g: CalendarGap): string {
  const span = { from: thirdText(g.from), to: thirdText(g.to) };
  return g.kind === 'bloom' ? t('Nothing in bloom from {from} to {to}.', span)
    : g.kind === 'interest' ? t('Nothing in bloom and nothing else to look at from {from} to {to}.', span)
      : t('Nothing to look at in winter, from November to February.');
}

const SEASON_NAME: Record<SeasonPart, () => string> = {
  spring: () => t('spring|garden'), 'late spring': () => t('late spring|garden'), 'early summer': () => t('early summer|garden'),
  'high summer': () => t('high summer|garden'), 'late summer': () => t('late summer|garden'), 'early autumn': () => t('early autumn|garden'),
};
/** A peak in words: how many flower when, when nothing does, and what would spread it out. */
export function peakText(p: CalendarPeak): string {
  const n = p.plants.length, from = thirdText(p.from), to = thirdText(p.to), one = p.from === p.to;
  const who = n === p.of ? t('All {n} flowering plants', { n }) : t('{n} of {of} flowering plants', { n, of: p.of });
  const first = p.kind === 'together' ? (one ? t('{who} bloom at the same time in {from}', { who, from }) : t('{who} bloom at the same time between {from} and {to}', { who, from, to }))
    : one ? t('{who} do all their flowering in {from}', { who, from }) : t('{who} do all their flowering from {from} to {to}', { who, from, to });
  return p.gap ? `${t('{first}, and nothing flowers from {from} to {to}.', { first, from: thirdText(p.gap.from), to: thirdText(p.gap.to) })} ${t('Something for {season} would spread it out.', { season: SEASON_NAME[seasonPart(p.gap)]() })}`
    : `${first}. ${t('Something that flowers earlier or later would spread it out.')}`;
}

/** What a row shows, in words: the text alternative of its bars. */
export function rowText(r: CalendarRow): string {
  if (!r.known) return t('Not in the plant library: nothing is known about it.');
  const said = CHART_KINDS.flatMap((k) => {
    const l = r.lanes[k];
    if (!l) return [];
    const colours = l.colours.length ? ` (${l.colours.map((c) => COLOUR_NAME[c]()).join(', ')})` : '';
    return [`${KIND_NAME[k]()}${colours}: ${l.periods.map(spanText).join(', ')}${l.guessed ? ` (${t('guessed times')})` : ''}${l.what ? `. ${l.what.replace(/\.$/, '')}` : ''}`];
  });
  return said.length ? said.join('. ') + '.' : t('The plant library gives it no time of interest.');
}

const zoneText = (c: GardenCalendar['reference']): string => {
  const first = t('Periods are for growing zone {zone}, the zone the plant library is written for.', { zone: c.zone });
  if (c.site_zone === null) return `${first} ${t('The plot has no zone set, and no dates are moved.')}`;
  if (!c.differs) return first;
  return `${first} ${c.site_zone > c.zone ? t('This plot is in zone {zone}: spring comes later and autumn earlier than shown. The dates are not moved yet.', { zone: c.site_zone })
    : t('This plot is in zone {zone}: spring comes earlier and autumn later than shown. The dates are not moved yet.', { zone: c.site_zone })}`;
};

const CSS = `
#garden-year { position: fixed; z-index: 29; top: 56px; right: 8px; bottom: 36px; width: min(620px, calc(100vw - 16px)); display: flex; flex-direction: column; background: var(--surface); color: var(--fg); border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 8px 30px #0003; }
#garden-year header { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 14px; border-bottom: 1px solid var(--line); }
#garden-year h2 { margin: 0 auto 0 0; font-size: 14px; }
#garden-year h3 { margin: 14px 0 4px; font-size: 13px; }
#garden-year .gy-close { width: 36px; height: 36px; font-size: 20px; line-height: 1; }
#garden-year select { min-height: 32px; max-width: 100%; }
.gy-controls { padding: 8px 14px 0; }
.gy-body { flex: 1; overflow-y: auto; overflow-x: hidden; padding: 0 14px 12px; }
.gy-note { margin: 8px 0 0; color: var(--muted, #667); font-size: 12px; }
.gy-empty { margin: 16px 0; }
.gy-legend { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 8px 0 0; padding: 0; list-style: none; font-size: 12px; }
.gy-legend li { display: flex; align-items: center; gap: 5px; }
.gy-legend .gy-strip { width: 26px; flex: none; }
.gy-line, button.gy-line { display: grid; grid-template-columns: minmax(96px, 34%) 1fr; align-items: center; gap: 8px; width: 100%; margin: 0; padding: 2px 0; border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; text-align: left; min-height: 30px; }
button.gy-line { cursor: pointer; }
button.gy-line:hover, button.gy-line:focus-visible { background: var(--btn); }
.gy-name { min-width: 0; overflow-wrap: anywhere; font-size: 12.5px; line-height: 1.25; }
.gy-name small { display: block; color: var(--muted, #667); font-size: 11px; }
.gy-flag { display: inline-block; margin-left: 4px; padding: 0 5px; border: 1px dashed currentColor; border-radius: 8px; font-size: 10.5px; white-space: nowrap; }
.gy-strip { position: relative; display: block; height: 26px; border-radius: 3px; background: repeating-linear-gradient(to right, transparent 0, transparent calc(100% / 12 - 1px), var(--line) calc(100% / 12 - 1px), var(--line) calc(100% / 12)); background-color: var(--bg, #0000000a); }
.gy-months { display: grid; grid-template-columns: repeat(12, 1fr); height: auto; background: none; font-size: 11px; text-align: center; color: var(--muted, #667); }
.gy-bar { position: absolute; box-sizing: border-box; border: 1px solid #0006; border-radius: 2px; }
.gy-bar.bloom { top: 1px; height: 10px; border-radius: 5px; }
.gy-bar.foliage { top: 12px; height: 4px; }
.gy-bar.autumn { top: 11px; height: 6px; }
.gy-bar.berries { top: 17px; height: 5px; border-style: dotted; border-radius: 3px; }
.gy-bar.winter { top: 23px; height: 3px; border: 0; border-radius: 0; background-image: repeating-linear-gradient(90deg, currentColor 0 4px, #0000 4px 6px); color: #7d8996; }
.gy-unknown { font-size: 12px; font-style: italic; color: var(--muted, #667); }
.gy-sum .gy-strip { height: 22px; }
.gy-sum .gy-name { color: var(--muted, #667); }
.gy-col { position: absolute; bottom: 0; background: var(--btn-on, #1d5c4b); opacity: .75; border-radius: 1px 1px 0 0; }
.gy-gap { position: absolute; top: 0; bottom: 0; box-sizing: border-box; border: 1.5px dashed #c2410c; border-radius: 3px; background: repeating-linear-gradient(135deg, #c2410c33 0 3px, #0000 3px 7px); }
.gy-gaps, .gy-peaks { margin: 4px 0 0; padding: 0 0 0 18px; font-size: 12.5px; }
.gy-gaps li::marker { content: '\\26A0  '; color: #c2410c; }
.gy-peaks li::marker { content: '\\25B2  '; color: var(--btn-on, #1d5c4b); }
.gy-fine { margin: 6px 0 0; font-size: 12.5px; }
@media (max-width: 640px) {
  #garden-year { top: auto; left: 0; right: 0; bottom: 0; width: auto; height: 68dvh; border-radius: 16px 16px 0 0; padding-bottom: env(safe-area-inset-bottom); }
  #garden-year select, #garden-year .gy-close { min-height: 44px; }
  #garden-year .gy-close { width: 44px; }
  .gy-line, button.gy-line { grid-template-columns: 1fr; gap: 2px; padding: 4px 0; }
  button.gy-line { min-height: 44px; }
  .gy-line > span:empty { display: none; }
}
`;

const pct = (thirds: number) => `${(thirds / THIRDS) * 100}%`;
/** A period as one or two stretches inside the year: one over the new year is cut in two. */
const stretches = ([from, to]: Period): [number, number][] => (from <= to ? [[from, to]] : [[from, THIRDS], [1, to]]);

function bars(kind: ChartKind, periods: Period[], colours: Colour[], title: string): HTMLElement[] {
  const paint = colours.length ? colours.map((c) => PAINT[c]) : [PLAIN[kind]];
  // several colours lie under each other in the bar; autumn colour is striped over its paint (not colour alone)
  const fill = `linear-gradient(to bottom, ${paint.map((c, i) => `${c} ${(i / paint.length) * 100}% ${((i + 1) / paint.length) * 100}%`).join(', ')})`;
  return periods.flatMap(stretches).map(([from, to]) => {
    const b = h('span', { class: `gy-bar ${kind}`, title, 'data-kind': kind, 'data-from': String(from), 'data-to': String(to) });
    b.style.left = pct(from - 1);
    b.style.width = pct(to - from + 1);
    if (kind !== 'winter') b.style.backgroundImage = kind === 'autumn' ? `repeating-linear-gradient(90deg, #0000 0 3px, #0006 3px 4px), ${fill}` : fill;
    return b;
  });
}

function strip(r: CalendarRow): HTMLElement {
  const s = h('span', { class: 'gy-strip', role: 'img', 'aria-label': rowText(r) });
  for (const k of CHART_KINDS) {
    const l = r.lanes[k];
    if (l) s.append(...bars(k, l.periods, l.colours, `${KIND_NAME[k]()}: ${l.periods.map(spanText).join(', ')}`));
  }
  return s;
}

/** Counts as columns, with the gaps of `kinds` hatched over them. */
function columns(label: string, counts: number[], gaps: CalendarGap[]): HTMLElement {
  const most = Math.max(1, ...counts);
  const words = Array.from({ length: 12 }, (_, m) => `${month(m, 'long')} ${counts.slice(m * 3, m * 3 + 3).join(' ')}`).join(', ');
  const s = h('span', { class: 'gy-strip', role: 'img', 'aria-label': `${label}: ${words}` });
  counts.forEach((n, i) => {
    if (!n) return;
    const c = h('span', { class: 'gy-col', title: `${thirdText(i + 1)}: ${n}` });
    c.style.left = `calc(${pct(i)} + 1px)`;
    c.style.width = `calc(${pct(1)} - 2px)`;
    c.style.height = `${Math.max(12, (n / most) * 100)}%`;
    s.append(c);
  });
  for (const g of gaps) for (const [from, to] of stretches([g.from, g.to])) {
    const b = h('span', { class: 'gy-gap', title: gapText(g), 'data-gap': g.kind });
    b.style.left = pct(from - 1);
    b.style.width = pct(to - from + 1);
    s.append(b);
  }
  return s;
}

function summary(s: CalendarSummary, gaps: CalendarGap[], peaks: CalendarPeak[]): HTMLElement[] {
  const line = (label: string, counts: number[], mine: CalendarGap[]) => h('div', { class: 'gy-line gy-sum' }, h('span', { class: 'gy-name' }, label), columns(label, counts, mine));
  return [
    line(t('Plants in bloom'), s.bloom, gaps.filter((g) => g.kind !== 'winter')),
    line(t('Anything to look at'), s.interest, gaps.filter((g) => g.kind !== 'bloom')),
    ...(gaps.length ? [h('ul', { class: 'gy-gaps' }, ...gaps.map((g) => h('li', { 'data-gap': g.kind }, gapText(g))))] : []),
    ...(peaks.length ? [h('ul', { class: 'gy-peaks' }, ...peaks.map((p) => h('li', { 'data-peak': p.kind }, peakText(p))))] : []),
  ];
}

const wide = (e: HTMLElement) => { e.style.left = '0'; e.style.width = '100%'; return e; };
const months = () => h('div', { class: 'gy-line', 'aria-hidden': 'true' }, h('span', {}), h('span', { class: 'gy-strip gy-months' }, ...Array.from({ length: 12 }, (_, m) => h('span', {}, month(m, 'narrow')))));

/** Open the chart, or bring the open one forward. */
export function openGardenYear(ed: Editor, host: GardenYearHost): void {
  if (open) return open.show();
  if (!ed.doc) return;
  if (!document.getElementById('garden-year-style')) document.head.append(Object.assign(document.createElement('style'), { id: 'garden-year-style', textContent: CSS }));
  const opener = document.activeElement as HTMLElement | null;
  /** '': every bed; a bed's uid; '-': what stands in no bed. */
  let bed = '', source = ed.source;

  const close = () => {
    root.remove();
    open = null;
    ed.off(onEvent);
    (opener?.getClientRects().length ? opener : document.querySelector<HTMLElement>('#studies-button'))?.focus();
  };
  const filter = h('select', { 'aria-label': t('Bed|garden') }) as HTMLSelectElement;
  filter.onchange = () => { bed = filter.value; render(); };
  const what = h('p', { class: 'gy-note gy-what', role: 'status' });
  const body = h('div', { class: 'gy-body' });
  const x = h('button', { type: 'button', 'data-act': 'close', class: 'gy-close', 'aria-label': t('Close') }, '×');
  x.onclick = close;
  const root = h('section', { id: 'garden-year', 'aria-label': t('Garden year') },
    h('header', {}, h('h2', {}, t('Garden year')), x), h('div', { class: 'gy-controls' }, filter, what), body);
  for (const type of ['keydown', 'keyup', 'paste', 'copy', 'cut']) root.addEventListener(type, (e) => {
    e.stopPropagation();
    if (type === 'keydown' && (e as KeyboardEvent).key === 'Escape') close();
  });

  /** The house on screen: an alternative shown instead of the open one, or the open one with its planned parts. */
  const shown = () => {
    const alt = ed.shownAlternative;
    if (alt) return { title: alt.title, house: plannedHouse(alt.house) };
    return ed.house && ed.doc ? { title: '', house: ed.house } : null;
  };
  /** The bed selected on the plan, when the chart has it. */
  const selectedBed = (cal: GardenCalendar): string => {
    const s = ed.selection, p = s?.path;
    if (!p || p[0] !== 'site' || p[1] !== 'features') return '';
    const uid = ed.house?.site.features?.find((f) => f.src === `site.features[${p[2]}]` && f.type === 'bed')?.uid;
    return uid && cal.beds.some((b) => b.bed === uid) ? uid : '';
  };
  const keyOf = (b: CalendarBed) => b.bed ?? '-';
  const bedName = (b: CalendarBed) => (b.bed === null ? t('Elsewhere in the garden') : b.name);
  const rowName = (r: CalendarRow) => (r.names ? (lang === 'sv' ? r.names.sv : r.names.en) : r.plant);

  function rowOf(r: CalendarRow, can: boolean): HTMLElement {
    const details = [r.names?.scientific, ...r.cultivars.map((c) => `'${c}'`), r.count === null ? '' : tn(r.count, '{n} plant', '{n} plants')].filter(Boolean).join(' · ');
    const flags = [r.planned ? t('not planted yet') : '', CHART_KINDS.some((k) => r.lanes[k]?.guessed) ? t('guessed times') : ''].filter(Boolean);
    const name = h('span', { class: 'gy-name' }, rowName(r), ...flags.map((f) => h('span', { class: 'gy-flag' }, f)), ...(details ? [h('small', {}, details)] : []));
    const right = r.known ? strip(r) : h('span', { class: 'gy-unknown' }, rowText(r));
    if (!can) return h('div', { class: 'gy-line', 'data-plant': r.plant }, name, right);
    const b = h('button', { type: 'button', class: 'gy-line', 'data-plant': r.plant, title: t('Select on the plan') }, name, right);
    b.onclick = () => host.pick(r.things);
    return b;
  }

  function render(): void {
    const s = shown();
    if (!s) return;
    const cal = gardenCalendar(s.house, PLANTS, { today: new Date().toISOString().slice(0, 10) });
    if (bed && !cal.beds.some((b) => keyOf(b) === bed)) bed = '';
    filter.replaceChildren(h('option', { value: '' }, t('The whole garden')), ...cal.beds.map((b) => h('option', { value: keyOf(b) }, bedName(b))));
    filter.value = bed;
    filter.hidden = cal.beds.length < 2;
    what.textContent = s.title ? t('Alternative shown: {name}', { name: s.title }) : '';
    what.hidden = !s.title;
    const focused = (document.activeElement as HTMLElement | null)?.dataset.plant, top = body.scrollTop;
    if (!cal.beds.length) {
      body.replaceChildren(h('p', { class: 'gy-empty' }, cal.planted ? t('Nothing in the garden says which plant it is yet.') : t('Nothing is planted in this garden yet.')),
        h('p', { class: 'gy-fine' }, t('Select a tree, a bush, a hedge or a planting on the plot and fill in Which plant in Properties; for a drawn bed, fill in What grows here. The chart then shows when each of them flowers and what else it offers through the year.')),
        h('p', { class: 'gy-note gy-zone' }, zoneText(cal.reference)));
      return;
    }
    const beds = cal.beds.filter((b) => !bed || keyOf(b) === bed), can = !s.title;
    const legend = h('ul', { class: 'gy-legend', 'aria-label': t('What the bars mean') }, ...CHART_KINDS.map((k) => {
      const sample = h('span', { class: 'gy-strip', 'aria-hidden': 'true' }, ...bars(k, [[6, 30]], [], ''));
      return h('li', {}, sample, KIND_NAME[k]());
    }), h('li', {}, h('span', { class: 'gy-strip', 'aria-hidden': 'true' }, wide(h('span', { class: 'gy-gap' }))), t('Gap')));
    const unknown = [...new Set(beds.flatMap((b) => b.rows.filter((r) => !r.known).map((r) => r.plant)))].sort();
    body.replaceChildren(
      h('p', { class: 'gy-note gy-zone' }, zoneText(cal.reference)),
      legend,
      ...(bed ? [] : [h('section', { class: 'gy-bed', 'data-bed': '*' }, h('h3', {}, t('The whole garden')), months(), ...summary(cal.garden, cal.gaps, cal.peaks),
        ...(cal.garden.plants && !cal.gaps.length ? [h('p', { class: 'gy-fine' }, t('No gaps where they are looked for: in flowering from April to September, and in anything to look at from April to October and in winter.'))] : []))]),
      ...beds.map((b) => h('section', { class: 'gy-bed', 'data-bed': keyOf(b) }, h('h3', {}, bedName(b)), months(),
        ...b.rows.map((r) => rowOf(r, can)), ...summary(b.summary, b.gaps, b.peaks))),
      ...(unknown.length ? [h('p', { class: 'gy-fine gy-unknown-hint' }, t('The plant library does not have {list} yet. The bars come when the plant is added to the library.', { list: unknown.join(', ') }))] : []),
      ...(cal.unnamed ? [h('p', { class: 'gy-fine gy-unnamed' }, tn(cal.unnamed, '{n} planted thing does not say which plant it is: fill in Which plant in its Properties.', '{n} planted things do not say which plant they are: fill in Which plant in their Properties.'))] : []));
    body.scrollTop = top;
    if (focused) [...body.querySelectorAll<HTMLElement>('[data-plant]')].find((b) => b.dataset.plant === focused)?.focus({ preventScroll: true });
  }

  /** A bed selected on the plan narrows the chart to it. */
  const follow = (): boolean => {
    const s = shown();
    const picked = s && !s.title ? selectedBed(gardenCalendar(s.house, PLANTS)) : '';
    if (!picked || picked === bed) return false;
    bed = picked;
    return true;
  };

  let queued = 0, drawn = '', drawnHouse: unknown = null;
  const key = () => { const s = shown(); return s ? [s.title, ed.revision].join('|') : ''; };
  const later = () => {
    if (queued) return;
    queued = requestAnimationFrame(() => setTimeout(() => {
      queued = 0;
      if (!root.isConnected) return;
      if (!ed.doc) return close();
      if (!ed.ready && !ed.shownAlternative) return;      // the model of a newer change is still to come
      if (ed.source !== source) { source = ed.source; bed = ''; }
      const s = shown(), k = key();
      if (s && (k !== drawn || s.house !== drawnHouse)) { drawn = k; drawnHouse = s.house; render(); }
    }, 0));
  };
  const onEvent = (e: string) => { if (e === 'selection') { if (follow()) render(); } else later(); };
  ed.on(onEvent);
  document.body.append(root);
  follow();
  render();
  drawnHouse = shown()?.house;
  drawn = key();
  if (!ed.ready) later();
  open = { show: () => { follow(); render(); (filter.hidden ? x : filter).focus(); } };
  (filter.hidden ? x : filter).focus();
}
