// The Properties panel for electrical points and circuits (#435): a selected point's own fields, and the house's
// circuits with what each feeds and what the check says (core circuitReport) in plain words.
import { circuitReport, DEFAULT_HEIGHT, findLamp, lampAt, MAX_POINTS, POINT_TYPES, wallAxis, type ElectricalWarning } from '../core/electrical.ts';
import type { ElectricalPoint, House } from '../core/spec.ts';
import { fieldUnit } from '../core/display-units.ts';
import { numberField, textField, type Field } from './controls.ts';
import type { EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { documentHouse, pointOf, pointRef, runCommands, selectedPoints, typeName } from './electrical-view.ts';
import { hooks } from './find-select.ts';
import { t, tn } from './i18n.ts';
import { inGroup } from './panel-sections.ts';

type Kids = (Node | string | null | false | undefined)[];
function el(tag: string, attrs: Record<string, string> = {}, ...kids: Kids): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) if (k) e.append(k);
  return e;
}
function button(label: string, fn: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  const b = el('button', { type: 'button', ...attrs }, label) as HTMLButtonElement;
  b.onclick = fn;
  return b;
}
const row = (label: string, ...controls: Kids) => el('div', { class: 'f' }, el('span', {}, label), el('div', { class: 'vals' }, ...controls));
function select(label: string, id: string, choices: [string, string][], value: string, onChange: (v: string) => void): HTMLSelectElement {
  const s = el('select', { 'aria-label': label, id }) as HTMLSelectElement;
  s.replaceChildren(...choices.map(([v, text]) => new Option(text, v)));
  s.value = value;
  s.onchange = () => onChange(s.value);
  return s;
}
function check(label: string, id: string, on: boolean, onChange: (v: boolean) => void): HTMLElement {
  const box = el('input', { type: 'checkbox', id }) as HTMLInputElement;
  box.checked = on;
  box.onchange = () => onChange(box.checked);
  return el('label', { class: 'elec-check' }, box, ' ' + label);
}
function number(field: Field, unit: string): Kids {
  // a length is shown in the units chosen (controls.ts), so its unit word follows them: none beside feet and inches (#729)
  const box = el('span', { class: 'unit' }, field.input, el('i', {}, unit === 'm' ? fieldUnit() : unit));
  return [box, field.nodes[field.nodes.length - 1]!];
}

const pointText = (p: Pick<ElectricalPoint, 'id' | 'type' | 'name'>) => `${typeName(p.type)} · ${p.name || (p.id.includes('.') ? t('no name') : p.id)}`;

function lampChoices(house: House): { ref: string; name: string }[] {
  const all = house.floors.flatMap((f) => f.lamps.map((l) => ({ l, floor: f.name })));
  return all.filter(({ l }) => lampAt(l)).map(({ l, floor }) => {
    const e = typeof l.entity === 'string' ? l.entity : '';
    return { ref: e && all.filter((x) => x.l.entity === e).length === 1 ? e : l.uid, name: `${String(l.name || e || l.uid.split(':').pop())} · ${floor}` };
  });
}
/** Whether two references name the same lamp. */
function sameLamp(house: House, a: string, b: string): boolean {
  const found = findLamp(house, a)?.lamp.uid;
  return a === b || (!!found && found === findLamp(house, b)?.lamp.uid);
}

