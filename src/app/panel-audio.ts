// The Properties panel's sound section for a speaker or a listening position (#325): direction, height, stereo pair
// and side, written through device.set, and what the plan says about them (core/audio.ts, ESTIMATES only; what
// Home Assistant reports about the players is not shown).
import { DEFAULT_LISTENING_HEIGHT, DEFAULT_SPEAKER_HEIGHT, IDEAL_INCLUDED_ANGLE, pairBalance, ROLES,
  type Blocker, type FloorAudio, type ListeningEstimate, type PairEstimate, type SpeakerEstimate } from '../core/audio.ts';
import { showLength } from '../core/display-units.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { numberField, type Field } from './controls.ts';
import { audioOf, audioSelection, seatsFor } from './audio-overlay.ts';
import type { Floor } from '../core/spec.ts';
import type { Editor, Selection } from './editor.ts';
import { msg, t } from './i18n.ts';

const ROLE_NAMES: Record<string, string> = { left: msg('Left|side'), right: msg('Right|side'), center: msg('Centre'), sub: msg('Subwoofer'), surround: msg('Surround') };

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const metres = (m: number) => showLength(m);
const degrees = (a: number) => `${Math.round(Math.abs(a))}°`;
const side = (a: number) => Math.round(Math.abs(a)) === 0 ? t('straight ahead')
  : a > 0 ? t('{angle} to the left', { angle: degrees(a) }) : t('{angle} to the right', { angle: degrees(a) });

/** The words the plan's audio layer uses, the same as this panel's. */
export const planWords = (floor: Floor) => ({ name: names(audioOf(floor)), role: (r: string) => (ROLE_NAMES[r] ? t(ROLE_NAMES[r]) : r) });

/** A speaker's or seat's name as the person knows it: its own, else numbered among its kind. */
function names(audio: FloorAudio): (id: string) => string {
  const out = new Map<string, string>();
  audio.speakers.forEach((s, i) => out.set(s.id, s.name ?? (audio.speakers.length > 1 ? t('Speaker {n}', { n: i + 1 }) : t('Speaker'))));
  audio.listening.forEach((l, i) => out.set(l.id, l.name ?? (audio.listening.length > 1 ? t('Listening place {n}', { n: i + 1 }) : t('Listening place'))));
  return id => out.get(id) ?? id;
}

/** "Clear path", or a button naming what is in the way, which selects it. */
function pathLine(ed: Editor, floor: number, e: SpeakerEstimate): HTMLElement {
  if (!e.blockedBy) return el('div', t('Clear path'), 'audio-clear');
  const line = el('div', `${t('Blocked by')} `, 'audio-blocked');
  const b: Blocker = e.blockedBy;
  const items = ed.house?.floors[floor];
  const item = b.kind === 'item' ? [...(items?.furniture ?? []), ...(items?.devices ?? [])].find(i => i.uid === b.id) : null;
  const label = b.kind === 'wall' ? t('a wall') : String(b.name ?? t(String(item?.type ?? 'box')));
  const button = el('button', label);
  button.type = 'button';
  button.onclick = () => {
    const wall = b.kind === 'wall' ? items?.walls.find(w => String((w as { id?: string }).id ?? w.src) === b.id) : null;
    ed.select(ed.selectionFrom(b.kind === 'wall' ? { src: wall?.src ?? b.id } : { uid: b.id }));
  };
  line.append(button);
  return line;
}

function pairLines(seat: ListeningEstimate, p: PairEstimate, name: (id: string) => string): HTMLElement {
  const box = el('div', '', 'audio-pair'), balance = pairBalance(seat, p);
  box.dataset.pair = p.pair;
  box.dataset.even = String(balance.even);
  box.append(el('strong', t('Pair: {a} and {b}', { a: name(p.left), b: name(p.right) })));
  box.append(el('div', balance.even ? t('Even from this seat') : t('Uneven from this seat'), 'audio-verdict'));
  box.append(el('div', t('{angle} between them (about {ideal}° is usual)', { angle: degrees(p.includedAngle), ideal: IDEAL_INCLUDED_ANGLE })));
  box.append(el('div', t('Angles off straight ahead differ by {angle}', { angle: degrees(balance.angleDiff) })));
  box.append(el('div', t('Distances differ by {length}: {ms} ms, {db} dB', { length: metres(p.distanceDiff), ms: p.timeOffsetMs.toFixed(1), db: p.levelDiffDb.toFixed(1) })));
  if (p.blocked) box.append(el('div', t('At least one of the two is blocked.'), 'audio-blocked'));
  if (p.swapped) box.append(el('div', t('Left and right are swapped from this seat.'), 'audio-blocked'));
  return box;
}

