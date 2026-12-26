// home-studio capture <house.yaml> import <file>|list|confirm <id> [value]|adopt   (H2, #261, first slice)
// Suggestions from a room-scan JSON or a measured-plan CSV become a #260 alternative `<house>.alts/capture-<date>.yaml`
// (the suggestion set, with sources, confidences and confirmations, is its `capture:` block). Logic: core/capture-suggest.ts, io/capture-import.ts.
import { lenRaw } from '../core/display-units.ts';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { readPng, PngError } from '../io/png-read.ts';
import { greyOf, tracedScale, traceSuggestions, type TraceSet } from '../core/trace-suggest.ts';
import { openingWord, tracePlan, TRACE_LIKELY, TraceError, type Raster } from '../core/trace-plan.ts';
import { underlayPathProblem, type Crop } from '../core/underlay.ts';
import { AltError, altDir, stringifyAlt, type Alternative } from '../core/alternatives.ts';
import { allOps, confirm, diffSets, pending, suggestAll, syncMeasurements, type CaptureChange, type CaptureSet, type Dim } from '../core/capture-suggest.ts';
import { markOuter, unmarkedWords } from '../core/outer-walls.ts';
import { loadSession } from '../core/measure.ts';
import { CaptureError, parseCapture, parseControl, type Align } from '../io/capture-import.ts';
import { isUnits, type Units } from '../io/registration.ts';
import { adoptAlt, createAlt, listAlts, loadAlt } from './alt.ts';
import { parseLength } from '../core/units.ts';
import { autoSnapshot } from '../io/snapshots.ts';

const HELP = `usage:
  home-studio capture <house.yaml> import <file.json|file.csv> [--align rotate=DEG,dx=M,dy=M | --control sx,sy=px,py ...] [--threshold 0.7] [--tolerance 0.05]
                                          [--floor ID] [--units m|mm|cm|ft] [--name NAME] [--over ALT] [--write] [--json]
  home-studio capture <house.yaml> trace [--floor ID] [--scale-ok] [--min-confidence 0.5] [--skip c4,c7] [--no-openings] [--name NAME] [--write] [--json]
  home-studio capture <house.yaml> list [--alt NAME] [--json]
  home-studio capture <house.yaml> confirm <id> [value] [--alt NAME] [--json]
  home-studio capture <house.yaml> adopt [--alt NAME] [--json]
'import' reads an Apple RoomPlan export (CapturedRoom/CapturedStructure JSON: walls squared and joined, rooms from closed walls, ceiling
height, one floor per storey), a room-scan JSON (schema: docs/agent-guide.md) or a measured-plan CSV (x1,y1,x2,y2[,thickness[,confidence]]), registers it
into the house's coordinates, and stores walls, openings and objects as suggestions (each with source file+index and confidence) in the
alternative <house>.alts/capture-<date>.yaml. A value is 'needs_confirmation' when its confidence is below --threshold or it differs from the
house by more than --tolerance m. 'confirm <id>' accepts a suggestion (c3) or one dimension (c3.width), optionally with a corrected value
(metres, or 5cm / 900mm); a guided measurement (#262) of the same element confirms it too. 'adopt' is refused (exit 3) while anything is
unconfirmed; otherwise it adopts the alternative like 'alt adopt' (the previous house is kept as original-<date>). Importing a file again (same
name, or --over ALT) is a re-import: a dry run listing what changed since that capture and what the house keeps (confirmed values, room
names); --write saves it as a new alternative, carrying confirmations over.
'trace' finds the walls, doors and windows in a floor's underlay picture (a PNG; solid or double-line walls, mostly square to each other) and lists them with a
confidence; nothing is written without --write, which saves the ones kept as an alternative. --skip leaves suggestions out by id, and those under
--min-confidence are left out too. The picture must have its scale set (underlay.set width) and be locked; --scale-ok says the width is right.
Walls the house has are never changed or doubled. Traced sizes are marked guessed; 'confirm c3.length 3.62' puts in one somebody measured.
A gap in a wall that shows a door (a swing arc, sliding leaves, nothing in a door's width), a window (lines across it) or a plain
passage is suggested as an opening in one wall, with the house's own heights; --skip <its id> leaves it out (the wall is then whole),
skipping a wall skips its openings, --no-openings suggests walls only, with every gap left open.
New walls with the outside on one side and a closed room on the other are marked outer. One beside an area that is not closed, at the picture's edge,
or in a room scan with no window in it, is left unmarked and listed with why. Exit 2 invalid input, 3 unconfirmed or stale.`;