/** One selected point: its kind, place, what it has, its circuit and, for a switch, the lamps it works. */
export function pointSection(ed: Editor, s: Selection): HTMLElement {
  const sec = el('div', { class: 'electrical' });
  const house = documentHouse(ed), p = pointOf(house, s.src);
  if (!house || !p) return sec;
  const set = (fields: Record<string, unknown>, more: EditCommand[] = []) => {
    const changes = runCommands(ed, [...more, { op: 'electrical.set', ...pointRef(p), ...fields }]);
    return !!changes;
  };
  const wall = house.floors.flatMap((f) => f.walls).find((w) => w.src === p.wall)!;
  const floor = house.floors.find((f) => f.id === p.floor)!;
  const report = circuitReport(house), circuit = report.circuitOf[p.id];
  const links = (house.circuits ?? []).flatMap((c) => c.switches[p.id] ?? []);

  const kind = select(t('Kind'), 'point-type', POINT_TYPES.map((k) => [k, typeName(k)]), p.type, (type) => {
    // what only the old kind had goes with it
    const unlink: EditCommand[] = p.type === 'switch' && links.length ? [{ op: 'circuit.unlink', switch: p.id }] : [];
    const drop = { ...(p.dimmer && type !== 'switch' ? { dimmer: null } : {}), ...(p.usb && type !== 'outlet' ? { usb: null } : {}),
      ...(p.outdoor && type !== 'outlet' ? { outdoor: null } : {}), ...(p.gang === 2 && !['switch', 'outlet', 'data'].includes(type) ? { gang: null } : {}) };
    set({ type, ...drop }, unlink);
  });
  const height = numberField({
    id: 'point-height', label: t('Height'), unit: 'm', value: (ed.doc!.get([...s.path, 'height']) as number | undefined), placeholder: DEFAULT_HEIGHT[p.type].toFixed(2),
    min: 0, max: floor.height, commit: (v) => { set({ height: v }); },
  });
  const along = numberField({
    id: 'point-offset', label: t('Along the wall'), unit: 'm', value: p.offset, min: 0, max: Math.round(wallAxis(wall).length * 1000) / 1000, required: true,
    commit: (v) => { set({ offset: v }); },
  });
  const name = textField<string>({
    id: 'point-name', label: t('Name'), value: p.name, placeholder: typeName(p.type),
    parse: (typed) => ({ ok: true, value: typed.trim() }), commit: (v) => { set({ name: v || null }); },
  });
  sec.append(el('div', { class: 'sec' }, el('h4', {}, t('Point')),
    row(t('Kind'), kind),
    row(t('Name'), name.input, name.nodes[name.nodes.length - 1]!),
    row(t('Height'), ...number(height, 'm')),
    row(t('Along the wall'), ...number(along, 'm')),
    row(t('Wall face'), button(t('Move to the other side'), () => { set({ side: p.side === 'left' ? 'right' : 'left' }); }, { id: 'point-side' })),
    ['switch', 'outlet', 'data'].includes(p.type) && row(t('Gang'), select(t('Gang'), 'point-gang', [['1', t('Single')], ['2', t('Double')]], String(p.gang), (v) => { set({ gang: Number(v) }); })),
    p.type === 'switch' && check(t('Dimmer'), 'point-dimmer', !!p.dimmer, (v) => { set({ dimmer: v || null }); }),
    p.type === 'outlet' && check('USB', 'point-usb', !!p.usb, (v) => { set({ usb: v || null }); }),
    p.type === 'outlet' && check(t('Outdoor'), 'point-outdoor', !!p.outdoor, (v) => { set({ outdoor: v || null }); }),
    inGroup(row(t('Circuit'), select(t('Circuit'), 'point-circuit', [['', t('None')], ...report.circuits.map((c): [string, string] => [c.id, c.name])], circuit ?? '',
      (v) => {
        // a switch is on a circuit by its links too: they go when it leaves
        const unlink: EditCommand[] = p.type === 'switch' && links.length && v !== circuit ? [{ op: 'circuit.unlink', switch: p.id }] : [];
        const relink: EditCommand[] = unlink.length && v ? [{ op: 'circuit.link', switch: p.id, lamps: links, circuit: v }] : [];
        runCommands(ed, [...unlink, { op: 'electrical.set', ...pointRef(p), circuit: v || null }, ...relink]);
      })), 'relationships')));

  if (p.type === 'switch') {
    const lamps = lampChoices(house);
    const box = el('div', { class: 'sec elec-lamps' }, el('h4', {}, t('Works these lamps')));
    if (!circuit) box.append(el('div', { class: 'sub' }, t('Put the switch on a circuit first.')));
    else if (!lamps.length) box.append(el('div', { class: 'sub' }, t('There are no lamps in the house yet.')));
    else for (const [i, lamp] of lamps.entries()) {
      const linked = links.find((ref) => sameLamp(house, ref, lamp.ref));
      box.append(check(lamp.name, `point-lamp-${i}`, !!linked, (on) => {
        runCommands(ed, [on ? { op: 'circuit.link', switch: p.id, lamps: [lamp.ref] } : { op: 'circuit.unlink', switch: p.id, lamps: [linked!] }]);
      }));
    }
    sec.append(inGroup(box, 'relationships'));
  }
  return sec;
}

function warningText(w: ElectricalWarning): string {
  switch (w.code) {
    case 'too_many_points': return t('More than {max} points on one circuit is a lot.', { max: MAX_POINTS });
    case 'outdoor_no_rcd': return t('An outdoor socket here has no RCD.');
    case 'unknown_point': return t('It lists a point that is no longer in the house.');
    case 'unknown_lamp': return t('It lists a lamp that is no longer in the house.');
    case 'two_circuits': return t('A point here is on another circuit too.');
    case 'not_a_switch': return t('Lamps are linked to a point that is not a switch.');
    default: return '';
  }
}

