// The measuring session (#262) in the editor, made for a laser meter (#588): the next thing to measure, a field that
// takes a typed or sent value on Enter, several pasted values put into the next targets and shown before they are kept,
// and Apply. The session, its ranking, verdicts and apply step are the CLI's (core/measure-session.ts).
import { displayUnits, imperial, showLength } from '../core/display-units.ts';
import { fillEntries, fillRows, type FillRow } from '../core/measure-fill.ts';
import {
  appendedLog, appliedEntries, applyOps, buildTargets, checks, dropEntries, dropReadings, followTarget, olderReadings, parseLog, plan, rankTargets,
  strayReadings, targetKey, unsureReadings, withSpan,
  type Check, type Entry, type Ranked, type Session, type Skip, type Source, type Stray, type Verdict,
} from '../core/measure-session.ts';
import { bareUnit, parseReading, parseReadings, type Reading, type Readings } from '../core/readings.ts';
import type { Editor } from './editor.ts';
import { hooks } from './find-select.ts';
import { t, tn } from './i18n.ts';
import { measureStoreFor, type MeasureStore } from './measure-store.ts';
import { spanChoice, spanText, wallName } from './measure-words.ts';
import { h } from './panel.ts';

interface Preview { got: Readings; from: string | undefined; skip: Set<string> }
let root: HTMLElement | null = null;

const button = (text: string, act: string, fn: () => void, attrs: Record<string, string> = {}) => {
  const b = h('button', { type: 'button', 'data-act': act, ...attrs }, text) as HTMLButtonElement;
  b.onclick = fn;
  return b;
};
const len = (m: number | null) => (m === null ? '-' : showLength(m));
const signed = (m: number) => `${m > 0 ? '+' : '−'}${showLength(Math.abs(m), (v) => `${Math.round(v * 1000) / 10} cm`)}`;

const WHAT: Record<Ranked['what'], () => string> = {
  'wall.length': () => t('Wall length'), 'opening.width': () => t('Opening width'), 'opening.sill': () => t('Sill height'),
  'opening.height': () => t('Opening height'), 'room.width': () => t('Room width (shortest side)'), 'floor.ceiling': () => t('Ceiling height'),
};
const PROBLEM: Record<NonNullable<FillRow['blocked']>, () => string> = {
  unreadable: () => t('cannot be read'), ambiguous: () => t('can be read in more than one way'), range: () => t('not between 1 mm and 100 m'),
  negative: () => t('is negative'), 'not-length': () => t('is not a length'), 'error-code': () => t('the meter’s error, not a reading'),
  confirmed: () => t('that measurement is confirmed'), 'several-quantities': () => t('the name fits several measurements'),
  taken: () => t('that one already has a value'), 'no-target': () => t('nothing left to measure'),
};
const verdictText = (v: Verdict, delta: number | null) => v === 'confirms' ? t('agrees with the model')
  : v === 'conflict' ? t('far from the model ({delta}): check the target', { delta: delta === null ? '?' : signed(delta) })
  : delta === null ? t('new value') : t('differs by {delta}', { delta: signed(delta) });

const checkText = (c: Check) => (c.lost ? t('the walls have changed: measure again') : verdictText(c.verdict, c.delta));
/** Why a reading is not applied. */
function heldText(x: Skip): string {
  const names = (x.with ?? []).map(wallName).join(', ');
  switch (x.code) {
    case 'far': return t('held back, far from the model');
    case 'lost': return t('the walls have changed: measure again');
    case 'disagrees': return t('held back, cannot be true together with {walls}: measure them again or take one back', { walls: names });
    case 'confirmed': return t('held back, {walls} is confirmed and says otherwise', { walls: names });
    case 'both-confirmed': return t('held back, the walls on both sides are confirmed: {walls}', { walls: names });
    case 'tied': return t('held back, its two ends cannot move apart');
    case 'shape': return t('held back, the room is not one rectangle');
    case 'no-walls': return t('held back, one of its sides has no wall');
    default: return x.why;
  }
}

