// Components and the house's door and window styles in the panel (#547, #549, on #222). In the inspector: the
// component a thing, lamp or stair follows (a picker), the railing component of a deck, terrace, balcony, stair or
// void, the keys each takes from it ("from <component>") or overrides ("over <component>", with a reset), and
// "Make a component from this…" for the selection; on an opening, its style from the built-in and the house's own
// styles. In the House tab: the definitions with their use counts, each key in a typed control (a length in the
// chosen units, a material, a checkbox, a choice, a size), rename and delete (with detach while used). Names and
// yes/no questions are the editor's own dialogs (ask-dialog.ts). Every change is one command of the shared layer
// (commands.ts), so each is one undo step; with several things selected that follow the same component, a field
// writes to all of them in that one step.

import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { h } from './panel.ts';
import { icon } from './icons.ts';
import { t, tn } from './i18n.ts';
import { itemWord } from './words.ts';
import { numberField } from './controls.ts';
import { materialField } from './materials-library.ts';
import { askConfirm, askText } from './ask-dialog.ts';
import { makeComponentFromSelection } from './component-actions.ts';
import { resolveComponents } from '../core/components.ts';
import { lookupStyle, OPENING_STYLES, resolveStyles } from '../geom/opening-styles.ts';
import { setDoorStyle } from './door-opens.ts';
import { chooseLook, FIELD_KEYS, keyWord, listedLook, lookRows, pressedLooks, shownKey, sideWord } from './opening-looks.ts';
import { DOUBLE_LEAVES, doubleLeafOf, doubleStyle, stylePicture } from './opening-style-picker.ts';
import {
  colourHex, componentChoices, componentId, componentUseCounts, detachRailingCommands, hexColour, holderContext, holderFields, holderOf,
  keyControl, makeableKind, overrideKey, parseValue, railingSlotOf, setKeyCommands, showValue, styleChoices, styleUseCounts, uidAt, unitRows,
  unitsValue, UNIT_KINDS, type KeyContext, type KeyControl,
} from './component-logic.ts';

type Obj = Record<string, any>;
type Path = (string | number)[];
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const get = (raw: any, p: readonly (string | number)[]) => p.reduce((o: any, k) => o?.[k], raw);

/** Run commands as one edit; false (and the refusal told) when refused. */
const run = (ed: Editor, cmds: EditCommand[]): boolean => !!cmds.length && ed.edit((d) => { applyCommands(d, cmds); });

let fid = 0;
const nextId = () => `comp-field-${++fid}`;
function row(label: string, ...controls: (Node | string)[]): HTMLElement {
  const vals = h('div', { class: 'vals' }, ...controls);
  const input = vals.querySelector('input, select');
  if (!input) return h('div', { class: 'f' }, h('span', {}, label), vals);
  if (!input.id) input.id = nextId();
  return h('div', { class: 'f' }, h('label', { for: input.id }, label), vals);
}
function button(text: string, fn: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  const b = h('button', { type: 'button', ...attrs }, text) as HTMLButtonElement;
  b.onclick = fn;
  return b;
}
function textInput(value: string, label: string, commit: (text: string) => void, id?: string): HTMLInputElement {
  const i = h('input', { type: 'text', value, 'aria-label': label, ...(id ? { id } : {}) }) as HTMLInputElement;
  i.onchange = () => { if (i.value !== value) commit(i.value); };
  return i;
}

// --- typed controls (#549) ----------------------------------------------------------------------------------------

const UNIT_LABEL: Record<(typeof UNIT_KINDS)[number], string> = { door: t('Door|unit'), drawers: t('Drawers'), tall: t('Tall|unit'), corner: t('Corner|unit'), filler: t('Filler|unit') };

/** The controls for one key: `commit` gets the new value (null: take the key out). The control's kind is in
 *  data-control on its first element, for the tests and the styles. `shown`: the value that counts while the key is
 *  not given (a style's own fields, #883). */
