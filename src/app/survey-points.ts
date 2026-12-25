// "Survey points…" (#655): spots known both on the plan and in the survey, which place a property line in survey
// coordinates. The same points as `home-studio register` keeps, fitted by the same code; saving is one step of undo.
// The points say where the house is: they are typed here, written to the house file and sent nowhere.
import { fieldLength, showLength } from '../core/display-units.ts';
import type { House, P2, SiteRegistration } from '../core/spec.ts';
import { houseFootprints } from '../geom/setbacks.ts';
import { systemName, systemOf } from '../io/crs.ts';
import { fromSpec, MAX_RESIDUAL, residualsOf, type Registration, type Units } from '../io/registration.ts';
import { blocks, checkPoints, writeSurveyPoints, type PointsCheck, type SurveyPoint, type Trouble } from '../io/survey-points.ts';
import { systemSelect } from './coordinate-system.ts';
import { inlineError, readNumber, type Parsed } from './controls.ts';
import type { Editor } from './editor.ts';
import { pickOnPlan } from './geo-pick.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { plot } from './parcel-plot.ts';
import { sheetLower } from './phone-sheet.ts';

type Key = 'x' | 'y' | 'e' | 'n';
const KEYS: readonly Key[] = ['x', 'y', 'e', 'n'];
/** One point as it is typed. A value is null while its field is empty and undefined while it cannot be read. */
interface Row { from?: number; name?: string; text: Record<Key, string>; value: Record<Key, number | null | undefined> }

const unitWord = (u: Units): string => ({ m: t('Metres'), mm: t('Millimetres'), cm: t('Centimetres'), ft: t('Feet') })[u];
export const unitOptions = (): HTMLElement[] => (['m', 'mm', 'cm', 'ft'] as const).map((u) => h('option', { value: u }, unitWord(u)));
const length = (m: number) => showLength(m, (v) => `${v.toFixed(2)} m`);
/** A fit error: never "0.00 m", as no survey is exact. */
const within = (m: number) => length(Math.max(m, 0.01));

/** A survey coordinate: a decimal comma and spaces between thousands are taken ("6 580 002,50"). */
export function readCoordinate(text: string): Parsed<number | null> {
  const s = text.trim().replace(/[\u00a0\u202f]/g, ' ');
  return readNumber(/^[-−]?\d{1,3}( \d{3})+([.,]\d+)?$/.test(s) ? s.replaceAll(' ', '') : s);
}
/** East and north pasted together: "500100.25, 6500200.5", or with ; a tab or spaces between. */
export function readCoordinates(text: string): [number, number] | null {
  const s = text.trim().replace(/[\u00a0\u202f]/g, ' ');
  if (readCoordinate(s).ok) return null;
  const parts = [/\s*[;\t]\s*/, /,\s+/, /\s+/, /,/].map((by) => s.split(by)).find((p) => p.length === 2);
  const [a, b] = (parts ?? []).map(readCoordinate);
  return a?.ok && b?.ok && a.value !== null && b.value !== null ? [a.value, b.value] : null;
}

/** What is said when the registration changes sizes; null when it does not. */
export function scaleWords(reg: Registration): string | null {
  const from = length(100), to = length(100 * reg.transform.scale), system = systemOf(reg.crs);
  if (system && reg.rigid) return from === to ? null : t('In {system} {ground} on the ground is {grid} here. That is corrected, so lengths are as on the ground.', { system: system.name, ground: from, grid: length(100 / reg.transform.scale) });
  return from === to ? null : t('The survey points change the size of what is brought in: {survey} in the survey becomes {plan} on the plan.', { survey: from, plan: to });
}

function troubleWords(x: Trouble): string {
  switch (x.kind) {
    case 'degrees': return t('These are latitude and longitude. Enter the coordinates in the survey system, in metres (in Sweden SWEREF 99).');
    case 'same': return t('The points are on the same spot. Choose spots far from each other.');
    case 'swapped': return x.points.length === 1 ? t('East and north look swapped in point {n}.', { n: x.points[0]! + 1 }) : t('East and north look swapped.');
    case 'mirrored': return t('The points fit only when they are mirrored. East and north are probably swapped, or the plan is mirrored.');
    case 'units': return t('The points fit if the unit is another: {unit}.', { unit: unitWord(x.units) });
    case 'size': return t('The distances differ: {plan} on the plan is {survey} in the survey. Check the coordinates, the unit and that the plan is drawn to scale.', { plan: length(x.plan), survey: length(x.survey) });
    case 'odd': return t('Point {n} does not agree with the others. Check its spot and its coordinates.', { n: x.point + 1 });
    case 'outside': return t('These coordinates are not where {system} is used. Check the coordinate system, the unit and the coordinates.', { system: systemName(x.system) });
    case 'disagree': return t('The points contradict each other. Check the spots and the coordinates.');
    case 'close': return t('The points are only {length} apart. A small error then turns the whole line: choose spots further from each other.', { length: length(x.spread) });
  }
}

