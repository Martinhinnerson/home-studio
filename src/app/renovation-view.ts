// "Renovation and timeline…" (#436, #450): the plan as it is, what an alternative takes down and what it builds, and
// the house as it was or will be at a date. A modal view over the editor: nothing here edits the house, its history or
// its draft, so closing it (Back to editing, Escape) leaves everything as it was.
import { saidIn } from '../core/display-units.ts';
import { houseAt, timelineEvents, type HouseAt, type TimelineEvent, type TimelinePhase } from '../core/timeline.ts';
import type { PhaseMarks } from '../core/renovation.ts';
import type { Alternative } from '../core/alternatives.ts';
import { HouseDocument } from '../core/document.ts';
import { mainFloors } from '../core/outbuild.ts';
import type { Floor, House, Rect } from '../core/spec.ts';
import { buildingBounds, drawingSvg, swingBounds, type DrawingOptions } from '../export/drawing.ts';
import type { Editor } from './editor.ts';
import { lang, msg, t } from './i18n.ts';
import { h } from './panel.ts';
import { hasDates, localDay, phasePlan, standingOf, timelinePhases, timelineStops, undecided, type Standing } from './renovation-logic.ts';
import { readAlternatives } from './renovation-source.ts';
import { comparisonTable } from './fits.ts';

const STANDING: Record<Standing, string> = {
  idea: msg('Design idea: not decided'), proposed: msg('Proposal: not decided'), approved: msg('Approved: not built yet'),
  scheduled: msg('Scheduled: not built yet'), built: msg('Built'),
};
type View = 'existing' | 'demolition' | 'proposed';
/** What one drawing shows: the house, its marks, and the floors the framing takes in. */
interface Shown { house: House; frame: House[]; phase?: DrawingOptions['phase'] }
type Key = 'kept' | 'demolished' | 'new' | 'proposal';

const LEGEND: Record<Key, [string, string]> = {
  kept: [msg('Kept'), msg('solid dark wall')],
  demolished: [msg('Demolished'), msg('dashed outline, cross-hatched')],
  new: [msg('New'), msg('heavy outline, hatched')],
  proposal: [msg('New, not decided'), msg('dashed outline, pale')],
};
const SWATCH: Record<Key, string> = {
  kept: '<rect x="1" y="3" width="30" height="10" fill="#3b423f"/>',
  demolished: '<rect x="1" y="3" width="30" height="10" fill="#fff" stroke="#b3261e" stroke-width="1.5" stroke-dasharray="4 2"/><path d="M3 13l10-10M11 13l10-10M19 13l10-10M3 3l10 10M11 3l10 10M19 3l10 10" stroke="#b3261e"/>',
  new: '<rect x="1" y="3" width="30" height="10" fill="#dbe8f5" stroke="#0b4f8a" stroke-width="2.5"/><path d="M3 13l10-10M11 13l10-10M19 13l10-10" stroke="#0b4f8a"/>',
  proposal: '<rect x="1" y="3" width="30" height="10" fill="#eef4fa" stroke="#0b4f8a" stroke-width="1.5" stroke-dasharray="5 3"/><path d="M3 13l10-10M11 13l10-10M19 13l10-10" stroke="#0b4f8a"/>',
};

const some = (m: PhaseMarks | undefined) => !!m && Object.values(m).some((l) => l.length);
const meters = (n: number) => n.toFixed(2);

function legend(keys: Key[]): HTMLElement {
  return h('ul', { class: 'reno-legend', 'aria-label': t('Legend') }, ...keys.map((k) => {
    const swatch = document.createElement('span');
    swatch.innerHTML = `<svg viewBox="0 0 32 16" width="32" height="16" aria-hidden="true">${SWATCH[k]}</svg>`;
    return h('li', { 'data-key': k }, swatch, h('strong', {}, t(LEGEND[k][0])), h('small', {}, t(LEGEND[k][1])));
  }));
}

const drawn = (house: House) => mainFloors(house.floors).filter((f) => f.walls.length || f.rooms.length);

