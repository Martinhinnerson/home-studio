// "What to try": the question asked for a spot (#748). A template, a house already here, one from another house file
// or from one of this house's alternatives, or one of My houses.
import { HouseDocument } from '../core/document.ts';
import { buildingsIn } from '../core/tryout.ts';
import { fieldLength, fieldUnit } from '../core/display-units.ts';
import { altTitle } from './alternatives-logic.ts';
import type { AltEntry } from './alternatives-store.ts';
import { buildingParams, buildingTemplates, fileName } from './building-add-logic.ts';
import { t } from './i18n.ts';
import { lengthInput } from './length-input.ts';
import { forgetHouse, hasMyHouses, myHouses } from './my-houses.ts';
import { TEMPLATE_TEXT } from './new-house.ts';
import { h } from './panel.ts';
import { altHouseText } from './renovation-logic.ts';
import type { Editor } from './editor.ts';
import { titleOfAlternative, type TrySource } from './tryout-logic.ts';

export interface Asked { source: TrySource; title: string; rot: number; /** only for a new spot */ spot: string }
export interface Ask { /** a new spot's suggested name; null when the spot exists */ spot: string | null; at: string; rot: number; alternatives: AltEntry[] }

type Kind = 'template' | 'here' | 'file' | 'alternative' | 'mine';
const usable = (text: string): string[] => { try { return buildingsIn(HouseDocument.parse(text).raw()); } catch { return []; } };