const get = (a: Alternative): CaptureSet | undefined => (a as any).capture;
const altFile = (house: string, name: string) => join(altDir(house), name + '.yaml');
const save = (house: string, a: Alternative) => writeFile(altFile(house, a.name), stringifyAlt(a));

async function captureAlts(house: string): Promise<Alternative[]> {
  const out: Alternative[] = [];
  for (const x of (await listAlts(house)).alternatives) { const a = await loadAlt(house, x.name); if (get(a)) out.push(a); }
  return out;
}
async function pick(house: string, name?: string): Promise<Alternative> {
  if (name) { const a = await loadAlt(house, name); if (!get(a)) throw new CaptureError(`'${name}' is not a capture alternative`); return a; }
  const all = (await captureAlts(house)).filter((a) => !a.adopted && !get(a)!.supersededBy);
  if (!all.length) throw new CaptureError('no capture to work on: run capture import first');
  return all.sort((x, y) => x.created < y.created ? 1 : -1)[0];
}
/** Take guided measurements into account, rebuild the alternative's ops from the confirmed values and save. */
async function refresh(house: string, a: Alternative): Promise<{ set: CaptureSet; measured: Dim[] }> {
  const raw = (() => { try { return parse(readFileSync(house, 'utf8')); } catch { return undefined; } })();
  const set = get(a)!, measured = syncMeasurements(set, loadSession(house), undefined, raw);
  a.ops = allOps(set, raw);
  await save(house, a);
  return { set, measured };
}

const dimText = (d: Dim) => `${d.id} ${d.what.split('.')[1]} ${lenRaw(d.value)}${d.model !== null ? ` (house ${d.model}, ${d.delta! >= 0 ? '+' : ''}${d.delta})` : ''} ${d.confirmed ? `CONFIRMED ${d.confirmed.value} by ${d.confirmed.by}` : d.status}${d.reason && !d.confirmed ? ': ' + d.reason : ''}`;
/** Which walls are taken as outer, and which may be but are left unmarked (#678). */
function outerLines(set: CaptureSet): string[] {
  const o = set.outside;
  if (!o) return [];
  return [`${o.marked} wall(s) with the outside on one side: marked outer`,
    ...o.unmarked.map((u) => `  not marked outer: ${u.id}, ${unmarkedWords(u)}`),
    ...(o.unmarked.length ? ['  mark those that are after adopting: wall.set {outer: true}'] : []),
    ...o.courts.map((p) => `  closed area round ${JSON.stringify(p)} with walls as thick as the outer ones: a courtyard? Then mark its walls outer`)];
}
export function describe(set: CaptureSet): string {
  const lines = [`${set.file}: ${set.suggestions.length} suggestion(s), threshold ${set.threshold}, tolerance ${lenRaw(set.tolerance)}, floor${set.floors && set.floors.length > 1 ? 's ' + set.floors.join(', ') : ' ' + set.floor}`];
  for (const s of set.suggestions) {
    lines.push(`  ${s.id.padEnd(4)} ${s.action.padEnd(6)} ${s.label}${s.data.outer ? ' (outer)' : ''}  [${s.source.map((r) => `${basename(r.file)}:${r.kind}[${r.index}]`).join(', ')}] confidence ${s.confidence}`);
    for (const d of s.dims) if (d.status !== 'ok' || d.confirmed) lines.push(`         ${dimText(d)}`);
  }
  lines.push(...outerLines(set).map((l) => `  ${l}`));
  for (const k of set.kept ?? []) lines.push(`  kept: ${k}`);
  for (const w of set.warnings) lines.push(`  warning: ${w}`);
  const p = pending(set);
  lines.push(p.length ? `${p.length} dimension(s) need confirmation before adoption: ${p.map((d) => d.id).join(', ')}` : 'nothing needs confirmation: ready to adopt');
  return lines.join('\n');
}