/** The plan alone, cut from a drawing sheet: the same part of the house whichever phase is shown. */
function planFigure(s: Shown, floor: string): SVGSVGElement {
  // bare: the plan and its marks only, no frame or title block
  const d = drawingSvg(s.house, { floor, bare: true, scale: 50, language: lang, layers: ['rooms', 'walls', 'furniture', 'labels', 'areas'], phase: s.phase });
  const svg = new DOMParser().parseFromString(d.svg, 'image/svg+xml').documentElement as unknown as SVGSVGElement;
  svg.querySelector('[data-phase-legend]')?.remove();      // the view has its own, in the chosen language
  const boxes = s.frame.flatMap((x) => x.floors.filter((f: Floor) => f.id === floor)).flatMap((f) => [buildingBounds(f), swingBounds(f)]).filter((b): b is Rect => !!b);
  const [ax, ay] = d.toSheet([Math.min(...boxes.map((b) => b[0])), Math.max(...boxes.map((b) => b[3]))]);
  const [bx, by] = d.toSheet([Math.max(...boxes.map((b) => b[2])), Math.min(...boxes.map((b) => b[1]))]);
  const pad = 5;
  svg.setAttribute('viewBox', `${ax - pad} ${ay - pad} ${bx - ax + 2 * pad} ${by - ay + 2 * pad}`);
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('Plan shown'));
  return svg;
}

let open = false;