export function keyEditor(ed: Editor, ctl: KeyControl, key: string, value: unknown, label: string, commit: (v: unknown) => void, ctx?: KeyContext, shown?: unknown): HTMLElement[] {
  const id = nextId();
  const tag = (els: HTMLElement[]) => { els[0]?.setAttribute('data-control', ctl.kind); return els; };
  const hint = (v: unknown) => (typeof v === 'number' ? { placeholder: String(v) } : {});
  const length = (v: unknown, lab: string, done: (n: number | null) => void, fieldId = nextId()) => {
    const f = numberField({ id: fieldId, label: lab, unit: 'm', value: typeof v === 'number' ? v : '', ...hint(shown), commit: (n) => { done(n); } });
    return h('span', { class: 'unit comp-len' }, ...f.nodes);
  };
  switch (ctl.kind) {
    case 'length': return tag([length(value, label, (n) => commit(n), id)]);
    case 'number': {
      const f = numberField({ id, label, value: typeof value === 'number' ? value : '', ...hint(shown), commit: (n) => {
        if (n !== null && ctl.whole && !Number.isInteger(n)) return t('A whole number');
        commit(n);
      } });
      return tag([h('span', { class: 'comp-num' }, ...f.nodes)]);
    }
    case 'material': {
      const f = materialField(ed, { id, label, value: typeof value === 'string' ? value : '', commit: (m) => { commit(m || null); } });
      return tag([h('span', { class: 'comp-mat' }, ...f.nodes)]);
    }
    case 'colour': {
      const i = h('input', { type: 'color', id, 'aria-label': label, value: colourHex(value) }) as HTMLInputElement;
      i.onchange = () => commit(hexColour(i.value));
      return tag([i]);
    }
    case 'bool': {
      const i = h('input', { type: 'checkbox', id, 'aria-label': label }) as HTMLInputElement;
      i.checked = (value ?? shown) === true;
      i.onchange = () => commit(i.checked);
      return tag([i]);
    }
    case 'enum': {
      const s = h('select', { id, 'aria-label': label }) as HTMLSelectElement;
      if (value === undefined || value === null) s.append(new Option(t('Default|value'), ''));
      s.append(...ctl.options.map((o) => new Option(key === 'side' ? sideWord(o) : o, o)));
      if (typeof value === 'string' && !ctl.options.includes(value)) s.append(new Option(value, value));
      s.value = typeof value === 'string' ? value : '';
      s.onchange = () => commit(s.value || null);
      return tag([s]);
    }
    case 'size': {
      const v = Array.isArray(value) ? value : [];
      const out = ['W', 'D', 'H'].map((axis, i) => length(v[i], `${label} ${axis}`, (n) => {
        const next = [0, 1, 2].map((k) => (k === i ? n : typeof v[k] === 'number' ? v[k] : null));
        commit(next.every((x) => x === null) ? null : next);
      }, i === 0 ? id : nextId()));
      return tag([h('span', { class: 'comp-size' }, out[0]!, '×', out[1]!, '×', out[2]!)]);
    }
    case 'units': {
      const rows = unitRows(value);
      const put = (next: typeof rows) => commit(next.length ? unitsValue(next) : null);
      const list = h('div', { class: 'comp-units', 'data-units': '' });
      rows.forEach((r, i) => {
        const kind = h('select', { 'aria-label': t('Unit {n} kind', { n: i + 1 }), 'data-unit-kind': String(i) }) as HTMLSelectElement;
        kind.append(...UNIT_KINDS.map((k) => new Option(UNIT_LABEL[k], k)));
        kind.value = r.kind;
        kind.onchange = () => put(rows.map((x, k) => (k === i ? { w: x.w, kind: kind.value as typeof x.kind } : x)));
        const parts: (Node | string)[] = [length(r.w, t('Unit {n} width', { n: i + 1 }), (n) => { if (n !== null) put(rows.map((x, k) => (k === i ? { ...x, w: n } : x))); }, i === 0 ? id : nextId()), kind];
        if (r.kind === 'drawers') {
          const f = numberField({ label: t('Drawers'), value: r.drawers ?? 3, min: 1, max: 6, commit: (n) => { put(rows.map((x, k) => (k === i ? { ...x, drawers: n ?? undefined } : x))); } });
          f.input.size = 2;
          parts.push(h('span', { class: 'comp-num' }, ...f.nodes));
        }
        const del = h('button', { type: 'button', class: 'comp-reset', 'aria-label': t('Remove unit {n}', { n: i + 1 }), title: t('Remove unit {n}', { n: i + 1 }) }) as HTMLButtonElement;
        del.append(icon('close'));
        del.onclick = () => put(rows.filter((_, k) => k !== i));
        list.append(h('div', { class: 'comp-unit' }, ...parts, del));
      });
      list.append(button(t('Add a unit'), () => (ctx?.addUnit ? ctx.addUnit(rows) : put([...rows, { w: 0.6, kind: 'door' }])), { 'data-act': 'add-unit' }));
      return tag([list]);
    }
    case 'group': {
      const obj = isObj(value) ? value : null;
      const box = h('div', { class: 'comp-group', 'data-group': key });
      if (ctl.off) {
        const on = h('input', { type: 'checkbox', id, 'aria-label': t('{key}: on', { key: label }) }) as HTMLInputElement;
        on.checked = (value ?? shown) !== false;
        on.onchange = () => commit(on.checked ? {} : false);
        box.append(h('label', { class: 'comp-on', for: id }, on, t('On')));
      }
      // a part a look has only when it says so (glazing bars, a side light, a threshold): put in and taken out here (#883)
      const has = ctl.optional === undefined || isObj(value) || isObj(shown);
      if (ctl.optional !== undefined) {
        const on = h('input', { type: 'checkbox', id, 'aria-label': t('{key}: on', { key: label }), 'data-part': key }) as HTMLInputElement;
        on.checked = has;
        on.onchange = () => commit(on.checked ? { ...ctl.optional } : null);
        box.append(h('label', { class: 'comp-on', for: id }, on, t('On')));
      }
      if ((value ?? shown) !== false && has) for (const k of ctl.keys) {
        const sub = keyControl(k, obj?.[k], ctx ?? { lib: 'opening_style' });
        const els = keyEditor(ed, sub, k, obj?.[k], `${label} ${k}`, (v) => {
          const next: Obj = { ...(obj ?? {}) };
          if (v === null || v === undefined) delete next[k]; else next[k] = v;
          commit(Object.keys(next).length || (ctl.optional && isObj(value)) ? next : null);
        }, ctx, isObj(shown) ? shown[k] : undefined);
        const r = row(ctx?.lib === 'opening_style' ? keyWord(k, key) : k, ...els);
        r.dataset.sub = k;
        box.append(r);
      }
      return tag([box]);
    }
    case 'text': return tag([textInput(showValue(value), label, (text) => commit(text.trim() ? parseValue(text) : null), id)]);
    default: {
      const i = textInput(showValue(value), label, (text) => commit(parseValue(text)), id);
      i.classList.add('comp-json');
      i.title = t('Written as in the house file (JSON for lists and mappings)');
      return tag([i]);
    }
  }
}