/** One line for the House tab: how many points there are and how well they agree. */
export function surveySummary(stored: SiteRegistration | undefined): string {
  if (!stored) return t('No survey points yet. They are needed for a property line or ground heights in survey coordinates.');
  const count = tn(stored.controls.length, '{n} survey point', '{n} survey points');
  try {
    const max = Math.max(...residualsOf(fromSpec(stored)));
    return max > MAX_RESIDUAL ? t('{points}, up to {length} wrong', { points: count, length: within(max) }) : t('{points}, agree to within {length}', { points: count, length: within(max) });
  } catch { return t('The survey could not be read.'); }
}

/** Corners a survey measures: of the buildings, the property line and what is drawn on the plot. */
function corners(house: House): P2[] {
  const all: P2[] = [...houseFootprints(house).flatMap((f) => f.poly ?? []), ...(house.site.parcel?.outline ?? []), ...(house.site.features ?? []).flatMap((f) => f.points.map((p) => [p[0], p[1]] as P2))];
  const seen = new Set<string>();
  return all.map(([x, y]) => [Math.round(x * 1000) / 1000 + 0, Math.round(y * 1000) / 1000 + 0] as P2).filter((p) => !seen.has(String(p)) && !!seen.add(String(p)));
}

/** Enter, change and remove the survey points. `units`: of the coordinates, for the first points. `done` runs when the
 *  dialog is gone, whether or not anything was saved. */
