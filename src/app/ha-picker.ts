// The entity picker: turns a text input into a Home Assistant entity (or area) chooser with a dropdown and
// fuzzy search, filtered by what fits the field (a lamp: lights, then switches). It shows each entity's
// friendly name, id, area and state, boosts the thing's own room's area and marks entities the house already
// uses elsewhere. Without a connection the input stays a plain text field that checks the id's format.
// Picking sets input.value and fires 'input' and 'change', so the input's own handlers save it.
//
//   mountEntityPicker(input, { kind: 'light', area: 'living_room', house: () => doc.raw(), path })
//   or, for a house-file path:  mountHaField(input, raw, path)   (does nothing for a path that is no HA field)

import { entityIdProblem, haFieldFor, pathLabel, rankAreas, rankEntities, usedAreas, usedEntities, type HaKind, type HaSnapshot, type Path } from '../ha/match.ts';
import { haEntities, onHaEntities } from './ha-data.ts';
import { lang, t } from './i18n.ts';

/** entityIdProblem's words (ha/match.ts, shared with the command line) in the page's language. */
function shownProblem(problem: string, value: string, kind: HaKind): string {
  if (lang === 'en') return problem;
  const domain = value.slice(0, value.indexOf('.'));
  if (problem.startsWith('an area id')) return t('an area id is lower case letters, digits and _');
  if (problem.startsWith('an entity id')) return t('an entity id looks like light.kitchen: domain, a dot, then lower case letters, digits and _');
  if (problem.startsWith('unknown domain')) return t('unknown domain “{domain}”', { domain });
  return t('this field does not take {domain}.*', { domain });
}

export interface PickerOptions {
  kind: HaKind;
  /** the HA area of the thing's room, boosted in the list */
  area?: string | null;
  /** the raw house (or a getter), to mark entities already used */
  house?: unknown | (() => unknown);
  /** this field's own path in the house, so its current value is not marked as used elsewhere */
  path?: Path;
  /** called after a pick (the input's change event fires as well) */
  onPick?: (id: string) => void;
  /** most rows shown */
  limit?: number;
}

export interface Picker { refresh(): Promise<void>; close(): void; destroy(): void; readonly el: HTMLElement }

const CSS = `
.ha-pick{position:fixed;z-index:1000;max-height:280px;overflow:auto;min-width:300px;background:#fff;color:#222;border:1px solid #bbb;
  border-radius:6px;box-shadow:0 6px 20px rgba(0,0,0,.18);font:12px/1.3 system-ui,sans-serif;padding:3px 0}
.ha-pick.hidden{display:none}
.ha-pick .ha-row{display:grid;grid-template-columns:1fr auto;gap:0 8px;padding:4px 8px;cursor:pointer}
.ha-pick .ha-row.active{background:#e6f0ff}
.ha-pick .ha-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ha-pick .ha-state{color:#555;text-align:right;white-space:nowrap}
.ha-pick .ha-id{font-family:ui-monospace,monospace;color:#444;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ha-pick .ha-area{color:#777;text-align:right;white-space:nowrap}
.ha-pick .ha-area.same{color:#1a6b2f;font-weight:600}
.ha-pick .ha-used{grid-column:1/3;color:#a15c00;font-size:11px}
.ha-pick .ha-row.second .ha-name{font-weight:500;color:#555}
.ha-pick .ha-note{padding:4px 8px;color:#777}
input.ha-invalid{outline:2px solid #d33;outline-offset:-1px}
`;
let styled = false;
function style(): void {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.id = 'ha-picker-style';
  s.textContent = CSS;
  document.head.append(s);
}

const el = (tag: string, cls: string, text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };

export interface Row { id: string; name: string; area: string | null; sameArea: boolean; state: string; second: boolean; used: string[] }

