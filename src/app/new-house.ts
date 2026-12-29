// The "New house" dialog (#425): an empty house, as before, or a template (src/core/templates.ts) with its few
// questions and a plan that redraws as they are answered. Built in the page, so it works in the static demo.
// A template is one house file and nothing else; main.ts opens it exactly like the empty house.

import { displayUnits, fieldUnit, showArea, showLength, saidIn } from '../core/display-units.ts';
import { HouseDocument } from '../core/document.ts';
import { mainFloors } from '../core/outbuild.ts';
import type { House } from '../core/spec.ts';
import { planHouse, TemplateError, templates, type TemplateInfo, type TemplateParam } from '../core/templates.ts';
import { lengthInput } from './length-input.ts';
import { inlineError, readNumber, type Parsed } from './controls.ts';
import { h } from './panel.ts';
import { planSvg } from './plan.ts';
import { siteBounds, sitePlanSvg } from './plan-site.ts';
import { PAPER } from './plan-style.ts';
import { readableLabels } from './preview-labels.ts';
import { t, tn } from './i18n.ts';
import { roomSay } from './template-say.ts';

/** The choice that is not a template: today's empty house. */
const EMPTY = 'empty-house';

/** Each template's name and what it gives. */
export const TEMPLATE_TEXT: Record<string, [name: string, description: string]> = {
  [EMPTY]: [t('Empty house'), t('A ground floor with nothing on it yet. Draw the walls and rooms yourself.')],
  villa: [t('Villa'), t('A one-storey villa: living room and kitchen to the south, bedrooms off a corridor, a hip roof.')],
  'two-storey': [t('Two-storey house'), t('Living room, kitchen and a shower room downstairs, bedrooms and a bathroom upstairs, a U stair in the hall.')],
  'one-and-a-half': [t('1½-storey house'), t('The Swedish 1½-storey house: bedrooms under a gable roof with knee walls, two dormers and roof windows.')],
  hillside: [t('Hillside house'), t('A two-storey house on a level pad cut into a slope that rises to the north, under a low shed roof.')],
  apartment: [t('Apartment'), t('One flat on one floor with a balcony; no garden and no roof.')],
  cottage: [t('Cottage'), t('A small red cottage with white frames under a steep tiled roof.')],
  'small-cottage': [t('Small cottage'), t('One room with a kitchenette and a bathroom under a low tiled gable roof.')],
  garage: [t('House with garage'), t('A one-storey house with a detached garage beside it and a driveway to the street.')],
  empty: [t('Empty plot'), t('A plot of lawn with nothing on it: draw the house yourself.')],
};

export const PARAM_LABEL: Record<string, string> = {
  width: t('Width'), depth: t('Depth'), storeys: t('Storeys'), storey_height: t('Ceiling height'), roof: t('Roof'),
  pitch: t('Roof pitch'), bedrooms: t('Bedrooms'), plot_width: t('Plot width'), plot_depth: t('Plot depth'),
  slope: t('Slope'), cars: t('Garage cars'), knee: t('Knee wall'),
};

/** What a parameter's field is called: a size measured outside the walls says so. */
export const paramLabel = (p: TemplateParam): string => (p.outside ? (p.name === 'width' ? t('Width, outside') : t('Depth, outside')) : PARAM_LABEL[p.name] ?? p.label);

const CHOICE: Record<string, string> = { gable: t('gable'), hip: t('hip'), shed: t('shed'), flat: t('flat'), gambrel: t('gambrel'), 'half-hip': t('half-hip') };