export function editSurveyPoints(ed: Editor, o: { units?: Units; done?: () => void } = {}): void {
  if (!ed.doc) return;
  if (ed.alternative !== null) return void ed.toast(t('Close the design alternative first.'));
  const house = () => ed.doc!.house();
  const stored = house().site.registration, file = ed.source?.name;
  const same = () => !!ed.doc && ed.source?.name === file && JSON.stringify(house().site.registration) === JSON.stringify(stored);

  const row = (p?: SurveyPoint, name?: string): Row => {
    const v = p ? { x: p.local[0], y: p.local[1], e: p.survey[0], n: p.survey[1] } : { x: null, y: null, e: null, n: null };
    const text = p ? { x: fieldLength(p.local[0]), y: fieldLength(p.local[1]), e: String(p.survey[0]), n: String(p.survey[1]) } : { x: '', y: '', e: '', n: '' };
    return { ...(p?.from !== undefined ? { from: p.from } : {}), ...(name ? { name } : {}), text, value: v };
  };
  const rows: Row[] = stored ? stored.controls.map((c, from) => row({ local: c.local, survey: c.survey, from }, c.name)) : [row(), row()];
  let crs = stored?.crs ?? '';
  let units: Units = stored?.units ?? o.units ?? 'm';
  // new points keep the survey's own lengths; a size change is only there when `register` stored one
  let rigid = stored ? !!stored.rigid : true;

  const empty = (r: Row) => KEYS.every((k) => !r.text[k].trim());
  const whole = (r: Row) => KEYS.every((k) => typeof r.value[k] === 'number');
  const spot = (r: Row): P2 | null => (typeof r.value.x === 'number' && typeof r.value.y === 'number' ? [r.value.x, r.value.y] : null);
  /** The rows that count, and the points they give. */
  const read = () => {
    const used = rows.filter((r) => !empty(r)), ready = used.filter(whole);
    return { used, ready, points: ready.map((r) => ({ ...(r.from !== undefined ? { from: r.from } : {}), local: [r.value.x!, r.value.y!] as P2, survey: [r.value.e!, r.value.n!] as P2 })) };
  };

  const list = h('div'), drawing = h('div'), report = h('div', { 'data-survey-report': '', 'aria-live': 'polite' });
  const unit = h('select', { id: 'survey-units' }, ...unitOptions()) as HTMLSelectElement;
  unit.value = units;
  const system = systemSelect('survey-crs', t('I do not know'), crs, false);
  const keep = h('input', { type: 'checkbox', id: 'survey-rigid' }) as HTMLInputElement;
  const cancel = h('button', { type: 'button', 'data-ask': 'cancel' }, t('Cancel')) as HTMLButtonElement;
  const go = h('button', { type: 'submit', class: 'primary', 'data-ask': 'ok' }, t('Save')) as HTMLButtonElement;
  const button = (text: string, run: () => void, attrs: Record<string, string> = {}) => {
    const b = h('button', { type: 'button', ...attrs }, text) as HTMLButtonElement;
    b.onclick = run;
    return b;
  };
  const offs = new Map<Row, HTMLElement>();

  const swap = (which: Row[]) => {
    for (const r of which) {
      [r.text.e, r.text.n] = [r.text.n, r.text.e];
      [r.value.e, r.value.n] = [r.value.n, r.value.e];
    }
    drawRows();
  };

  /** The fit, what is wrong with it, and whether it can be saved. */
  const check = (): PointsCheck => {
    const { used, ready, points } = read(), c = checkPoints(points, units, rigid, crs || undefined);
    drawing.replaceChildren(plot(house(), [], house().site.parcel?.outline ?? null, rows.map(spot)));
    const said = h('div');
    const say = (text: string) => said.append(h('p', { class: 'parcel-note' }, text));
    const unfinished = rows.findIndex((r) => !empty(r) && !whole(r));
    const removes = !used.length && !!stored;
    if (removes) say(t('The survey points are removed when you save. The property line stays where it is.'));
    else if (unfinished >= 0) say(t('Point {n} is not finished: it needs a spot on the plan, east and north.', { n: unfinished + 1 }));
    else if (ready.length < 2) say(t('At least two points are needed.'));
    for (const x of c.troubles) {
      // the check counts the finished points: back to the numbers on the screen
      const at = (i: number) => rows.indexOf(ready[i]!);
      const shown: Trouble = x.kind === 'swapped' ? { ...x, points: x.points.map(at) } : x.kind === 'odd' ? { ...x, point: at(x.point) } : x;
      const alert = h('p', { role: 'alert', 'data-survey-trouble': x.kind }, troubleWords(shown));
      said.append(alert);
      if (x.kind === 'swapped') said.append(button(t('Swap east and north'), () => swap(x.points.map((i) => ready[i]!)), { 'data-survey-swap': '' }));
      if (x.kind === 'mirrored') said.append(button(t('Swap east and north'), () => swap(ready), { 'data-survey-swap': '' }));
    }
    const clear = c.troubles.every((x) => x.kind === 'close');
    if (c.reg && clear && !(ready.length === 2 && !rigid)) said.append(h('p', { 'data-survey-fit': '' }, t('The points agree to within {length}.', { length: within(c.max) })));
    if (c.reg && clear && ready.length === 2) say(t('With two points a mistake can go unseen. A third one shows it.'));
    const size = c.reg && (!rigid || (crs && clear)) ? scaleWords(c.reg) : null;
    if (size) say(size);
    // only when it says something else: a screen reader reads it out
    if (said.innerHTML !== report.innerHTML) report.replaceChildren(...said.childNodes);
    for (const r of rows) {
      const i = ready.indexOf(r), el = offs.get(r);
      if (el) el.textContent = i >= 0 && ready.length > 2 && c.reg ? (c.residuals[i]! < 0.01 ? t('Agrees') : t('Off by {length}', { length: length(c.residuals[i]!) })) : '';
    }
    go.textContent = removes ? t('Remove the survey points') : c.reg && !clear ? t('Save anyway') : t('Save');
    go.disabled = !removes && (unfinished >= 0 || !c.reg || c.troubles.some(blocks));
    return c;
  };

  const pick = (r: Row) => {
    leaving = false;
    dialog.close();
    sheetLower();
    const back = () => {
      leaving = true;
      if (ed.alternative !== null || !same()) { finish(); return void ed.toast(t('The house was changed meanwhile. The survey points were not saved.')); }
      drawRows();
      document.body.append(dialog);
      dialog.showModal();
      const next = spot(r) ? 'e' : 'pick';
      list.querySelector<HTMLElement>(`[data-survey-point="${rows.indexOf(r)}"] [data-survey="${next}"]`)?.focus();
    };
    pickOnPlan(ed, (p) => {
      r.value.x = p[0]; r.value.y = p[1];
      r.text.x = fieldLength(p[0]); r.text.y = fieldLength(p[1]);
      back();
    }, { text: matchMedia('(pointer: coarse)').matches ? t('Tap the spot on the plan, best a corner of the house.') : t('Click the spot on the plan, best a corner of the house. The arrow keys step between corners.'), corners: corners(house()), marks: rows.map((x) => (x === r ? null : spot(x))), ended: back });
  };

  const drawRows = () => {
    offs.clear();
    list.replaceChildren(...rows.map((r, i) => {
      const parse = (k: Key, text: string) => (k === 'x' || k === 'y' ? readNumber(text, { unit: 'm', ambiguousAbove: 1000 }) : readCoordinate(text));
      const inputs = {} as Record<Key, HTMLInputElement>;
      const field = (k: Key, label: string) => {
        const input = h('input', { type: 'text', id: `survey-${k}-${i}`, 'data-survey': k, autocomplete: 'off', inputmode: k === 'x' || k === 'y' ? 'text' : 'decimal' }) as HTMLInputElement;
        inputs[k] = input;
        input.value = r.text[k];
        const error = inlineError(input);
        const take = (key: Key, text: string) => { const p = parse(key, text); r.text[key] = text; r.value[key] = p.ok ? p.value : undefined; return p; };
        input.oninput = () => {
          const pair = k === 'e' || k === 'n' ? readCoordinates(input.value) : null;
          if (take(k, input.value).ok || pair) error.set('');
          check();
        };
        input.onchange = () => {
          const pair = k === 'e' || k === 'n' ? readCoordinates(input.value) : null;
          if (pair) { take('e', inputs.e.value = String(pair[0])); take('n', inputs.n.value = String(pair[1])); check(); return error.set(''); }
          const p = take(k, input.value);
          error.set(p.ok ? '' : p.message);
        };
        input.addEventListener('paste', () => setTimeout(() => { if (readCoordinates(input.value)) input.onchange?.(new Event('change')); }));
        const p = parse(k, r.text[k]);
        if (!p.ok) error.set(p.message);
        return h('div', {}, h('label', { for: input.id }, label), input, error.el);
      };
      const off = h('span', { class: 'off', 'data-survey-off': '' });
      offs.set(r, off);
      const title = t('Point {n}', { n: i + 1 });
      const remove = button(t('Remove'), () => {
        rows.splice(i, 1);
        drawRows();
        (list.querySelectorAll<HTMLElement>('[data-survey-remove]')[Math.min(i, rows.length - 1)] ?? add).focus();
      }, { 'data-survey-remove': '', 'aria-label': t('Remove point {n}', { n: i + 1 }) });
      return h('fieldset', { class: 'survey-point', 'data-survey-point': String(i) }, h('legend', {}, r.name ? `${title} · ${r.name}` : title),
        h('div', { class: 'pair' }, field('x', t('On the plan, x')), field('y', t('On the plan, y')), field('e', t('Survey, east (E)')), field('n', t('Survey, north (N)'))),
        h('div', { class: 'acts' }, button(t('Pick on the plan'), () => pick(r), { 'data-survey': 'pick' }), remove, off));
    }));
    check();
  };

  const add = button(t('Add a point'), () => {
    rows.push(row());
    drawRows();
    list.querySelector<HTMLElement>(`[data-survey-point="${rows.length - 1}"] [data-survey=pick]`)?.focus();
  }, { 'data-survey-add': '' });
  const form = h('form', {}, h('h3', { id: 'survey-title' }, t('Survey points')),
    h('p', { class: 'parcel-note' }, t('Give at least two spots that are known both on the plan and in the survey, as far from each other as you can.')),
    h('label', {}, t('Unit of the coordinates'), unit), h('label', {}, t('Coordinate system'), system),
    h('p', { class: 'parcel-note' }, t('It is in the papers of the survey. When it is known, a file in another system can be converted.')), list, add, report, drawing,
    ...(stored && !stored.rigid ? [h('label', { class: 'parcel-check' }, keep, t('Keep the lengths of the survey'))] : []),
    h('p', { class: 'parcel-note' }, t('The survey points say where the house is. They stay in the house file, and are left out when you share the project without its position.')),
    h('div', { class: 'actions' }, cancel, go)) as HTMLFormElement;
  const dialog = h('dialog', { class: 'sheet-dialog ask-dialog parcel-import survey-points', 'aria-labelledby': 'survey-title' }, form) as HTMLDialogElement;
  let leaving = true;        // false while the dialog steps aside for a pick
  const finish = () => { dialog.remove(); };

  system.onchange = () => { crs = system.value; check(); };
  unit.onchange = () => { units = unit.value as Units; check(); };
  keep.onchange = () => { rigid = keep.checked; check(); };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (go.disabled || ed.alternative !== null) return;
    const { points } = read(), line = !!house().site.parcel?.imported;
    const before = ed.doc!.toString();
    if (!ed.edit((doc) => writeSurveyPoints(doc, points, units, rigid, stored, crs || null))) {
      return void report.append(h('p', { role: 'alert' }, ed.refusal));
    }
    if (ed.doc!.toString() !== before && !o.done) {
      ed.toast(!points.length ? t('The survey points were removed.') : line ? t('The survey points were saved. The property line stays where it is: bring in its file again to place it by them.') : t('The survey points were saved.'));
    }
    dialog.close();
  };
  cancel.onclick = () => dialog.close();
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onkeyup = (e) => e.stopPropagation();
  dialog.onclose = () => { if (!leaving) return; finish(); o.done?.(); };
  document.body.append(dialog);
  drawRows();
  dialog.showModal();
  list.querySelector<HTMLElement>('[data-survey=pick]')?.focus();
}