function estimates(ed: Editor, floorIndex: number, audio: FloorAudio, id: string, kind: 'speaker' | 'listening'): HTMLElement {
  const box = el('div', '', 'audio-estimates'), name = names(audio);
  box.append(el('p', t('Estimates from the plan, not measurements: straight lines, no echoes or room acoustics. What Home Assistant says the players are doing is not shown here.'), 'sub'));
  const seats = seatsFor(audio, id);
  if (!seats.length) box.append(el('p', kind === 'speaker' ? t('No listening place in this room. Place one with the Devices tool to see estimates.') : t('No speakers in this room.'), 'audio-none'));
  if (kind === 'listening' && seats.length && !seats[0]!.speakers.length) box.append(el('p', t('No speakers in this room.'), 'audio-none'));
  for (const seat of seats) {
    const mine = kind === 'speaker' ? seat.speakers.filter(e => e.speaker === id) : seat.speakers;
    for (const e of mine) {
      const row = el('div', '', 'audio-row');
      row.dataset.speaker = e.speaker;
      row.dataset.seat = seat.id;
      row.append(el('strong', name(kind === 'speaker' ? seat.id : e.speaker)));
      row.append(el('div', t('{length} away, {where}', { length: metres(e.distance), where: side(e.angle) })));
      if (e.offAxis !== null && Math.round(e.offAxis) > 0) row.append(el('div', t('The speaker points {angle} away from the seat', { angle: degrees(e.offAxis) })));
      row.append(pathLine(ed, floorIndex, e));
      box.append(row);
    }
    for (const p of seat.pairs) if (kind === 'listening' || p.left === id || p.right === id) box.append(pairLines(seat, p, name));
  }
  return box;
}

export function audioSection(ed: Editor, s: Selection, v: any, update: (fields: Record<string, unknown>) => void, rerender: () => void): HTMLElement | null {
  const at = audioSelection(ed, s);
  if (!at) return null;
  const audio = audioOf(at.floor), speaker = at.kind === 'speaker';
  const sec = el('div', '', 'sec audio-fields');
  sec.append(el('h4', t('Sound')));
  const row = (label: string, id: string, nodes: HTMLElement[]) => {
    const line = el('div', '', 'f'), name = el('label', label), vals = el('div', '', 'vals');
    name.htmlFor = id;
    vals.append(...nodes);
    line.append(name, vals);
    sec.append(line);
  };
  if (s.path[2] === 'devices') {
    const me = speaker ? audio.speakers.find(x => x.id === at.id)! : audio.listening.find(x => x.id === at.id)!;
    const number = (key: 'facing' | 'height', label: string, unit: string, placeholder: string, limits: { min?: number; max?: number }) => {
      const id = `audio-${key}`;
      const field: Field = numberField({ id, label, unit, placeholder, value: typeof v[key] === 'number' ? v[key] : undefined, ...limits,
        commit: (value) => update({ [key]: value }) });
      const box = el('span', '', 'unit');
      box.append(field.input, el('i', field.nodes[1]!.textContent ?? ''));
      row(label, id, [box, ...field.nodes.slice(2)]);
    };
    number('facing', t('Direction'), '°', me.facing === null ? '' : String(Math.round(((me.facing % 360) + 360) % 360)), {});
    number('height', t('Sound height'), 'm', String(speaker ? DEFAULT_SPEAKER_HEIGHT : DEFAULT_LISTENING_HEIGHT), { min: 0, max: 10 });
    sec.append(el('small', t('Direction: 0° is east, 90° north. Empty fields use the usual values shown.')));
    if (speaker) pairFields(ed, s, v, audio, at.id, row, update, rerender);
  }
  sec.append(estimates(ed, Number(s.path[1]), audio, at.id, at.kind));
  return sec;
}

function pairFields(ed: Editor, s: Selection, v: any, audio: FloorAudio, id: string, row: (l: string, id: string, n: HTMLElement[]) => void,
  update: (fields: Record<string, unknown>) => void, rerender: () => void): void {
  const me = audio.speakers.find(x => x.id === id)!, name = names(audio);
  const others = audio.speakers.filter(x => x.id !== id && x.room === me.room);
  const partner = me.pair ? audio.speakers.find(x => x.id !== id && x.pair === me.pair) : undefined;
  const pair = el('select');
  pair.id = 'audio-pair';
  pair.append(new Option(t('No pair'), ''), ...[...new Set([...others, ...(partner ? [partner] : [])])].map(x => new Option(name(x.id), x.id)));
  pair.value = partner?.id ?? '';
  pair.disabled = pair.options.length < 2;
  // one undo step: this speaker, the one it now goes with, and those either of them leaves
  pair.onchange = () => {
    const other = audio.speakers.find(x => x.id === pair.value);
    const freed = audio.speakers.filter(x => x.pair && (x.pair === me.pair || x.pair === other?.pair) && x.id !== id && x.id !== other?.id);
    const shared = other ? `pair-${id}`.replace(/[^\w-]+/g, '-') : null;
    const devices = new Set((ed.house?.floors[Number(s.path[1])]?.devices ?? []).map(d => d.uid));
    const commands = [{ id, pair: shared }, ...(other ? [{ id: other.id, pair: shared }] : []), ...freed.map(x => ({ id: x.id, pair: null }))]
      .filter(c => devices.has(c.id)).map(c => ({ op: 'device.set', ...c }) as EditCommand);
    ed.edit(d => { applyCommands(d, commands); });
    rerender();
  };
  row(t('Stereo pair with'), pair.id, [pair]);
  const role = el('select');
  role.id = 'audio-role';
  role.append(new Option(t('Automatic|side'), ''), ...ROLES.map(r => new Option(t(ROLE_NAMES[r]!), r)));
  role.value = typeof v.role === 'string' ? v.role : '';
  role.onchange = () => update({ role: role.value || null });
  row(t('Side'), role.id, [role]);
}