export async function renovationDialog(ed: Editor): Promise<void> {
  const source = ed.source;
  if (open || !ed.doc || !source) return;
  open = true;
  const text = ed.doc.toString();         // what is open, unsaved changes included; read once, never written
  const back = h('button', { type: 'button', class: 'on' }, t('Back to editing'));
  const tabs = h('div', { class: 'reno-seg', role: 'group', 'aria-label': t('What to show') });
  const controls = h('div', { class: 'reno-controls' });
  const note = h('div', { class: 'reno-note', 'aria-live': 'polite' });
  const floorsBar = h('div', { class: 'reno-seg reno-floors', role: 'group', 'aria-label': t('Floor') });
  const zoomOut = h('button', { type: 'button', 'aria-label': t('Zoom out') }, '−');
  const zoomIn = h('button', { type: 'button', 'aria-label': t('Zoom in') }, '+');
  const tools = h('div', { class: 'reno-tools' }, floorsBar, h('div', { class: 'reno-seg' }, zoomOut, zoomIn));
  const plan = h('div', { class: 'reno-plan', tabindex: '0', 'aria-label': t('Plan shown') });
  const key = h('div', {});
  const facts = h('div', { class: 'reno-facts' });
  const dialog = h('dialog', { class: 'sheet-dialog renovation-dialog', 'aria-labelledby': 'reno-title' },
    h('header', {}, h('div', {}, h('h2', { id: 'reno-title' }, t('Renovation and timeline')),
      h('p', { class: 'reno-viewonly' }, t('View only: editing is paused and the house is not changed.'))), back),
    h('div', { class: 'reno-body' }, tabs, controls, note, key, tools, plan, facts)) as HTMLDialogElement;

  // the editor's keys stay out, also when the focus has fallen back to the page
  const block = (e: KeyboardEvent) => { if (!dialog.contains(e.target as Node) && e.key !== 'Escape' && e.key !== 'Tab') e.stopImmediatePropagation(); };
  window.addEventListener('keydown', block, true);
  dialog.onkeydown = (e) => { e.stopPropagation(); if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') e.preventDefault(); };
  dialog.onclose = () => { open = false; window.removeEventListener('keydown', block, true); dialog.remove(); };
  back.onclick = () => dialog.close();
  document.body.append(dialog);
  dialog.showModal();

  let zoom = 1, floor = ed.floorId ?? '', shown: Shown | null = null;
  const size = () => { const f = plan.firstElementChild as HTMLElement | null; if (f) { f.style.width = `${zoom * 100}%`; f.style.height = `${zoom * 100}%`; } };
  zoomIn.onclick = () => { zoom = Math.min(4, zoom * 1.5); size(); };
  zoomOut.onclick = () => { zoom = Math.max(1, zoom / 1.5); size(); };

  function draw(s: Shown | null): void {
    shown = s;
    plan.replaceChildren();
    const list = s ? drawn(s.house) : [];
    plan.hidden = tools.hidden = !list.length;
    if (!list.length) return;
    if (!list.some((f) => f.id === floor)) floor = list[0]!.id;
    if (floorsBar.dataset.ids !== list.map((f) => f.id).join()) {      // kept while the same, so the focus stays
      floorsBar.dataset.ids = list.map((f) => f.id).join();
      floorsBar.replaceChildren(...(list.length > 1 ? list.map((f) => {
        const b = h('button', { type: 'button', 'data-floor': f.id }, f.name || f.id);
        b.onclick = () => { floor = f.id; draw(shown); };
        return b;
      }) : []));
    }
    for (const b of floorsBar.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.floor === floor));
    try {
      const figure = h('div', { class: 'reno-figure' });
      figure.append(planFigure(s!, floor));
      plan.append(figure);
      size();
    } catch (e) { plan.append(h('p', { role: 'alert' }, t('The plan cannot be drawn: {n}', { n: (e as Error).message }))); }
  }

  let alts: Alternative[] = [], broken: string[] = [], phases: TimelinePhase[] = [], events: TimelineEvent[] = [];
  note.replaceChildren(h('p', {}, t('Reading…')));
  plan.hidden = tools.hidden = true;
  try {
    ({ alts, broken } = await readAlternatives(source));
  } catch { broken = ['alts']; }
  if (!dialog.open) return;
  const onLine = timelinePhases(alts);
  phases = onLine.phases;
  broken = [...broken, ...onLine.broken];
  const dated = phases.length > 0 || hasDates(HouseDocument.parse(text).raw());
  const troubles = () => (broken.length ? [h('p', { role: 'alert' }, t('Could not read: {n}', { n: broken.join(', ') }))] : []);

  // --- existing, demolition, proposed (#436) ----------------------------------------------------
  let chosen = 0, view: View = 'proposed';
  function alternativeTab(): void {
    if (!alts.length) {
      controls.replaceChildren();
      key.replaceChildren();
      facts.replaceChildren(...troubles());
      note.replaceChildren(h('p', { class: 'reno-why' }, t('This house has no design alternative to compare with.')));
      return draw(null);
    }
    const pick = h('select', { 'aria-label': t('Alternative') }, ...alts.map((a, i) => h('option', { value: String(i) }, a.name))) as HTMLSelectElement;
    pick.value = String(chosen);
    const buttons = ([['existing', t('Existing')], ['demolition', t('Demolition')], ['proposed', t('Proposed')]] as const).map(([v, label]) => {
      const b = h('button', { type: 'button', 'data-view': v }, label);
      b.onclick = () => { view = v; show(); };
      return b;
    });
    controls.replaceChildren(h('label', { class: 'reno-pick' }, h('span', {}, t('Alternative')), pick), h('div', { class: 'reno-seg', role: 'group', 'aria-label': t('Phase') }, ...buttons));
    pick.onchange = () => { chosen = Number(pick.value); show(); };

    function show(): void {
      const a = alts[chosen]!, standing = standingOf(a), result = phasePlan(text, a);
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.view === view));
      const badge = h('p', { class: 'reno-standing', 'data-standing': standing }, t(STANDING[standing]) + (a.planned ? ` · ${t('planned {n}', { n: String(a.planned) })}` : ''));
      note.replaceChildren(badge);
      facts.replaceChildren(...troubles());
      if (!('renovation' in result)) {
        key.replaceChildren();
        note.append(h('p', { role: 'alert' }, 'conflicts' in result
          ? t('This alternative and the house have both changed the same things ({n}), so it cannot be shown.', { n: result.conflicts.join(', ') })
          : t('This alternative cannot be shown: {n}', { n: result.error })));
        return draw(null);
      }
      const r = result.renovation, both = [r.existing, r.proposed], idea = undecided(standing);
      if (!some(r.demolish) && !some(r.added)) note.append(h('p', {}, t('Nothing differs: this alternative is already in the house, or changes only finishes.')));
      const keys: Record<View, Key[]> = { existing: ['kept'], demolition: ['kept', 'demolished'], proposed: ['kept', idea ? 'proposal' : 'new'] };
      key.replaceChildren(legend(keys[view]));
      const x = r.totals;
      facts.prepend(h('p', { class: 'reno-totals' }, saidIn(t('Walls demolished {a} m, new {b} m. Openings removed {c}, added {d}.', {
        a: meters(x.wallsDemolished.length), b: meters(x.wallsNew.length), c: x.openingsRemoved, d: x.openingsAdded }), [[meters(x.wallsDemolished.length), x.wallsDemolished.length], [meters(x.wallsNew.length), x.wallsNew.length]])));
      facts.append(comparisonTable(text, a, r) ?? '');   // #462: the same layout checks, now and in the alternative
      draw(view === 'existing' ? { house: r.existing, frame: both }
        : view === 'demolition' ? { house: r.existing, frame: both, phase: { view: 'demolition', marks: r.demolish } }
        : { house: r.proposed, frame: both, phase: { view: 'proposed', marks: r.added, ...(idea ? { proposals: r.added } : {}) } });
    }
    show();
  }

  // --- the timeline (#450) ----------------------------------------------------------------------
  let at = -1, removed = false;
  function timelineTab(): void {
    key.replaceChildren();
    if (!dated) {
      controls.replaceChildren();
      facts.replaceChildren(...troubles());
      note.replaceChildren(h('p', { class: 'reno-why' }, t('This house has no dates yet: no build year, dated changes or planned alternatives.')));
      return draw(null);
    }
    try { events = timelineEvents(text, phases); } catch (e) {
      controls.replaceChildren();
      note.replaceChildren(h('p', { role: 'alert' }, t('The timeline cannot be read: {n}', { n: (e as Error).message })));
      return draw(null);
    }
    const stops = timelineStops(events, localDay(new Date()));
    if (at < 0) at = stops.findIndex((s) => s.today);
    const label = (i: number) => (stops[i]!.today ? t('Today') : stops[i]!.date);
    const what = (e: TimelineEvent) => {
      if (e.kind === 'built') return e.date ? t('The house was built') : t('Construction of the house');
      if (e.kind === 'note') return e.what;
      if (e.kind === 'install') return t('{n} installed', { n: `${e.src}: ${e.entity}` });
      if (e.kind === 'removed') return t('{n} removed', { n: `${e.src}: ${e.entity}` });
      const standing: Standing = e.status === 'done' ? 'built' : e.status;
      return `${e.alt} · ${t(STANDING[standing])}`;
    };
    const slider = h('input', { type: 'range', min: '0', max: String(stops.length - 1), step: '1', 'aria-label': t('Date') }) as HTMLInputElement;
    const date = h('output', { class: 'reno-date' });
    const ticks = stops.map((s, i) => {
      const b = h('button', { type: 'button', 'data-date': s.date, title: events.filter((e) => e.date === s.date).map(what).join('\n') }, label(i));
      b.onclick = () => { at = i; show(); };
      return b;
    });
    const newWork = h('button', { type: 'button', 'data-show': 'new' }, t('New work'));
    const gone = h('button', { type: 'button', 'data-show': 'removed' }, t('What is removed'));
    const sub = h('div', { class: 'reno-seg', role: 'group', 'aria-label': t('Planned changes') }, newWork, gone);
    newWork.onclick = () => { removed = false; show(); };
    gone.onclick = () => { removed = true; show(); };
    controls.replaceChildren(date, slider, h('div', { class: 'reno-ticks', role: 'group', 'aria-label': t('Dates') }, ...ticks), sub);
    slider.oninput = () => { at = Number(slider.value); show(); };

    function show(): void {
      const stop = stops[at]!;
      slider.value = String(at);
      slider.setAttribute('aria-valuetext', label(at));
      date.textContent = stop.today ? t('Today ({n})', { n: stop.date }) : stop.date;
      ticks.forEach((b, i) => b.setAttribute('aria-pressed', String(i === at)));
      ticks[at]!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      note.replaceChildren();
      facts.replaceChildren();
      let x: HouseAt;
      try { x = houseAt(text, phases, stop.date, { dir: '.' }); } catch (e) {
        sub.hidden = true;
        key.replaceChildren();
        note.replaceChildren(h('p', { role: 'alert' }, t('The house at that date cannot be shown: {n}', { n: (e as Error).message })));
        return draw(null);
      }
      const planned = x.applied.length > 0;
      sub.hidden = !planned;
      const showRemoved = planned && removed;
      newWork.setAttribute('aria-pressed', String(!showRemoved));
      gone.setAttribute('aria-pressed', String(showRemoved));
      if (!x.exists) note.append(h('p', { class: 'reno-why' }, t('Before {n}, when the house was built, nothing is recorded to have stood here.', { n: x.built! })));
      for (const a of x.applied) note.append(h('p', { class: 'reno-standing', 'data-standing': a.status }, `${a.alt} · ${t(STANDING[a.status])} · ${t('planned {n}', { n: a.planned })}`));
      if (x.undone.length) note.append(h('p', {}, t('Before these changes: {n}', { n: x.undone.join(', ') })));

      const here = events.filter((e) => e.date === stop.date);
      if (here.length) facts.append(h('h3', {}, t('At this date')), h('ul', { class: 'reno-events' }, ...here.map((e) => h('li', {}, what(e)))));
      const undated = events.filter((e) => !e.date).map(what);
      // the core's sentences are English; they name things by their ids
      const unknown = [...x.unknowns.map((u) => u.what)];
      if (undated.length || unknown.length) facts.append(h('h3', {}, t('Unknown or not dated')),
        h('ul', { class: 'reno-unknown' }, ...undated.map((w) => h('li', {}, t('{n}: date unknown', { n: w }))), ...unknown.map((w) => h('li', { lang: 'en' }, w))));
      facts.append(...troubles());

      if (!x.exists) { key.replaceChildren(); return draw(null); }
      if (!planned) {
        key.replaceChildren(legend(['kept']));
        return draw({ house: x.house, frame: [x.house] });
      }
      // what goes is marked on the house before the plans; what comes on the house after them
      let before: House;
      try { before = houseAt(text, phases.filter((p) => p.status === 'done'), stop.date, { dir: '.' }).house; } catch { before = x.house; }
      const frame = [before, x.house];
      if (showRemoved) {
        key.replaceChildren(legend(['kept', 'demolished']));
        return draw({ house: before, frame, phase: { view: 'demolition', marks: x.removed } });
      }
      const firm = x.applied.some((a) => a.status !== 'proposed');
      key.replaceChildren(legend(['kept', ...(firm ? ['new' as const] : []), ...(some(x.proposals) ? ['proposal' as const] : [])]));
      draw({ house: x.house, frame, phase: { view: 'proposed', marks: x.added, proposals: x.proposals } });
    }
    show();
  }

  const which = ([['alternative', t('Alternative'), alternativeTab], ['timeline', t('Timeline'), timelineTab]] as const).map(([id, name, render]) => {
    const b = h('button', { type: 'button', 'data-tab': id, 'aria-pressed': 'false' }, name);
    b.onclick = () => {
      for (const o of which) o.setAttribute('aria-pressed', String(o === b));
      floorsBar.dataset.ids = '';
      floorsBar.replaceChildren();
      render();
    };
    return b;
  });
  tabs.replaceChildren(...which);
  which[alts.length || !dated ? 0 : 1]!.click();
}