/** The house's circuits, or null when there are neither points nor circuits. */
export function circuitsSection(ed: Editor): HTMLElement | null {
  const house = documentHouse(ed);
  if (!house) return null;
  const report = circuitReport(house);
  const points = new Map(house.floors.flatMap((f) => f.electrical ?? []).map((p) => [p.id, p]));
  if (!points.size && !report.circuits.length) return null;
  const pick = (ids: string[]) => {
    const sels = ids.flatMap((id) => { const p = points.get(id); const s = p && ed.selectionFrom({ src: p.src }); return s ? [s] : []; });
    const first = points.get(ids[0]!)?.floor;
    if (first && (ed.vp.site || ed.vp.roof)) hooks.goTo(first);        // from Contents, at any level (#868)
    ed.select(sels[0] ?? null, sels.slice(1));
    const away = house.floors.find((f) => f.id === points.get(ids[0]!)?.floor);
    if (away && away.id !== ed.floorId) ed.toast(t('That point is on {floor}.', { floor: away.name }));
  };
  const chosen = selectedPoints(ed).map((x) => x.p.id);
  const lampsChosen = ed.selected.filter((s) => s.path[2] === 'lamps' && s.uid).map((s) => s.uid!);
  const sec = el('div', { class: 'sec electrical circuits' }, el('h4', {}, t('Circuits')),
    el('div', { class: 'sub' }, t('Planning help, not an approval of the installation.')));

  for (const c of report.circuits) {
    const set = (fields: Record<string, unknown>) => { runCommands(ed, [{ op: 'circuit.set', id: c.id, ...fields }]); };
    const name = textField<string>({
      id: `circuit-name-${c.id}`, label: t('Circuit name'), value: c.name,
      parse: (typed) => typed.trim() ? { ok: true, value: typed.trim() } : { ok: false, message: t('A circuit needs a name') },
      commit: (v) => set({ name: v }),
    });
    const fuse = numberField({ id: `circuit-fuse-${c.id}`, label: t('Fuse'), unit: '', value: c.fuse, min: 1, required: true, commit: (v) => set({ fuse: v }) });
    // the circuit's own lamps and those its switches work
    const refs = [...c.lamps.map((l) => l.ref), ...Object.values(c.switches).flat()];
    const fed = [...new Map(refs.map((ref) => [findLamp(house, ref)?.lamp.uid ?? ref, ref])).values()];
    const card = el('div', { class: 'circuit', 'data-circuit': c.id },
      el('div', { class: 'vals' }, name.input, name.nodes[name.nodes.length - 1]!),
      el('div', { class: 'vals' }, el('span', {}, t('Fuse')), ...number(fuse, 'A'), check(t('RCD'), `circuit-rcd-${c.id}`, c.rcd, (v) => set({ rcd: v }))),
      el('div', { class: 'sub' }, [tn(c.points.length, '{n} point', '{n} points'), tn(fed.length, '{n} lamp', '{n} lamps')].join(' · ')));
    const list = el('div', { class: 'oplist' });
    for (const x of c.points) {
      const p = points.get(x.id)!;
      list.append(button(pointText(p), () => pick([x.id])));
    }
    const lamps = fed.map((ref) => lampChoices(house).find((o) => sameLamp(house, o.ref, ref))?.name ?? ref);
    if (lamps.length) list.append(el('div', { class: 'sub' }, t('Lamps: {names}', { names: lamps.join(', ') })));
    card.append(list);
    for (const text of new Set(c.warnings.map(warningText).filter(Boolean))) card.append(el('div', { class: 'elec-warn' }, text));
    const add = button(t('Add selected'), () => { runCommands(ed, [{ op: 'circuit.assign', circuit: c.id, points: chosen, lamps: lampsChosen }]); }, { class: 'elec-add' });
    add.disabled = !chosen.length && !lampsChosen.length;
    add.title = t('Put the selected points on this circuit (Shift-click selects several)');
    card.append(el('div', { class: 'actions' }, add, button(t('Delete circuit'), () => { runCommands(ed, [{ op: 'circuit.delete', id: c.id }]); }, { class: 'elec-delete danger' })));
    sec.append(card);
  }

  if (report.unassigned.length) sec.append(el('div', { class: 'elec-warn' },
    tn(report.unassigned.length, '{n} switch or socket is on no circuit.', '{n} switches and sockets are on no circuit.') + ' ',
    button(t('Select them'), () => pick(report.unassigned.map((u) => u.id)), { class: 'link' })));
  sec.append(el('div', { class: 'actions' }, button(t('Add a circuit'), () => {
    const used = new Set(report.circuits.map((c) => c.id));
    let n = 1;
    while (used.has(`W${n}`)) n++;
    runCommands(ed, [{ op: 'circuit.add', id: `W${n}`, fuse: 10 }]);
  }, { id: 'circuit-add' })));
  return sec;
}