/** The rows the dropdown shows for a query (pure, for tests and other front ends). */
export function pickerRows(snap: HaSnapshot, query: string, o: PickerOptions, raw?: unknown): Row[] {
  const limit = o.limit ?? 60;
  const self = o.path ? o.path.map(String).join('.') : null;
  const elsewhere = (m: Map<string, Path[]>, id: string) =>
    (m.get(id) ?? []).filter((p) => p.map(String).join('.') !== self).map((p) => pathLabel(raw, p));
  if (o.kind === 'area') {
    const used = raw ? usedAreas(raw) : new Map<string, Path[]>();
    return rankAreas(snap.areas, query).slice(0, limit).map((a) => ({
      id: a.area_id, name: a.name, area: null, sameArea: a.area_id === o.area, state: '', second: false, used: elsewhere(used, a.area_id),
    }));
  }
  const used = raw ? usedEntities(raw) : new Map<string, Path[]>();
  return rankEntities(snap.entities, query, { kind: o.kind, area: o.area, limit }).map((r) => ({
    id: r.entity.entity_id, name: r.entity.name, area: r.entity.area, sameArea: r.sameArea,
    state: r.entity.state + (r.entity.unit ? ` ${r.entity.unit}` : ''), second: r.tier === 1, used: elsewhere(used, r.entity.entity_id),
  }));
}

const mounted = new Set<{ input: HTMLInputElement; picker: Picker }>();