const strayText = (x: Stray) => x.why === 'alike' ? t('fits more than one place in the house: measure it again')
  : x.why === 'gone' ? t('no longer in the house') : t('what it was measured on has been moved, changed or removed: measure it again');
/** What a reading that cannot be placed was called when it was taken. */
function strayName({ measurement: m }: Stray): string {
  const n = /\.walls\[(\d+)\]/.exec(m.target);
  return `${WHAT[m.what]()} · ${t('{thing} when measured', { thing: n ? t('wall {n}', { n: +n[1]! + 1 }) : m.target })}`;
}

/** What a target is called: the thing and where it is. */
function targetName(raw: any, x: Ranked): { what: string; where: string } {
  const { fi, wi, j, ri } = x.at, f = raw.floors[fi];
  let thing = '';
  if (j !== undefined) {
    const ob = f.walls[wi!].openings[j];
    const kind = ob.type === 'door' ? t('door') : ob.type === 'open' ? t('opening') : t('window|opening');
    thing = String(ob.name ?? ob.door?.name ?? (ob.id ? `${kind} ${ob.id}` : `${kind} ${j + 1}, ${t('wall {n}', { n: wi! + 1 })}`));
  } else if (wi !== undefined) thing = x.id.includes('.walls[') ? t('wall {n}', { n: wi + 1 }) : x.id;
  else if (ri !== undefined) thing = String(f.rooms[ri].name ?? x.id);
  return { what: WHAT[x.what](), where: [thing, String(f.name ?? x.floor)].filter(Boolean).join(' · ') };
}

/** Shows the target on the plan: its floor, with the wall, opening or room selected. */
function show(ed: Editor, x: Ranked): void {
  if (!ed.doc) return;
  if (hooks.shownFloor() !== x.floor) hooks.goTo(x.floor);
  hooks.setTool('select');
  try {
    const { wi, j, ri } = x.at;
    if (j !== undefined) ed.select(ed.openingSel(`${x.floor}.walls[${wi}]`, j));
    else if (wi !== undefined) ed.select(ed.selectionFrom({ src: `${x.floor}.walls[${wi}]` }));
    else if (ri !== undefined) ed.select(ed.selectionFrom({ src: `${x.floor}.rooms[${ri}]` }));
    else ed.select(null);
  } catch { ed.select(null); }
}