/** The walls in a floor's underlay picture as suggestions (#590). Reads only. */
async function traceFloor(house: string, raw: any, floorId: string | undefined, scaleOk: boolean, openings: boolean): Promise<TraceSet> {
  const floors: any[] = Array.isArray(raw?.floors) ? raw.floors : [], fl = floorId ? floors.find((f) => String(f?.id) === floorId) : floors.find((f) => f?.underlay);
  if (!fl) throw new CaptureError(floorId ? `there is no floor '${floorId}' in the house` : 'no floor has an underlay picture: set one with underlay.set');
  const u = fl.underlay, floor = String(fl.id);
  if (!u) throw new CaptureError(`floor ${floor} has no underlay picture: set one with underlay.set`);
  const problem = underlayPathProblem(u.image);
  if (problem) throw new CaptureError(`floor ${floor} underlay: ${problem}`);
  if (!(u.width > 0)) throw new CaptureError(`floor ${floor}: the picture has no scale: set its width in metres with underlay.set`);
  if (u.locked !== true && !scaleOk) throw new CaptureError(`floor ${floor}: is the scale right? The picture is ${lenRaw(u.width)} wide as it is set. Check it against a known distance, then lock the picture (underlay.set locked: true) or give --scale-ok`);
  if (!/\.png$/i.test(u.image)) throw new CaptureError(`${u.image}: only a PNG is traced here. Save the picture as a PNG, or use Trace walls in the editor's Underlay tool, which reads JPEG and WebP too`);
  let bytes: Uint8Array;
  try { bytes = await readFile(join(dirname(house), u.image)); } catch { throw new CaptureError(`the picture ${u.image} is not beside the house`); }
  try {
    const p = readPng(bytes), grey = greyOf(p.rgba, p.width, p.height), crop: Crop = Array.isArray(u.crop) ? u.crop : [0, 0, 0, 0];
    const x = Math.round(crop[0] * p.width), y = Math.round(crop[1] * p.height), width = Math.round((1 - crop[2]) * p.width) - x, height = Math.round((1 - crop[3]) * p.height) - y;
    const kept: Raster = { width, height, data: new Uint8Array(width * height) };
    for (let k = 0; k < height; k++) kept.data.set(grey.data.subarray((y + k) * p.width + x, (y + k) * p.width + x + width), k * width);
    const place = { at: u.at ?? [0, 0], width: u.width, rot: u.rot ?? 0 }, pic = { width, height, aspect: p.height / p.width, crop };
    return traceSuggestions(raw, floor, tracePlan(kept, tracedScale(place, pic)), place, pic, u.image, { openings });
  } catch (e) { if (e instanceof PngError || e instanceof TraceError) throw new CaptureError(`${u.image}: ${e.message}`); throw e; }
}

function parseAlign(s: string): Align {
  const a: Align = {};
  for (const kv of s.split(',')) {
    const [k, v] = kv.split('=');
    const n = Number(v);
    if (!['rotate', 'dx', 'dy'].includes(k) || !Number.isFinite(n)) throw new CaptureError(`--align '${s}': use rotate=DEG,dx=M,dy=M`);
    a[k as 'rotate' | 'dx' | 'dy'] = n;
  }
  return a;
}