// --- the inspector ----------------------------------------------------------------------------------------------

/** One holder's block: which component it follows (a railing's for a railing slot) and the keys it takes from it.
 *  `paths`: the holders the selection speaks for, the leading one first; its fields write to every one of them when
 *  they all follow the same component. */
function holderBlock(ed: Editor, paths: Path[], railing: boolean): HTMLElement {
  const raw = ed.raw, lead = paths[0]!, kind = holderOf(lead)!.kind, item = get(raw, lead);
  const refs = [...new Set(paths.map((p) => uidAt(raw, p)).filter((x): x is string => !!x))];
  const current = isObj(item) && typeof item.component === 'string' ? item.component : '';
  const choices = componentChoices(raw, isObj(item) ? item.type : undefined, kind);
  const block = h('div', { class: 'comp-block', 'data-holder': kind });
  const pick = h('select', { 'aria-label': railing ? t('Railing component') : t('Component'), [railing ? 'data-railing-pick' : 'data-component-pick']: '' }) as HTMLSelectElement;
  pick.append(new Option(t('None|component'), ''), ...choices.map((c) => new Option(c.id, c.id)));
  if (current && !choices.some((c) => c.id === current)) pick.append(new Option(current, current));
  pick.value = current;
  pick.onchange = () => {
    if (pick.value) run(ed, [{ op: 'component.use', id: pick.value, items: refs } as unknown as EditCommand]);
    else if (railing) run(ed, paths.flatMap((p) => detachRailingCommands(raw, p)));
    else run(ed, [{ op: 'component.use', id: null, items: refs.filter((_, i) => typeof get(raw, paths[i]!)?.component === 'string') } as unknown as EditCommand]);
  };
  block.append(row(railing ? t('Railing') : t('Follows'), pick));
  if (!choices.length && !current) {
    block.append(h('small', { class: 'sub' }, railing ? t('No railing component yet. Add one in House settings ▸ Components and styles, with type railing.')
      : t('No component fits the type {type} yet.', { type: kind === 'thing' ? itemWord(String(item?.type ?? 'box')) : kind === 'lamp' ? t('Lamp') : t('Stairs') })));
  }
  const same = !!current && paths.every((p) => get(raw, p)?.component === current);
  if (current && !same) block.append(h('small', { class: 'sub' }, t('They follow different components; select one to see its keys.')));
  if (same) {
    const fields = holderFields(raw, lead);
    const ctx = holderContext(raw, item, kind);
    const list = h('div', { class: 'comp-fields' });
    for (const f of fields) {
      const ctl = keyControl(f.key, f.value ?? undefined, ctx);
      const els = keyEditor(ed, ctl, f.key, f.value ?? undefined, f.key, (v) => run(ed, paths.flatMap((p) => setKeyCommands(raw, p, f.key, v))), ctx);
      const tag = h('small', { class: 'comp-tag' }, f.own ? t('over {component}', { component: current }) : t('from {component}', { component: current }));
      const r = row(f.key, ...els);
      r.dataset.componentKey = f.key;
      r.dataset.own = String(f.own);
      r.classList.add(f.own ? 'comp-own' : 'comp-inherited');
      r.querySelector('label, span')?.append(' ', tag);
      if (f.own) {
        const reset = h('button', { type: 'button', class: 'comp-reset', title: t("Back to component {component}'s value", { component: current }), 'aria-label': t('Reset {key}', { key: f.key }) }) as HTMLButtonElement;
        reset.append(icon('undo'));
        reset.onclick = () => run(ed, [{ op: 'component.use', id: current, items: refs, reset: [overrideKey(raw, lead, f.key)] } as unknown as EditCommand]);
        r.querySelector('.vals')!.append(reset);
      }
      list.append(r);
    }
    if (!fields.length) list.append(h('small', { class: 'sub' }, t('The component gives no keys yet.')));
    block.append(list);
  }
  return block;
}