export function openMeasurePanel(ed: Editor, commit: () => boolean): void {
  if (root) { root.querySelector<HTMLInputElement>('[data-measure-value]')?.focus(); return; }
  if (!ed.doc) return;
  const source = ed.source;
  let store: MeasureStore | null = null;
  let session: Session = parseLog(''), log = '';
  let current: string | undefined, preview: Preview | null = null, shown: string | undefined;
  let pasting = false, force = false, anyway = false, by: Source = 'laser', listOpen = false, applyOpen = false;
  let problem = '', said = '', failed = '';
  /** another distance of a target than its first, by targetKey */
  const chosen = new Map<string, string>();
  let writes: Promise<unknown> = Promise.resolve();

  const opener = document.activeElement as HTMLElement | null;
  const body = h('div', { class: 'measure-body' });
  const close = () => { root?.remove(); root = null; ed.off(onEdit); (opener?.getClientRects().length ? opener : document.querySelector<HTMLElement>('#panel-tabs [data-tab=house]'))?.focus(); };      // the thing measured may have taken the panel
  root = h('section', { id: 'measure-panel', 'aria-label': t('Measuring session') },
    h('header', {}, h('h2', {}, t('Measuring session')), button('×', 'close', close, { 'aria-label': t('Close'), class: 'measure-close' })), body);
  // the editor's one-key shortcuts and its own copy and paste stay out
  for (const type of ['keydown', 'keyup', 'paste', 'copy', 'cut']) root.addEventListener(type, (e) => {
    e.stopPropagation();
    if (type === 'keydown' && (e as KeyboardEvent).key === 'Escape') { if (preview || pasting) { preview = null; pasting = false; render(); focusValue(); } else close(); }
  });
  // undo, redo or an edit elsewhere changes what the model says
  let seen = ed.doc.toString();
  const onEdit = () => {
    if (ed.source !== source || !ed.doc) return close();
    if (ed.doc.toString() !== seen) { seen = ed.doc.toString(); follow(); render(); }
  };
  /** A wall added or removed changes the names of the others: what is shown stays on the same thing (#616). */
  const lists = () => JSON.stringify((ed.raw.floors ?? []).map((f: any) => [f.id, (f.walls ?? []).map((w: any) => w.openings?.length ?? 0), f.rooms?.length ?? 0]));
  let was = { targets: buildTargets(ed.raw), lists: lists() };
  const follow = () => {
    const old = was, now = lists();
    was = { targets: buildTargets(ed.raw), lists: now };
    const to = (key: string): string | undefined => { const x = old.targets.find((y) => targetKey(y) === key), n = x && followTarget(ed.raw, x, old.lists === now); return n && targetKey(n); };
    if (current) { const next = to(current); if (shown === current) shown = next; current = next; }
    const picked = [...chosen].flatMap(([k, v]) => { const n = to(k); return n ? [[n, v] as const] : []; });
    chosen.clear();
    for (const [k, v] of picked) chosen.set(k, v);
    if (preview) { preview.from = preview.from && to(preview.from); preview.skip = new Set([...preview.skip].flatMap((k) => to(k) ?? [])); }
  };
  ed.on(onEdit);
  document.body.append(root);

  const focusValue = () => root?.querySelector<HTMLInputElement>('[data-measure-value]')?.focus();
  const ranked = () => rankTargets(ed.raw, session).map((x) => withSpan(x, chosen.get(targetKey(x))));
  const openOnes = () => ranked().filter((x) => x.status === 'open');

  /** Adds to the session at once, and writes it after what is still being written, so fast Enters lose nothing. */
  const keep = (add: Entry[]) => {
    session = parseLog(log = appendedLog(log, add));
    const to = store!;
    writes = writes.then(() => to.append(add)).then(() => { failed = ''; }, async (e) => {
      failed = t('Not saved: {why}', { why: (e as Error).message });
      try { session = parseLog(log = await to.load()); } catch { /* what is shown stays */ }
      render();
    });
  };
  const at = () => new Date().toISOString();
  /** The open target after `key`, in the session's order. */
  const after = (key: string | undefined, step = 1): string | undefined => {
    const all = ranked(), i = all.findIndex((x) => targetKey(x) === key);
    for (let n = 1; n <= all.length; n++) {
      const x = all[(((i + n * step) % all.length) + all.length) % all.length]!;
      if (x.status === 'open') return targetKey(x);
    }
    return undefined;
  };

  function store1(x: Ranked, text: string): void {
    if (!text.trim()) return;
    const r = parseReading(text);
    if ('problem' in r) {
      if (r.problem === 'several') { preview = { got: parseReadings(text), from: targetKey(x), skip: new Set() }; problem = ''; render(); return; }
      problem = t('“{text}” {why}. Nothing was stored.', { text: text.trim(), why: r.problem === 'empty' ? t('cannot be read') : PROBLEM[r.problem]() });
      render(); focusValue(); return;
    }
    // a name that says another target is not dropped: shown, placed there
    if (r.reading.name && fillRows(ed.raw, [r.reading], openOnes())[0]!.named) { preview = { got: parseReadings(text), from: targetKey(x), skip: new Set() }; problem = ''; render(); return; }
    const rows = fillRows(ed.raw, [{ ...r.reading, name: undefined }], [x]);
    keep(fillEntries(session, rows, { source: by }));
    const row = rows[0]!;
    problem = '';
    said = t('Stored {value} for {target}: {verdict}.', { value: len(r.reading.value!), target: targetName(ed.raw, x).where, verdict: verdictText(row.verdict!, row.delta) })
      + (r.reading.assumed ? ' ' + t('No unit given: read as {unit}.', { unit: bareUnit(displayUnits()) }) : '');
    current = after(targetKey(x));
    render(); focusValue();
  }

  function card(): HTMLElement {
    const all = ranked();
    const x = all.find((y) => targetKey(y) === current) ?? all.find((y) => y.status === 'open');
    current = x && targetKey(x);
    const box = h('div', { class: 'measure-card' });
    if (!x) { box.append(h('p', {}, t('Nothing left to measure. Apply the values below, or measure one again from the list.'))); return box; }
    if (shown !== current) { shown = current; show(ed, x); }
    const name = targetName(ed.raw, x);
    const value = h('input', { type: 'text', 'data-measure-value': '', enterkeyhint: 'next', autocomplete: 'off', spellcheck: 'false',
      inputmode: imperial() ? 'text' : 'decimal', 'aria-label': t('Measured value'), placeholder: t('Value, then Enter') }) as HTMLInputElement;
    value.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); store1(x, value.value); } };
    value.onpaste = (e) => {
      const text = e.clipboardData?.getData('text') ?? '';
      const got = parseReadings(text);
      if (!text.trim().includes('\n') && got.readings.length < 2) return;   // one value: an ordinary paste
      e.preventDefault();
      preview = { got, from: current, skip: new Set() };
      render();
    };
    const source1 = h('select', { 'data-measure-source': '', 'aria-label': t('Measured with') }, h('option', { value: 'laser' }, t('Laser meter')), h('option', { value: 'manual' }, t('Tape, by hand'))) as HTMLSelectElement;
    source1.value = by;
    source1.onchange = () => { by = source1.value as Source; };
    const spans = h('select', { 'data-measure-choice': '', 'aria-label': t('What is measured') }, ...(x.spans.length > 1 ? x.spans : []).map((s) => h('option', { value: s.key }, `${spanChoice(s)} · ${len(s.value)}`))) as HTMLSelectElement;
    spans.value = x.span.key;
    spans.onchange = () => { chosen.set(targetKey(x), spans.value); render(); focusValue(); };
    box.append(
      h('p', { class: 'measure-target', 'data-measure-target': current!, 'aria-live': 'polite' }, h('strong', {}, name.what), h('span', {}, name.where),
        h('span', { class: 'measure-how', 'data-measure-span': x.span.key }, spanText(x.span, x.what)),
        h('small', {}, t('The model says {value}', { value: len(x.model) }) + (x.mark === 'guessed' ? ` · ${t('guessed')}` : '') + (x.status === 'measured' ? ` · ${t('measured before')}` : ''))),
      h('div', { class: 'measure-entry' }, value, button(t('Store'), 'store', () => store1(x, value.value), { class: 'primary' })),
      h('div', { class: 'measure-row' },
        button(t('Previous'), 'previous', () => { current = after(current, -1); problem = ''; render(); focusValue(); }),
        button(t('Skip'), 'skip', () => { keep([{ k: 'skip', target: x.id, what: x.what, at: at(), ...(x.place ? { place: x.place } : {}) }]); current = after(current); said = ''; render(); focusValue(); }),
        button(t('Next'), 'next', () => { current = after(current); problem = ''; render(); focusValue(); }),
        source1, ...(x.spans.length > 1 ? [spans] : [])),
      button(t('Paste several values…'), 'paste-many', () => { pasting = true; render(); root?.querySelector('textarea')?.focus(); }),
    );
    return box;
  }

  function pasteBox(): HTMLElement {
    const area = h('textarea', { rows: '6', 'data-measure-paste': '', 'aria-label': t('Readings, one per line'), placeholder: '3.42 m\n2.10 m\n…', spellcheck: 'false' }) as HTMLTextAreaElement;
    const go = () => {
      if (!area.value.trim()) return area.focus();
      preview = { got: parseReadings(area.value), from: current, skip: new Set() };
      pasting = false;
      render();
    };
    area.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); } };
    area.onpaste = () => setTimeout(go);
    return h('div', { class: 'measure-card' }, h('p', {}, t('Paste what the meter’s app exported, or type one value per line.')), area,
      h('div', { class: 'measure-row' }, button(t('Show'), 'preview', go, { class: 'primary' }), button(t('Cancel'), 'cancel', () => { pasting = false; render(); focusValue(); })));
  }

  function previewBox(p: Preview): HTMLElement {
    const queue = openOnes();
    // a value far from the model may still be a measurement: shown, never refused
    const rows = fillRows(ed.raw, p.got.readings, queue, { from: p.from, skip: p.skip });
    const redraw = () => render();
    const list = h('ol', { class: 'measure-rows' });
    rows.forEach((row, i) => {
      const name = row.target && targetName(ed.raw, row.target);
      const input = h('input', { type: 'text', value: row.reading.input, 'aria-label': t('Value of line {n}', { n: row.reading.line }), autocomplete: 'off' }) as HTMLInputElement;
      input.onchange = () => {
        const r = parseReading(input.value), old = row.reading;
        const next: Reading = 'reading' in r ? { ...r.reading, line: old.line, text: old.text, ...(old.name ? { name: old.name } : {}) }
          : { line: old.line, text: old.text, ...(old.name ? { name: old.name } : {}), input: input.value, assumed: false, problem: r.problem === 'empty' || r.problem === 'several' ? 'unreadable' : r.problem };
        p.got.readings[i] = next;
        redraw();
      };
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } };
      const state = row.blocked ? 'blocked' : row.verdict!;
      list.append(h('li', { 'data-row': String(i), 'data-state': state },
        h('div', { class: 'measure-pair' }, input, h('div', {},
          h('strong', {}, name ? `${name.what} · ${name.where}` : '—'),
          ...(row.target ? [h('small', {}, spanText(row.target.span, row.target.what)), h('small', {}, t('The model says {value}', { value: len(row.target.model) }))] : []))),
        h('p', { class: 'measure-verdict' },
          (row.blocked ? t('Not stored: {why}.', { why: PROBLEM[row.blocked]() }) : `${len(row.reading.value!)} · ${verdictText(row.verdict!, row.delta)}`)
          + (!row.blocked && row.reading.assumed ? ` · ${t('no unit, read as {unit}', { unit: bareUnit() })}` : '')
          + (row.named ? ` · ${t('placed by its name')}` : '')),
        ...(row.blocked || row.reading.name ? [h('small', { class: 'measure-line' }, t('Line {n}: {text}', { n: row.reading.line, text: row.reading.text }))] : []),
        h('div', { class: 'measure-row' },
          button(t('Swap with next'), 'swap', () => { const l = p.got.readings; [l[i], l[i + 1]] = [l[i + 1]!, l[i]!]; redraw(); }, i + 1 < rows.length ? {} : { disabled: '' }),
          button(t('Skip this target'), 'skip-target', () => { p.skip.add(targetKey(row.target!)); redraw(); }, row.target && !row.named ? {} : { disabled: '' }),
          button(t('Remove'), 'remove', () => { p.got.readings.splice(i, 1); redraw(); }))));
    });
    const n = rows.filter((r) => !r.blocked).length;
    const shift = (step: number) => {
      const keys = queue.map(targetKey), i = Math.max(0, keys.indexOf(p.from ?? ''));
      p.from = keys[(i + step + keys.length) % keys.length];
      p.skip.clear();
      redraw();
    };
    return h('div', { class: 'measure-card', 'data-measure-preview': '' },
      h('p', {}, tn(rows.length, '1 value, not stored yet.', '{n} values, not stored yet.')),
      h('div', { class: 'measure-row' }, button(t('Start one earlier'), 'earlier', () => shift(-1)), button(t('Start one later'), 'later', () => shift(1))),
      list,
      ...(p.got.unread.length ? [h('div', { class: 'measure-unread', role: 'note' }, h('p', {}, t('Lines with no value, left out:')), h('ul', {}, ...p.got.unread.map((u) => h('li', {}, t('Line {n}: {text}', { n: u.line, text: u.text })))))] : []),
      h('div', { class: 'measure-row measure-confirm' },
        button(tn(n, 'Store 1 value', 'Store {n} values'), 'confirm', () => {
          const add = fillEntries(session, rows, { source: by });
          if (add.length) keep(add);
          const last = [...rows].reverse().find((r) => !r.blocked)?.target;
          preview = null;
          said = tn(n, 'Stored 1 value.', 'Stored {n} values.');
          if (last) current = after(targetKey(last));
          render(); focusValue();
        }, { class: 'primary', ...(n ? {} : { disabled: '' }) }),
        button(t('Cancel'), 'cancel', () => { preview = null; render(); focusValue(); })));
  }

  function measuredList(): HTMLElement {
    const cs = checks(ed.raw, session), rankedNow = ranked();
    const list = h('ul', { class: 'measure-list' });
    for (const c of cs) {
      const name = targetName(ed.raw, c.target), key = targetKey(c.target);
      const open = rankedNow.some((x) => targetKey(x) === key);      // a confirmed one is not measured again
      list.append(h('li', { 'data-measured': key, 'data-state': c.verdict },
        h('span', {}, h('strong', {}, `${name.what} · ${name.where}`), h('small', {}, spanText(c.target.span, c.target.what)), h('small', { class: 'measure-verdict' }, `${len(c.measured)} · ${checkText(c)}`)),
        h('span', { class: 'measure-row' },
          ...(open ? [button(t('Again'), 'again', () => { current = key; preview = null; render(); focusValue(); })] : []),
          button(t('Take back'), 'drop', () => { keep(dropEntries(ed.raw, session, c.target)); current = open ? key : current; said = ''; render(); }))));
    }
    const strays = strayReadings(ed.raw, session);
    for (const x of strays) list.append(h('li', { 'data-stray': x.why },
      h('span', {}, h('strong', {}, strayName(x)), h('small', { class: 'measure-verdict' }, `${len(x.measurement.value)} · ${strayText(x)}`)),
      h('span', { class: 'measure-row' }, button(t('Take back'), 'drop', () => { keep(dropReadings([x.measurement])); said = ''; render(); }))));
    const d = h('details', { 'data-measure-list': '' }, h('summary', {}, tn(cs.length + strays.length, '1 measured', '{n} measured')), list) as HTMLDetailsElement;
    d.open = listOpen;
    d.ontoggle = () => { listOpen = d.open; };
    return d;
  }

  function applyBox(): HTMLElement {
    const box = h('details', { 'data-measure-apply': '' }, h('summary', {}, t('Apply to the house'))) as HTMLDetailsElement;
    box.open = applyOpen;
    box.ontoggle = () => { if (applyOpen !== box.open) { applyOpen = box.open; render(); } };
    if (!applyOpen) return box;                    // trying the edits takes a while in a large house
    const p = plan(ed.raw, session, { force });
    const marks = p.confirm.filter((c) => !p.settles.includes(c.check));
    const n = p.settles.length + marks.length;
    const conflicts = p.skipped.filter((x) => x.code === 'far').length + (force ? p.settles.filter((c) => c.verdict === 'conflict').length : 0);
    const { drift } = p, risky = drift.off.length + drift.slanted.length > 0;
    const names = (c: Check) => { const x = targetName(ed.raw, c.target); return `${x.what} · ${x.where}`; };
    box.append(h('ul', { class: 'measure-plan' },
      ...p.settles.map((c) => h('li', {}, `${names(c)}: ${len(c.model)} → ${len(c.measured)}`)),
      ...marks.map((c) => h('li', {}, t('{target}: marked confirmed', { target: names(c.check) }))),
      ...p.skipped.filter((x) => x.code !== 'agrees').map((x) => h('li', { class: 'measure-held', 'data-held': x.code }, `${names(x.check)}: ${heldText(x)}`)),
      ...p.strays.map((x) => h('li', { class: 'measure-held', 'data-held': x.why }, `${strayName(x)}: ${t('held back')}, ${strayText(x)}`))));
    if (p.unmarked.length) box.append(h('p', { class: 'measure-held', 'data-measure-unmarked': '' },
      t('Measured between faces, so not marked confirmed until the thickness of these walls is: {walls}', { walls: [...new Set(p.unmarked.flatMap((x) => x.walls))].map(wallName).join(', ') })));
    const check = (label: string, on: boolean, act: string, set: (v: boolean) => void) => {
      const c = h('input', { type: 'checkbox', 'data-act': act }) as HTMLInputElement;
      c.checked = on;
      c.onchange = () => { set(c.checked); render(); };
      return h('label', { class: 'measure-check' }, c, label);
    };
    if (conflicts) box.append(check(t('Also apply values far from the model'), force, 'force', (v) => { force = v; }));
    if (risky) box.append(h('p', { class: 'measure-warn', role: 'alert' }, [
      t('Applying this pulls walls out of line.'),
      drift.off.length ? tn(drift.off.length, '1 measured wall would not get the measured length.', '{n} measured walls would not get the measured length.') : '',
      drift.slanted.length ? tn(drift.slanted.length, '1 wall would turn.', '{n} walls would turn.') : '',
      t('Check the plan, or take a value back.'),
    ].filter(Boolean).join(' ')),
      check(t('Apply anyway'), anyway, 'anyway', (v) => { anyway = v; }));
    if (!n) box.append(h('p', {}, t('Nothing to apply.')));
    box.append(button(tn(n, 'Apply 1 change', 'Apply {n} changes'), 'apply', () => {
      if (!commit()) return;
      const now = plan(ed.raw, session, { force });
      if (!ed.edit((doc) => applyOps(doc, now.ops.map((x) => x.op), now.confirm))) return;
      const add = appliedEntries(ed.raw, now, session);
      if (add.length) keep(add);
      said = t('Applied. Undo takes it back; save the house to keep it.');
      anyway = false; seen = ed.doc!.toString();
      render();
    }, { class: 'primary', ...(n && (!risky || anyway) ? {} : { disabled: '' }) }));
    return box;
  }

  function olderNote(): HTMLElement[] {
    const n = olderReadings(checks(ed.raw, session)).length;
    return n ? [h('p', { class: 'measure-older', role: 'note' }, tn(n, '1 older value does not say what it was measured between and is taken as the centre line. If it was taken between wall faces, measure it again.',
      '{n} older values do not say what they were measured between and are taken as the centre line. If they were taken between wall faces, measure them again.'))] : [];
  }
  function unsureNote(): HTMLElement[] {
    const n = unsureReadings(ed.raw, session).length;
    return n ? [h('p', { class: 'measure-older', role: 'note', 'data-measure-unsure': '' }, tn(n, '1 older value only knows its wall or opening by number. If any were added or removed since, check that it is on the right one.',
      '{n} older values only know their wall or opening by number. If any were added or removed since, check that they are on the right ones.'))] : [];
  }

  function render(): void {
    if (!root || !ed.doc) return;
    if (!store) { body.replaceChildren(h('p', {}, failed || t('Loading…'))); return; }
    const scroll = body.scrollTop;
    const all = ranked(), done = all.filter((x) => x.status === 'measured').length, left = all.filter((x) => x.status === 'open').length;
    const note = h('p', { class: 'measure-where' }, store.where);
    if (store.local && log) note.append(' ', button(t('Copy the log'), 'copy-log', () => void navigator.clipboard.writeText(log).then(() => ed.toast(t('Copied.')), () => ed.toast(t('It could not be copied.')))));
    body.replaceChildren(
      h('p', { class: 'measure-progress' }, t('{done} measured, {left} left', { done, left })),
      ...(failed ? [h('p', { class: 'measure-warn', role: 'alert' }, failed)] : []),
      ...(problem ? [h('p', { class: 'measure-warn', role: 'alert' }, problem)] : []),
      h('p', { class: 'measure-said', 'aria-live': 'polite' }, said),
      ...olderNote(), ...unsureNote(),
      preview ? previewBox(preview) : pasting ? pasteBox() : card(),
      ...(preview || pasting ? [] : [measuredList(), applyBox()]),
      note,
    );
    body.scrollTop = scroll;
  }

  render();
  void measureStoreFor(source ?? { name: 'house', label: '', readFile: async () => { throw new Error('no file'); } }, String(ed.raw?.house ?? '')).then(async (s) => {
    log = await s.load();
    session = parseLog(log);
    store = s;
    render(); focusValue();
  }).catch((e) => { failed = (e as Error).message; render(); });
}