export async function runCapture(argv: string[]): Promise<number> {
  const json = argv.includes('--json'), flags: Record<string, string> = {}, controls: string[] = [], pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') continue;
    if (a === '--write' || a === '--scale-ok' || a === '--no-openings') { flags[a.slice(2)] = '1'; continue; }
    if (a === '--help') { console.log(HELP); return 0; }
    if (['--align', '--threshold', '--tolerance', '--floor', '--units', '--name', '--alt', '--over', '--min-confidence', '--skip'].includes(a)) flags[a.slice(2)] = argv[++i] ?? '';
    else if (a === '--control') controls.push(argv[++i] ?? '');
    else if (a.startsWith('--')) { console.error(`unknown flag ${a}. See capture --help`); return 2; }
    else pos.push(a);
  }
  const [houseArg, sub, arg, arg2] = pos;
  if (!houseArg) { console.log(HELP); return 0; }
  if (!sub) { console.log(HELP); return 2; }
  const house = resolve(houseArg);
  const show = (v: unknown, text: string) => console.log(json ? JSON.stringify(v, null, 2) : text);
  try {
    if (sub === 'import') {
      if (!arg) throw new CaptureError('capture import needs a scan or plan file');
      const snap = autoSnapshot(house, 'before-import');
      if (snap.error) console.warn(`snapshot before import failed: ${snap.error}`);
      const text = await readFile(arg, 'utf8');
      const units = flags.units as Units | undefined;
      if (units && !isUnits(units)) throw new CaptureError(`--units ${units} is not m, mm, cm or ft`);
      if (flags.align && controls.length) throw new CaptureError('give --align or --control, not both');
      const align: Align | undefined = controls.length ? { controls: controls.map(parseControl) } : flags.align ? parseAlign(flags.align) : undefined;
      const num = (k: string, lo: number, hi: number) => { if (flags[k] === undefined) return undefined; const v = Number(flags[k]); if (!(v >= lo && v <= hi)) throw new CaptureError(`--${k} must be between ${lo} and ${hi}`); return v; };
      const cap = parseCapture(text, { file: resolve(arg), units, align });
      const raw = parse(await readFile(house, 'utf8'));
      let set: CaptureSet;
      try { set = suggestAll(raw, cap, { threshold: num('threshold', 0, 1), tolerance: num('tolerance', 0, 5), floor: flags.floor }); } catch (e) { throw new CaptureError((e as Error).message); }
      // a re-import: the newest capture of a file of the same name (or --over ALT)
      const earlier = flags.over ? await pick(house, flags.over) : (await captureAlts(house)).filter((a) => basename(get(a)!.file) === basename(arg) && !get(a)!.supersededBy).sort((x, y) => x.created < y.created ? 1 : -1)[0];
      let diff: { changes: CaptureChange[]; carried: string[] } | null = null;
      if (earlier) {
        diff = diffSets(get(earlier)!, set);
        const text = `re-import over ${earlier.name}${earlier.adopted ? ' (adopted)' : ''}: ${diff.changes.length} change(s)\n` + diff.changes.map((c) => `  ${c.change.padEnd(7)} ${c.id.padEnd(4)} ${c.label}: ${c.detail}`).join('\n')
          + (set.kept?.length ? '\n' + set.kept.map((k) => `  kept    ${k}`).join('\n') : '') + (diff.carried.length ? `\n  confirmations carried over: ${diff.carried.join('; ')}` : '');
        if (!flags.write) {
          show({ dryRun: true, over: earlier.name, changes: diff.changes, kept: set.kept ?? [], carried: diff.carried, suggestions: set.suggestions, pending: pending(set).map((d) => d.id) }, text + '\ndry run: nothing written; --write saves it as a new alternative');
          return 0;
        }
        console.error(text);
      }
      const ops = allOps(set, raw);
      if (!ops.length) { show({ suggestions: set.suggestions.length, ops: 0 }, describe(set) + '\nnothing to change: the house already matches the capture'); return 0; }
      let name = flags.name ?? `capture-${new Date().toISOString().slice(0, 10)}`;
      if (!flags.name) for (let n = 2; existsSync(altFile(house, name)); n++) name = `capture-${new Date().toISOString().slice(0, 10)}-${n}`;
      await createAlt(house, name, { ops });
      const a = await loadAlt(house, name);
      (a as any).capture = set;
      await save(house, a);
      if (earlier && !earlier.adopted) { get(earlier)!.supersededBy = name; await save(house, earlier); }
      const p = pending(set);
      show({ alternative: name, suggestions: set.suggestions, pending: p.map((d) => d.id), warnings: set.warnings, ...(set.kept ? { kept: set.kept } : {}), ...(diff ? { over: earlier!.name, changes: diff.changes, carried: diff.carried } : {}) }, `alternative ${name} (${ops.length} op(s))\n` + describe(set));
    } else if (sub === 'trace') {
      const raw = parse(await readFile(house, 'utf8')), least = flags['min-confidence'] === undefined ? TRACE_LIKELY : Number(flags['min-confidence']);
      if (!(least >= 0 && least <= 1)) throw new CaptureError('--min-confidence must be between 0 and 1');
      const set = await traceFloor(house, raw, flags.floor, !!flags['scale-ok'], !flags['no-openings']), all = set.suggestions, skip = (flags.skip ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      for (const id of skip) if (!all.some((x) => x.id === id)) throw new CaptureError(`--skip ${id}: there is no such suggestion`);
      const taken = (x: (typeof all)[number]) => x.confidence >= least && !skip.includes(x.id);
      // an opening goes with its wall: left out when the wall is
      const keeps = all.filter((x) => taken(x) && (x.kind !== 'opening' || taken(all.find((w) => w.id === x.data.on)!)));
      markOuter(raw, set, (x) => keeps.includes(x));                // told by the walls that are kept
      set.suggestions = keeps;
      const kept = new Set(set.suggestions), walls = all.filter((x) => x.kind === 'wall'), openings = all.filter((x) => x.kind === 'opening');
      const row = (x: (typeof all)[number]) => {
        const sure = `confidence ${x.confidence}`, mark = `  ${kept.has(x) ? '+' : '-'} ${x.id.padEnd(4)}`, D = x.data;
        if (x.kind === 'wall') return `${mark} ${JSON.stringify(D.from)} to ${JSON.stringify(D.to)}, ${lenRaw(x.dims[0]!.value)} long, ${lenRaw(D.thickness ?? 0)} thick${D.outer ? ', outer' : ''}, ${sure}`;
        const swing = D.swing ? `, hinge ${D.swing.hinge}, opens ${D.swing.opens}` : D.kind === 'door' && D.style !== 'patio' && D.style !== 'bypass' ? ', hinge and side not read' : '';
        return `${mark} ${D.kind} ${lenRaw(x.dims[0]!.value)} wide in ${D.on}, middle ${lenRaw(D.centre)} along it${swing}, ${sure} (${openingWord(x.confidence)})`;
      };
      const facts = `${walls.length} wall(s) traced from ${set.file} on floor ${set.floor}, ${walls.filter((x) => kept.has(x)).length} kept (+)` + (set.trace.existing ? `; ${set.trace.existing} already in the house` : '')
        + (openings.length ? `; ${openings.length} opening(s) in them, ${openings.filter((x) => kept.has(x)).length} kept` : '')
        + `; ${set.trace.gaps} gap(s) left for doors and windows` + (Math.abs(set.trace.turned) >= 0.2 ? `; the picture lies ${set.trace.turned} degrees off straight, the walls are straightened` : '');
      const body = { floor: set.floor, trace: set.trace, outside: set.outside ?? { marked: 0, unmarked: [], courts: [] }, suggestions: all.map((x) => ({ ...x, kept: kept.has(x) })) }, text = [facts, ...all.map(row), ...outerLines(set)].join('\n');
      if (!flags.write || !kept.size) { show({ dryRun: true, ...body }, text + (kept.size ? '\nnothing written; --write saves the kept ones as an alternative' : '\nnothing to add')); return 0; }
      let name = flags.name ?? `trace-${set.floor}`;
      if (!flags.name) for (let n = 2; existsSync(altFile(house, name)); n++) name = `trace-${set.floor}-${n}`;
      const built = allOps(set, raw);
      await createAlt(house, name, { ops: built, maxOps: built.length });
      const a = await loadAlt(house, name);
      (a as any).capture = set;
      await save(house, a);
      show({ alternative: name, ...body }, `${text}\nalternative ${name}: look with 'alt compare', take it with 'capture adopt --alt ${name}'`);
    } else if (sub === 'list') {
      const a = await pick(house, flags.alt);
      const { set, measured } = await refresh(house, a);
      show({ alternative: a.name, ...set, pending: pending(set).map((d) => d.id) }, `alternative ${a.name}${a.adopted ? ' (adopted)' : ''}\n` + (measured.length ? `confirmed by measurement: ${measured.map((d) => d.id).join(', ')}\n` : '') + describe(set));
    } else if (sub === 'confirm') {
      if (!arg) throw new CaptureError('capture confirm needs a suggestion or dimension id (see capture list)');
      let value: number | undefined;
      if (arg2 !== undefined) { const r = parseLength(arg2, {}); if (!r.ok) throw new CaptureError(`value '${arg2}': ${r.message}`); value = r.metres; }
      const a = await pick(house, flags.alt), set = get(a)!;
      let done: Dim[];
      try { done = confirm(set, arg, value); } catch (e) { throw new CaptureError((e as Error).message); }
      await refresh(house, a);
      const p = pending(set);
      show({ confirmed: done.map((d) => d.id), pending: p.map((d) => d.id) }, `confirmed ${done.map((d) => `${d.id} = ${lenRaw(d.confirmed!.value)}`).join(', ')}\n` + (p.length ? `${p.length} still need confirmation: ${p.map((d) => d.id).join(', ')}` : 'nothing needs confirmation: ready to adopt'));
    } else if (sub === 'adopt') {
      const a = await pick(house, flags.alt);
      const { set } = await refresh(house, a), p = pending(set);
      if (p.length) {
        show({ adopted: false, pending: p.map((d) => ({ id: d.id, what: d.what, value: d.value, model: d.model, reason: d.reason })) }, `not adopted: ${p.length} dimension(s) need confirmation first\n` + p.map((d) => '  ' + dimText(d)).join('\n') + '\nconfirm with capture confirm <id> [value], or record a measurement (measure record)');
        return 3;
      }
      const r = await adoptAlt(house, a.name, true);
      show(r, `${r.mode}: ${r.changes.length} element change(s)${r.written ? `; written, original kept as ${r.original}` : r.mode === 'conflict' ? '; NOT written' : ''}${r.note ? '; ' + r.note : ''}\n` + r.changes.map((c) => `  ${c.op.padEnd(7)} ${c.key}`).join('\n'));
      return r.mode === 'conflict' ? 3 : 0;
    } else throw new CaptureError(`unknown capture command '${sub}'. See capture --help`);
    return 0;
  } catch (e) {
    const stale = e instanceof AltError && (e.code === 'stale' || e.code === 'conflict');
    if (json) console.log(JSON.stringify({ version: 1, error: { code: stale ? 'stale' : 'invalid_input', message: (e as Error).message } })); else console.error((e as Error).message);
    return stale ? 3 : 2;
  }
}