/** The inspector's Component section: the component a thing (furniture, a device, a garden thing, a site feature), a
 *  lamp or a stair follows, and the railing component of a deck, terrace, balcony, stair or void; null for anything
 *  else. */
export function componentSection(ed: Editor, s: Selection): HTMLElement | null {
  if (!ed.doc) return null;
  const raw = ed.raw, sels = ed.selected.length ? ed.selected : [s];
  const kind = holderOf(s.path)?.kind;
  const blocks: HTMLElement[] = [];
  if (kind && kind !== 'railing' && isObj(get(raw, s.path))) {
    blocks.push(holderBlock(ed, sels.filter((x) => holderOf(x.path)?.kind === kind).map((x) => x.path), false));
  }
  if (railingSlotOf(raw, s.path)) blocks.push(holderBlock(ed, sels.map((x) => railingSlotOf(raw, x.path)).filter((p): p is Path => !!p), true));
  if (!blocks.length) return null;
  const sec = h('div', { class: 'sec comp-sec', 'data-components': '' }, h('h4', {}, t('Component')), ...blocks);
  if (makeableKind(sels.map((x) => x.path))) {
    const act = h('div', { class: 'actions' });
    act.append(button(t('Make a component from this…'), () => { void makeComponentFromSelection(ed); }, { 'data-act': 'make-component' }));
    sec.append(act);
  }
  return sec;
}