/** A typed value of a template's parameter. Empty is `undefined`: the template's own default. */
export function readParam(p: TemplateParam, text: string): Parsed<number | string | undefined> {
  const s = text.trim();
  if (p.type === 'choice') return { ok: true, value: s };
  if (!s) return { ok: true, value: undefined };
  let n: number;
  if (p.unit === 'm') {
    // any size is read, a big plot too: the parameter's own limits say what is too much
    const r = lengthInput(s, { signed: true, ambiguousAbove: Infinity, min: -Infinity, max: Infinity });
    if (!r.ok) return { ok: false, message: t('"{text}" is not a number', { text: s }) };
    n = r.metres;
  } else {
    const r = readNumber(s, { unit: p.unit === 'deg' ? '°' : undefined });
    if (!r.ok) return r;
    n = r.value!;
  }
  const length = p.unit === 'm' && displayUnits() !== 'm', limit = (v: number) => (length ? showLength(v) : v);
  const u = length ? '' : p.unit === 'm' ? ' m' : p.unit === 'deg' ? '°' : '';
  if (p.min !== undefined && n < p.min) return { ok: false, message: t('At least {min}{u}', { min: limit(p.min), u }) };
  if (p.max !== undefined && n > p.max) return { ok: false, message: t('At most {max}{u}', { max: limit(p.max), u }) };
  if (p.type === 'integer' && !Number.isInteger(n)) return { ok: false, message: t('Enter a whole number') };
  return { ok: true, value: n };
}

const raised = (text: string, v: { from: string; to: string }) => saidIn(text, [[v.from, Number(v.from)], [v.to, Number(v.to)]]);
/** What the template changed to make the answers fit, in the editor's language. */
export function noteText(note: string): string | null {
  let m = /^depth raised from (\S+) m to (\S+) m to fit the rooms( and the stair)?$/.exec(note);
  if (m) {
    const vars = { from: m[1]!, to: m[2]! };
    return m[3] ? raised(t('The depth was raised from {from} m to {to} m to fit the rooms and the stair.', vars), vars)
      : raised(t('The depth was raised from {from} m to {to} m to fit the rooms.', vars), vars);
  }
  m = /^(\d+) bedrooms? fit, not (\d+): make the house wider( or add a storey)?$/.exec(note);
  if (m) {
    const n = Number(m[1]), vars = { want: m[2]! };
    return m[3] ? tn(n, 'Only {n} bedroom fits, not {want}. Make the house wider or add a storey.', 'Only {n} bedrooms fit, not {want}. Make the house wider or add a storey.', vars)
      : tn(n, 'Only {n} bedroom fits, not {want}. Make the house wider.', 'Only {n} bedrooms fit, not {want}. Make the house wider.', vars);
  }
  m = /^plot width raised from (\S+) m to (\S+) m to fit the house( and the garage)?$/.exec(note);
  if (m) {
    const vars = { from: m[1]!, to: m[2]! };
    return m[3] ? raised(t('The plot width was raised from {from} m to {to} m to fit the house and the garage.', vars), vars)
      : raised(t('The plot width was raised from {from} m to {to} m to fit the house.', vars), vars);
  }
  m = /^plot depth raised from (\S+) m to (\S+) m to fit the house$/.exec(note);
  if (m) {
    const vars = { from: m[1]!, to: m[2]! };
    return raised(t('The plot depth was raised from {from} m to {to} m to fit the house.', vars), vars);
  }
  return null;
}

/** A template's refusal in the editor's language, where there is a translation. */
export function errorText(message: string): string {
  const m = /^small-cottage: at most (\S+) m² /.exec(message);
  return m ? t('A small cottage is at most {area} outside the walls. Make it narrower or shallower, or use the Cottage template.', { area: showArea(Number(m[1]), (a) => `${a} m²`) }) : message;
}

const picture = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** The plan pictures of a house: a tab per floor when there are walls, and the plot seen from above. */
function views(house: House, plot: boolean): { id: string; label: string; svg: () => string }[] {
  const out = mainFloors(house.floors).filter((f) => f.walls.length || f.rooms.length)
    .map((f) => ({ id: f.id, label: f.name || f.id, svg: () => planSvg(f) }));
  if (plot) {
    out.push({ id: 'plot', label: t('Plot'), svg: () => {
      const [x0, y0, x1, y1] = siteBounds(house), m = 1, w = x1 - x0 + 2 * m, d = y1 - y0 + 2 * m;
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0 - m} ${-y1 - m} ${w} ${d}" width="1000" height="${Math.ceil(1000 * d / w)}"><rect x="${x0 - m}" y="${-y1 - m}" width="${w}" height="${d}" fill="${PAPER}"/>${sitePlanSvg(house)}</svg>`;
    } });
  }
  return out;
}