export function askWhat(ed: Editor, ask: Ask): Promise<Asked | null> {
  return new Promise((resolve) => {
    const real = ed.fileDoc!.toString(), here = usable(real);
    const alternatives = ask.alternatives.map((e) => { try { const text = altHouseText(e.alt); return { title: titleOfAlternative(e.alt, altTitle(e.alt)), text, buildings: usable(text) }; } catch { return null; } })
      .filter((a): a is { title: string; text: string; buildings: string[] } => !!a?.buildings.length);
    let file: { text: string; name: string; buildings: string[] } | null = null;
    const kinds: [Kind, string, boolean][] = [
      ['template', t('A template'), true], ['here', t('A house already on this plot'), here.length > 0], ['mine', t('One of My houses'), hasMyHouses() && myHouses().length > 0],
      ['file', t('A house from another house file'), true], ['alternative', t('A house from one of this house’s alternatives'), alternatives.length > 0],
    ];
    const radios = kinds.filter((k) => k[2]).map(([k, label], i) => {
      const r = h('input', { type: 'radio', name: 'try-kind', value: k }) as HTMLInputElement;
      r.checked = i === 0;
      r.onchange = () => sync();
      return h('label', {}, r, label);
    });
    const kind = () => radios.map((l) => l.querySelector('input')!).find((r) => r.checked)!.value as Kind;
    const select = (id: string, options: [string, string][]) => h('select', { 'data-try': id }, ...options.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
    const row = (label: string, el: Node) => h('label', {}, label, el);
    const template = select('template', buildingTemplates().map((x) => [x.id, TEMPLATE_TEXT[x.id]?.[0] ?? x.name]));
    template.value = 'small-cottage';
    const text = (id: string, value: string) => { const i = h('input', { type: 'text', 'data-try': id }) as HTMLInputElement; i.value = value; return i; };
    const size = (id: 'width' | 'depth') => { const i = text(id, ''); i.inputMode = 'decimal'; return i; };
    const width = size('width'), depth = size('depth');
    const unit = fieldUnit() ? ` (${fieldUnit()})` : '';
    const sizes = () => {
      for (const [i, id] of [[width, 'width'], [depth, 'depth']] as const) {
        const p = buildingParams(template.value).find((x) => x.name === id);
        i.value = p ? fieldLength(Number(p.default)) : '';
        i.disabled = !p;
      }
    };
    const hereList = select('building', here.map((b) => [b, b]));
    const mine = select('mine', myHouses().map((m) => [m.id, m.name]));
    const forget = h('button', { type: 'button', 'data-try': 'forget' }, t('Remove from My houses')) as HTMLButtonElement;
    forget.onclick = () => void forgetHouse(ed, mine.value, () => {
      mine.replaceChildren(...myHouses().map((m) => h('option', { value: m.id }, m.name)));
      if (!myHouses().length) { radios.find((l) => l.querySelector('input')!.value === 'mine')!.hidden = true; radios[0]!.querySelector('input')!.checked = true; }
      sync();
    });
    const alts = select('alternative', alternatives.map((a, i) => [String(i), a.title]));
    const inAlt = select('alt-building', []);
    const fillAlt = () => inAlt.replaceChildren(...(alternatives[Number(alts.value)]?.buildings ?? []).map((b) => h('option', { value: b }, b)));
    alts.onchange = () => { fillAlt(); sync(); };
    const inFile = select('file-building', []);
    const pick = h('input', { type: 'file', accept: '.yaml,.yml', 'data-try': 'file' }) as HTMLInputElement;
    pick.onchange = async () => {
      const f = pick.files?.[0];
      if (!f) return;
      const content = await f.text();
      let ok = true;
      try { HouseDocument.parse(content).house({ dir: '.' }); } catch { ok = false; }
      if (!ok) { file = null; alert.textContent = t('That is not a house file that can be opened.'); return sync(); }
      file = { text: content, name: fileName(content, f.name), buildings: usable(content) };
      inFile.replaceChildren(h('option', { value: '' }, t('Its main house')), ...file.buildings.map((b) => h('option', { value: b }, b)));
      alert.textContent = '';
      sync();
    };
    const spot = text('spot', ask.spot ?? '');
    spot.maxLength = 60;
    const name = text('name', '');
    name.maxLength = 80;
    let typed = false;
    name.oninput = () => { typed = true; };
    const turn = text('turn', String(ask.rot));
    turn.inputMode = 'decimal';
    const boxes: Record<Kind, HTMLElement> = {
      template: h('div', { class: 'design-new-size' }, row(t('Template'), template), row(t('Width, outside') + unit, width), row(t('Depth, outside') + unit, depth)),
      here: h('div', { class: 'design-new-size' }, row(t('House'), hereList)),
      mine: h('div', { class: 'design-new-size' }, row(t('House'), mine), forget),
      file: h('div', { class: 'design-new-size' }, row(t('House file'), pick), row(t('Which house'), inFile)),
      alternative: h('div', { class: 'design-new-size' }, row(t('Alternative'), alts), row(t('Which house'), inAlt)),
    };
    const describe = (): string => {
      const k = kind();
      if (k === 'template') return `${template.selectedOptions[0]?.textContent} ${width.value} × ${depth.value}`;
      if (k === 'here') return hereList.value;
      if (k === 'mine') return mine.selectedOptions[0]?.textContent ?? '';
      if (k === 'file') return file ? (inFile.value || file.name) : '';
      return alternatives.length ? `${alternatives[Number(alts.value)]!.title}: ${inAlt.value}` : '';
    };
    const sync = () => {
      for (const [k, el] of Object.entries(boxes)) el.hidden = k !== kind();
      if (!typed) name.value = describe().slice(0, 80);
    };
    template.onchange = () => { sizes(); sync(); };
    for (const el of [width, depth]) el.oninput = () => sync();
    for (const el of [hereList, mine, inAlt, inFile]) el.onchange = () => sync();
    const alert = h('p', { role: 'alert', class: 'err' });
    const source = (): TrySource | string => {
      const k = kind();
      if (k === 'template') {
        const params: Record<string, number> = {};
        for (const [i, id] of [[width, 'width'], [depth, 'depth']] as const) {
          if (i.disabled) continue;
          const r = lengthInput(i.value, { min: 1, max: 60 });
          if (!r.ok) return r.message;
          params[id] = r.metres;
        }
        return { kind: 'template', id: template.value, params };
      }
      if (k === 'here') return { kind: 'text', text: real, building: hereList.value };
      if (k === 'mine') { const m = myHouses().find((x) => x.id === mine.value); return m ? { kind: 'text', text: m.text, building: null } : t('Choose one.'); }
      if (k === 'file') return file ? { kind: 'text', text: file.text, building: inFile.value || null } : t('Choose a house file.');
      const a = alternatives[Number(alts.value)];
      return a ? { kind: 'text', text: a.text, building: inAlt.value } : t('Choose one.');
    };
    let result: Asked | null = null;
    const cancel = h('button', { type: 'button' }, t('Cancel')) as HTMLButtonElement;
    const form = h('form', {},
      h('h3', { id: 'try-title' }, ask.spot === null ? t('Another house to try at {spot}', { spot: ask.at }) : t('Try a house here')),
      h('fieldset', {}, h('legend', {}, t('What to try')), ...radios), ...Object.values(boxes),
      ask.spot === null ? '' : row(t('Name of the spot'), spot), row(t('Name of this choice'), name), row(t('Turned (degrees)'), turn), alert,
      h('div', { class: 'actions' }, cancel, h('button', { type: 'submit', class: 'primary', 'data-act': 'try' }, t('Try it')))) as HTMLFormElement;
    const dialog = h('dialog', { class: 'sheet-dialog ask-dialog design-dialog try-dialog', 'aria-labelledby': 'try-title' }, form) as HTMLDialogElement;
    form.onsubmit = (e) => {
      e.preventDefault();
      const s = source(), deg = Number(turn.value.trim().replace(',', '.') || 0);
      if (typeof s === 'string') return void (alert.textContent = s);
      if (!Number.isFinite(deg)) return void (alert.textContent = t('Write the angle in degrees.'));
      if (ask.spot !== null && !spot.value.trim()) return spot.focus();
      if (!name.value.trim()) return name.focus();
      result = { source: s, title: name.value.trim(), rot: deg, spot: ask.spot === null ? ask.at : spot.value.trim() };
      dialog.close();
    };
    cancel.onclick = () => dialog.close();
    dialog.onkeydown = (e) => e.stopPropagation();
    dialog.onkeyup = (e) => e.stopPropagation();
    dialog.onclose = () => { dialog.remove(); resolve(result); };
    sizes();
    fillAlt();
    sync();
    document.body.append(dialog);
    dialog.showModal();
    radios[0]!.querySelector('input')!.focus();
  });
}