/** The Style row of a door or window: none, the house's own styles, the built-in ones. Null for others. */
export function openingStyleRow(ed: Editor, s: Selection, v: Obj): HTMLElement | null {
  const kind = v?.type ?? 'window';
  if (s.kind !== 'opening' || (kind !== 'door' && kind !== 'window') || (v.shape && v.shape !== 'rect')) return null;
  const choices = styleChoices(ed.raw, kind);
  const pick = h('select', { 'aria-label': t('Style'), 'data-style-pick': '' }) as HTMLSelectElement;
  pick.append(new Option(t('Plain|style'), ''));
  const mine = choices.filter((c) => c.house), built = choices.filter((c) => !c.house);
  for (const [label, list] of [[t('This house'), mine], [t('Built in|styles'), built]] as const) {
    if (!list.length) continue;
    const g = document.createElement('optgroup');
    g.label = label;
    g.append(...list.map((c) => new Option(c.house ? c.id : t(c.label), c.id)));
    pick.append(g);
  }
  const leaf = kind === 'door' && !resolveStyles(ed.raw?.opening_styles).styles.double ? doubleLeafOf(v.style) : null;
  const styles = resolveStyles(ed.raw?.opening_styles).styles;
  const now = typeof v.style === 'string' ? v.style : leaf ? 'double' : listedLook(v.style, styles);
  if (now && !choices.some((c) => c.id === now)) pick.append(new Option(now, now));
  // a look of the door's own ({like: ..., keys}) is not "Plain" (#778)
  const custom = !now && !!v.style;
  if (custom) pick.append(new Option(t('Own|style'), '*'));
  pick.value = custom ? '*' : now;
  // the opening stays selected, as the presets keep it (tool-opening-presets.ts)
  const set = (style: unknown) => {
    if (kind === 'door') return setDoorStyle(ed, s, style);   // a sliding leaf is turned the way it fits (#778)
    if (run(ed, [{ op: 'opening.set', opening: `${s.wall}.openings[${s.index}]`, style } as unknown as EditCommand]) && s.wall && s.index !== undefined) ed.select(ed.openingSel(s.wall, s.index));
  };
  pick.onchange = () => { if (pick.value !== '*') chooseLook(ed, s, kind, v.style, pick.value); };
  // the same choices as pictures (#357): one tap picks
  const local = styles, pressed = leaf ? pressedLooks(v.style, local).add('double') : pressedLooks(v.style, local);
  const pictures = h('div', { class: 'style-pictures', role: 'group', 'aria-label': t('Style pictures') });
  for (const c of [{ id: '', label: t('Plain|style'), house: false }, ...choices]) {
    const name = !c.id ? c.label : c.house ? c.id : t(c.label);
    const b = h('button', { type: 'button', title: name, 'aria-pressed': String(pressed.has(c.id)), 'data-style-picture': c.id }) as HTMLButtonElement;
    b.append(stylePicture(c.id ? lookupStyle(c.id, local) : undefined, kind), h('span', {}, name));
    b.onclick = () => chooseLook(ed, s, kind, v.style, c.id);
    pictures.append(b);
  }
  const out = h('div', { class: 'style-rows' }, row(t('Style'), pick), pictures);
  if (leaf) {
    const leaves = h('select', { 'aria-label': t('Leaves'), 'data-leaf-pick': '' }) as HTMLSelectElement;
    leaves.append(...DOUBLE_LEAVES.map((id) => new Option(t(OPENING_STYLES[id].label), id)));
    leaves.value = leaf;
    leaves.onchange = () => set(doubleStyle(leaves.value, v.style));
    out.append(row(t('Leaves'), leaves));
  }
  const ctx: KeyContext = { lib: 'opening_style', kind };
  out.append(...lookRows(ed, s, v, kind, (key, value, shown, label, commit) => keyEditor(ed, keyControl(key, value, ctx), key, value, label, commit, ctx, shown)));
  return out;
}

/** Definitions just made or renamed: they stand open when the page is drawn. */
const fresh = new Set<string>();