let open = false;

/** `emptyText` writes the empty house; `create` opens the text and says whether it did (the person may keep the
 *  open house when asked about unsaved changes, and the dialog then stays). */
export function newHouseDialog(emptyText: (name: string) => string, create: (text: string, template: boolean) => boolean | Promise<boolean>): void {
  if (open) return;
  open = true;
  const list = templates();
  let chosen = EMPTY;
  const typed: Record<string, Record<string, string>> = {};      // what was typed, kept per template
  let view = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let text = '';
  let fields: { p: TemplateParam; input: HTMLInputElement | HTMLSelectElement; error: ReturnType<typeof inlineError> }[] = [];

  const name = h('input', { type: 'text', name: 'name', value: t('New house'), autocomplete: 'off', maxlength: '80' }) as HTMLInputElement;
  const cards = [EMPTY, ...list.map((x) => x.id)].map((id) => {
    const radio = h('input', { type: 'radio', name: 'template', value: id }) as HTMLInputElement;
    radio.checked = id === chosen;
    radio.onchange = () => choose(id);
    return h('label', { class: 'nh-card' }, radio, h('span', {}, TEMPLATE_TEXT[id]?.[0] ?? list.find((x) => x.id === id)!.name));
  });
  const description = h('p', { class: 'nh-desc', id: 'new-house-desc' });
  const questions = h('div', { class: 'nh-fields' });
  const tabs = h('div', { class: 'nh-tabs', role: 'group', 'aria-label': t('Plan shown') });
  const image = h('img', { alt: t('Plan of the new house') }) as HTMLImageElement;
  const notes = h('ul', { class: 'nh-notes', 'aria-live': 'polite' });
  const alert = h('p', { role: 'alert' });
  const cancel = h('button', { type: 'button' }, t('Cancel'));
  const go = h('button', { type: 'submit', class: 'on' }, t('Create'));
  const form = h('form', { novalidate: '' },
    h('h2', { id: 'new-house-title' }, t('New house')),
    h('div', { class: 'nh-body' },
      h('div', { class: 'nh-ask' },
        h('label', { class: 'nh-field' }, h('span', {}, t('Name')), name),
        h('fieldset', { 'aria-describedby': 'new-house-desc' }, h('legend', {}, t('Start with')), h('div', { class: 'nh-cards' }, ...cards)),
        description, questions),
      h('div', { class: 'nh-preview' }, tabs, h('div', { class: 'nh-picture' }, image), notes)),
    alert,
    h('div', { class: 'acts' }, cancel, go)) as HTMLFormElement;
  const dialog = h('dialog', { class: 'sheet-dialog new-house-dialog', 'aria-labelledby': 'new-house-title' }, form) as HTMLDialogElement;

  const houseName = () => name.value.trim() || t('New house');

  /** Read the fields, write the house they describe and draw it. An unreadable value leaves the last picture. */
  function update(): void {
    clearTimeout(timer);
    timer = undefined;
    alert.textContent = '';
    const values: Record<string, number | string> = {};
    let bad = false;
    for (const f of fields) {
      const r = readParam(f.p, f.input.value);
      f.error.set(r.ok ? '' : r.message);
      if (!r.ok) bad = true; else if (r.value !== undefined) values[f.p.name] = r.value;
    }
    const pitch = fields.find((f) => f.p.name === 'pitch'), roof = fields.find((f) => f.p.name === 'roof');
    if (pitch && roof) pitch.input.disabled = roof.input.value === 'flat' && pitch.input.getAttribute('aria-invalid') !== 'true';
    text = '';
    dialog.classList.toggle('stale', bad);
    if (bad) return;
    try {
      let said: string[] = [];
      if (chosen === EMPTY) text = emptyText(houseName());
      else {
        const made = planHouse(chosen, values, { name: houseName(), say: roomSay(t) });
        text = made.text;
        said = made.notes.map((n) => noteText(n) ?? n);
      }
      notes.replaceChildren(...said.map((s) => h('li', {}, s)));
      draw();
    } catch (e) {
      text = '';
      dialog.classList.add('stale');
      alert.textContent = e instanceof TemplateError ? errorText(e.message) : t('Could not make the house: {n}', { n: (e as Error).message });
    }
  }

  function draw(): void {
    const house = HouseDocument.parse(text).house({ dir: '.' });
    const info = list.find((x) => x.id === chosen);
    const all = views(house, !info || info.params.some((p) => p.name === 'plot_width'));
    const shown = all.find((v) => v.id === view) ?? all[0];
    tabs.replaceChildren(...(all.length > 1 ? all.map((v) => {
      const b = h('button', { type: 'button', 'aria-pressed': String(v === shown), 'data-view': v.id }, v.label);
      if (v === shown) b.classList.add('on');
      b.onclick = () => { view = v.id; draw(); tabs.querySelector<HTMLElement>(`[data-view="${v.id}"]`)?.focus(); };
      return b;
    }) : []));
    image.src = picture(readableLabels(shown!.svg(), image.clientWidth || 360, image.clientHeight || 300));
  }

  const later = () => { clearTimeout(timer); text = ''; timer = setTimeout(update, 350); };

  function field(p: TemplateParam, value: string): HTMLElement {
    const label = paramLabel(p);
    let input: HTMLInputElement | HTMLSelectElement;
    if (p.type === 'choice') {
      input = h('select', { name: p.name }, ...p.choices!.map((c) => h('option', { value: c }, CHOICE[c] ?? c))) as HTMLSelectElement;
      input.value = value || String(p.default);
    } else {
      input = h('input', { type: 'text', name: p.name, inputmode: p.type === 'integer' ? 'numeric' : 'decimal', autocomplete: 'off', placeholder: String(p.default) }) as HTMLInputElement;
      input.value = value;
    }
    const error = inlineError(input);
    fields.push({ p, input, error });
    const unit = p.unit === 'm' ? fieldUnit() : p.unit === 'deg' ? '°' : '';
    const range = p.type === 'choice' ? '' : p.unit === 'm' ? (displayUnits() === 'm' ? `${p.min}–${p.max} m` : `${showLength(p.min!)} – ${showLength(p.max!)}`) : `${p.min}–${p.max}${unit}`;
    const answer = (now: boolean) => { (typed[chosen] ??= {})[p.name] = input.value; if (now) update(); else later(); };
    if (p.type === 'choice') input.onchange = () => answer(true);
    else input.oninput = () => answer(false);
    return h('div', { class: 'nh-field' },
      h('label', {}, h('span', {}, unit ? `${label} (${unit})` : label), input),
      ...(range ? [h('small', {}, range)] : []), error.el);
  }

  function choose(id: string): void {
    chosen = id;
    view = '';
    fields = [];
    const info: TemplateInfo | undefined = list.find((x) => x.id === id);
    description.textContent = TEMPLATE_TEXT[id]?.[1] ?? info?.description ?? '';
    questions.replaceChildren(...(info?.params ?? []).map((p) => field(p, typed[id]?.[p.name] ?? (p.type === 'choice' ? '' : String(p.default)))));
    update();
  }

  name.oninput = later;
  form.onsubmit = async (event) => {
    event.preventDefault();
    update();
    const wrong = fields.find((f) => f.input.getAttribute('aria-invalid') === 'true');
    if (wrong) { wrong.input.focus(); return; }
    if (text && await create(text, chosen !== EMPTY)) dialog.close();
  };
  cancel.onclick = () => dialog.close();
  // the editor's shortcuts stay out while it is open: closed, it keeps the focus until the next frame, and a Save pressed
  // right after Create is the editor's (#787)
  dialog.onkeydown = (event) => { if (dialog.open) event.stopPropagation(); };
  dialog.onclose = () => { clearTimeout(timer); open = false; dialog.remove(); };
  document.body.append(dialog);
  choose(chosen);
  dialog.showModal();
  // the chosen card: arrows change it and Enter creates, without raising a phone's keyboard
  dialog.querySelector<HTMLElement>('[name=template]:checked')!.focus();
}