export function mountEntityPicker(input: HTMLInputElement, o: PickerOptions): Picker {
  style();
  // inspectors rebuild their inputs on every edit: drop the pickers of inputs no longer in the page
  for (const m of [...mounted]) if (!m.input.isConnected) m.picker.destroy();
  const box = el('div', 'ha-pick hidden');
  box.setAttribute('role', 'listbox');
  box.id = `ha-pick-${Math.random().toString(36).slice(2, 8)}`;
  document.body.append(box);
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-controls', box.id);
  input.setAttribute('aria-expanded', 'false');
  if (!input.placeholder) input.placeholder = o.kind === 'area' ? t('area id') : t('entity id');

  let snap: HaSnapshot | null = null, rows: Row[] = [], active = -1, typed = false;
  const raw = () => (typeof o.house === 'function' ? (o.house as () => unknown)() : o.house);

  function validate(): void {
    const problem = entityIdProblem(input.value, o.kind);
    input.classList.toggle('ha-invalid', !!problem);
    const said = problem ? shownProblem(problem, input.value.trim(), o.kind) : '';
    input.setCustomValidity(said);
    input.title = said;
  }

  function place(): void {
    const r = input.getBoundingClientRect();
    box.style.left = `${Math.max(4, Math.min(r.left, innerWidth - Math.max(300, r.width) - 4))}px`;
    box.style.width = `${Math.max(300, r.width)}px`;
    const below = innerHeight - r.bottom;
    if (below < 200 && r.top > below) { box.style.top = ''; box.style.bottom = `${innerHeight - r.top + 2}px`; }
    else { box.style.bottom = ''; box.style.top = `${r.bottom + 2}px`; }
  }

  function render(): void {
    box.replaceChildren();
    if (!rows.length) { box.append(el('div', 'ha-note', snap ? t('no matching entities') : '')); }
    rows.forEach((r, i) => {
      const row = el('div', `ha-row${i === active ? ' active' : ''}${r.second ? ' second' : ''}`);
      row.setAttribute('role', 'option');
      row.dataset.id = r.id;
      row.append(el('span', 'ha-name', r.name), el('span', 'ha-state', r.state), el('span', 'ha-id', r.id),
        el('span', `ha-area${r.sameArea ? ' same' : ''}`, r.area ?? ''));
      if (r.used.length) row.append(el('span', 'ha-used', `used: ${r.used.join(', ')}`));
      row.onmousedown = (e) => { e.preventDefault(); pick(i); };
      row.onmousemove = () => { if (active !== i) { active = i; mark(); } };
      box.append(row);
    });
  }
  function mark(): void {
    [...box.querySelectorAll('.ha-row')].forEach((r, i) => r.classList.toggle('active', i === active));
    box.querySelectorAll('.ha-row')[active]?.scrollIntoView({ block: 'nearest' });
  }

  function update(): void {
    if (!snap) { close(); return; }
    const top = input.closest('dialog') ?? document.body;      // a modal window is above the page
    if (box.parentElement !== top) top.append(box);
    rows = pickerRows(snap, typed ? input.value : '', o, raw());
    active = rows.length ? 0 : -1;
    if (!typed) { const cur = rows.findIndex((r) => r.id === input.value.trim()); if (cur >= 0) active = cur; }
    render();
    place();
    box.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
    mark();
  }

  function close(): void {
    box.classList.add('hidden');
    input.setAttribute('aria-expanded', 'false');
    typed = false;
  }

  function pick(i: number): void {
    const r = rows[i];
    if (!r) return;
    input.value = before = r.id;
    close();
    validate();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    o.onPick?.(r.id);
  }

  const open = () => box.classList.contains('hidden') === false;
  // the whole id is selected, so typing searches afresh; the list opens on the current value
  let before = input.value;
  const onFocus = () => { before = input.value; if (snap) { input.select(); update(); } };
  // with a connection the text is a search: it is only checked once it is left
  const onInput = (e: Event) => {
    if (!(e as any).isTrusted) return;
    typed = true;
    if (snap) { input.classList.remove('ha-invalid'); update(); } else validate();
  };
  // a search left behind (not an id) is not saved: the field goes back to its value. Runs before the
  // input's own change handler (a capture listener at the target fires first).
  const onChange = (e: Event) => {
    if (!e.isTrusted || !snap || !entityIdProblem(input.value, o.kind)) return;
    e.stopImmediatePropagation();
    input.value = before;
    validate();
  };
  const onKey = (e: KeyboardEvent) => {
    if (!snap) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open()) { update(); return; }
      if (!rows.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      mark();
    } else if (e.key === 'Enter' && open() && active >= 0) {
      e.preventDefault();
      e.stopPropagation();
      pick(active);
    } else if (e.key === 'Escape' && open()) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  const onBlur = () => { close(); validate(); };
  const onScroll = () => { if (open()) place(); };
  input.addEventListener('focus', onFocus);
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKey);
  input.addEventListener('blur', onBlur);
  input.addEventListener('change', onChange, true);
  addEventListener('scroll', onScroll, true);
  addEventListener('resize', onScroll);
  const off = onHaEntities((s) => { snap = s; input.dataset.ha = s ? 'connected' : 'offline'; });

  async function refresh(): Promise<void> {
    snap = await haEntities();
    input.dataset.ha = snap ? 'connected' : 'offline';
    if (open() || (snap && document.activeElement === input)) update();
  }
  validate();
  void refresh();

  const picker: Picker = {
    el: box,
    refresh,
    close,
    destroy() {
      for (const m of mounted) if (m.picker === picker) mounted.delete(m);
      off();
      input.removeEventListener('focus', onFocus);
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('blur', onBlur);
      input.removeEventListener('change', onChange, true);
      removeEventListener('scroll', onScroll, true);
      removeEventListener('resize', onScroll);
      box.remove();
    },
  };
  mounted.add({ input, picker });
  return picker;
}

/** Mounts a picker on an input for a house-file path when the path is a Home Assistant field
 *  (lamps[i].entity, a door's entity, rooms[i].area, temperature, a device's entity ...); null otherwise. */
export function mountHaField(input: HTMLInputElement, house: unknown | (() => unknown), path: Path, onPick?: (id: string) => void): Picker | null {
  const raw = typeof house === 'function' ? (house as () => unknown)() : house;
  const f = haFieldFor(raw, path);
  return f ? mountEntityPicker(input, { kind: f.kind, area: f.area, house, path, onPick }) : null;
}