/** "Components and styles" in House settings (#868): every definition folded, its uses, its keys in typed controls, rename and delete. */
export function definitionsSection(ed: Editor): HTMLElement {
  const raw = ed.raw ?? {};
  const comps: Obj = isObj(raw.components) ? raw.components : {}, styles: Obj = isObj(raw.opening_styles) ? raw.opening_styles : {};
  const resolvedComps = resolveComponents(comps).defs, resolvedStyles = resolveStyles(styles).styles;
  const root = h('div', { class: 'comp-defs', 'data-house-more': 'components' });
  const block = (lib: 'component' | 'opening_style', id: string, entry: Obj, count: { uses: number; likes: number }) => {
    const el = h('details', { class: 'comp-def', [lib === 'component' ? 'data-component-def' : 'data-style-def']: id });
    (el as HTMLDetailsElement).open = fresh.delete(`${lib}:${id}`);
    const uses = lib === 'component' ? tn(count.uses, '{n} thing uses it', '{n} things use it') : tn(count.uses, '{n} opening uses it', '{n} openings use it');
    const sub = [entry.type && t('for {type}', { type: entry.type }), entry.kind && String(entry.kind), entry.like && t('like {id}', { id: entry.like }), uses, count.likes && tn(count.likes, '{n} like it', '{n} like it')].filter(Boolean).join(' · ');
    el.append(h('summary', { class: 'comp-head' }, h('strong', {}, id), h('small', { class: 'sub', 'data-uses': String(count.uses) }, sub)));
    const set = (key: string, value: unknown): EditCommand => (lib === 'component' && key !== 'type' && key !== 'like'
      ? { op: 'component.set', id, keys: { [key]: value } } : { op: `${lib}.set`, id, [key]: value }) as unknown as EditCommand;
    const ctx: KeyContext = lib === 'component' ? { lib, type: resolvedComps[id]?.type ?? entry.type } : { lib, kind: resolvedStyles[id]?.kind ?? entry.kind };
    const likes = lib === 'component' ? Object.keys(comps).filter((k) => k !== id) : styleChoices(raw, (ctx.kind as 'door' | 'window') ?? 'door').map((c) => c.id).filter((k) => k !== id);
    for (const [k, v] of Object.entries(entry)) {
      const els = k === 'like' ? keyEditor(ed, { kind: 'enum', options: likes }, k, v, `${id} ${k}`, (x) => run(ed, [set(k, x)]))
        : k === 'type' ? [textInput(showValue(v), `${id} ${k}`, (text) => run(ed, [set(k, text.trim() || null)]))]
        : keyEditor(ed, keyControl(k, v, ctx), k, v, `${id} ${k}`, (x) => run(ed, [set(k, x)]), ctx, lib === 'opening_style' ? shownKey(resolvedStyles[id], k) : undefined);
      const r = row(lib === 'opening_style' ? keyWord(k) : k, ...els);
      r.dataset.defKey = k;
      if (k !== 'type' && k !== 'like') {
        const del = h('button', { type: 'button', class: 'comp-reset', title: t('Remove {key}', { key: k }), 'aria-label': t('Remove {key}', { key: k }), 'data-act': 'remove-key' }) as HTMLButtonElement;
        del.append(icon('close'));
        del.onclick = () => run(ed, [set(k, null)]);
        r.querySelector('.vals')!.append(del);
      }
      el.append(r);
    }
    // the fields every style has, with what counts now where it says nothing of its own (#883): nobody has to write keys
    const style = lib === 'opening_style' ? resolvedStyles[id] : undefined;
    if (style) for (const k of FIELD_KEYS[style.kind]) {
      if (k in entry || (style.kind === 'door' && (style.overhead || style.slide) && (k === 'side_light' || k === 'fold'))) continue;
      const shown = shownKey(style, k);
      const put = (x: unknown) => run(ed, [set(k, x), ...((k === 'cols' || k === 'rows') && Number(x) > 1 && style.kind === 'window' && !style.mullion ? [set('mullion', 0.06)] : [])]);
      const r = row(keyWord(k), ...keyEditor(ed, keyControl(k, undefined, ctx), k, undefined, `${id} ${k}`, (x) => { if (x !== null) put(x); }, ctx, shown));
      // what the style it is like has cannot be taken out here
      if (shown !== undefined) for (const part of r.querySelectorAll<HTMLInputElement>('[data-part]')) part.disabled = true;
      r.dataset.styleField = k;
      el.append(r);
    }
    // a new key: typed by its name once it is known (a length, a material ...), raw text otherwise
    const key = h('input', { type: 'text', placeholder: t('key'), 'aria-label': t('New key for {id}', { id }), 'data-new-key': '' }) as HTMLInputElement;
    const value = h('input', { type: 'text', placeholder: t('value'), 'aria-label': t('Its value'), 'data-new-value': '' }) as HTMLInputElement;
    const add = () => { const k = key.value.trim(); if (k && value.value.trim()) run(ed, [set(k, parseValue(value.value))]); };
    value.onkeydown = (e) => { if (e.key === 'Enter') add(); };
    el.append(h('div', { class: 'f comp-add' }, h('span', {}, t('Add')), h('div', { class: 'vals' }, key, value, button(t('Add'), add))));
    const act = h('div', { class: 'actions' });
    act.append(button(t('Rename…'), () => {
      void askText(t('Rename {id}', { id }), t('New id for {id}', { id }), id, t('Rename')).then((to) => {
        if (to && to !== id) { fresh.add(`${lib}:${to}`); run(ed, [{ op: `${lib}.rename`, id, to } as unknown as EditCommand]); }
      });
    }, { 'data-act': 'rename-def' }), button(t('Delete'), () => {
      const n = count.uses + count.likes;
      void askConfirm(t('Delete {id}?', { id }), n ? t('{id} is used in {n} places. Delete it and detach them? They keep their look.', { id, n }) : t('Nothing uses it.'), t('Delete'), true).then((ok) => {
        if (ok) run(ed, [{ op: `${lib}.delete`, id, ...(n ? { detach: true } : {}) } as unknown as EditCommand]);
      });
    }, { 'data-act': 'delete-def', class: 'danger' }));
    el.append(act);
    return el;
  };
  const cc = componentUseCounts(raw), sc = styleUseCounts(raw);
  root.append(h('h4', {}, t('Components · {n}', { n: Object.keys(comps).length })));
  if (!Object.keys(comps).length) root.append(h('div', { class: 'sub' }, t('None yet. Select furniture, a lamp, a stair or a garden thing and use Make a component from this.')));
  for (const [id, e] of Object.entries(comps)) if (isObj(e)) root.append(block('component', id, e, cc.get(id)!));
  root.append(h('h4', {}, t('Door and window styles · {n}', { n: Object.keys(styles).length })));
  for (const [id, e] of Object.entries(styles)) if (isObj(e)) root.append(block('opening_style', id, e, sc.get(id)!));
  const act = h('div', { class: 'actions' });
  act.append(button(t('New component…'), () => {
    void askText(t('New component…'), t('Name of the new component'), '', t('Add')).then((name) => {
      if (!name) return;
      const id = componentId(name, Object.keys(comps));
      fresh.add(`component:${id}`);
      run(ed, [{ op: 'component.add', id, keys: {} } as unknown as EditCommand]);
    });
  }, { 'data-act': 'new-component' }), button(t('New door or window style…'), () => {
    const all = [...styleChoices(raw, 'door'), ...styleChoices(raw, 'window')].map((c) => c.id);
    void askText(t('New door or window style…'), t('Start from which style? (for example flush, casement)'), 'flush', t('Next'), all).then(async (like) => {
      if (!like) return;
      const name = await askText(t('New door or window style…'), t('Name of the new style'), `my-${like}`, t('Add'));
      if (!name) return;
      const id = componentId(name, Object.keys(styles)).replaceAll('_', '-');
      fresh.add(`opening_style:${id}`);
      run(ed, [{ op: 'opening_style.add', id, like } as unknown as EditCommand]);
    });
  }, { 'data-act': 'new-style' }));
  root.append(act);
  return root;
}
