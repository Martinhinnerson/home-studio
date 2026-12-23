// home-studio measure <house.yaml> start|next|record|skip|status|apply   (H3, #262, first slice)
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { HouseDocument } from '../core/document.ts';
import { OpError } from '../core/edit-ops.ts';
import {
  appendEntries, appliedEntries, applyOps, checks, loadSession, makeMeasurement, MeasureError, nextTarget, plan, rankTargets, resolveTarget,
  sidecarPath, targetKey, type Entry, type Source, type What,
} from '../core/measure.ts';

const HELP = `usage:
  home-studio measure <house.yaml> start                         list the targets (ranked) and open the session <house>.measure.yaml
  home-studio measure <house.yaml> next                          the open target that resolves the most; what to measure
  home-studio measure <house.yaml> record <target> <value>[mm|cm|m] [--photo FILE] [--source manual|laser|photo] [--note TEXT]
  home-studio measure <house.yaml> skip <target>
  home-studio measure <house.yaml> status [--json]               every target, its status, score, reason, and measurement vs model
  home-studio measure <house.yaml> apply [--dry-run] [--force]   edit ops that make the house match its measurements;
    a manual or laser reading marks its quantity confirmed (#362; a photo-only one changes no mark).
    Ranking skips quantities already confirmed and puts guessed ones first.
<target> is a wall, opening (stable id or floor.walls[i].openings[j]) or room key, floor id for the ceiling; add :<what> when
it has several (wall.length opening.width opening.sill opening.height room.width floor.ceiling). A bare number is metres.
The session is an append-only log that survives a crash; nothing changes the house until apply (without --dry-run).`;

const WHATS: What[] = ['wall.length', 'opening.width', 'opening.sill', 'opening.height', 'room.width', 'floor.ceiling'];
const cm = (m: number | null) => (m === null ? '-' : `${Math.round(m * 1000) / 10} cm`);

function splitRef(ref: string): [string, What | undefined] {
  const i = ref.lastIndexOf(':');
  if (i > 0 && (WHATS as string[]).includes(ref.slice(i + 1))) return [ref.slice(0, i), ref.slice(i + 1) as What];
  return [ref, undefined];
}

export async function runMeasure(argv: string[]): Promise<number> {
  const val = new Set(['--photo', '--source', '--note']);
  const flags: Record<string, string | true> = {}, pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (val.has(argv[i])) flags[argv[i].slice(2)] = argv[++i] ?? '';
    else if (argv[i].startsWith('--')) flags[argv[i].slice(2)] = true;
    else pos.push(argv[i]);
  }
  if (flags.help || pos.length < 2) { console.log(HELP); return flags.help ? 0 : 1; }
  const [house0, sub, ...rest] = pos, house = resolve(house0), json = !!flags.json;
  try {
    if (!existsSync(house)) throw new MeasureError(`no such house file: ${house0}`);
    const text = readFileSync(house, 'utf8');
    const raw = parse(text) ?? {};
    let s = loadSession(house);
    if (sub === 'start') {
      const have = new Set(s.targets.map(targetKey));
      const fresh = rankTargets(raw, s).filter((t) => !have.has(targetKey(t)));
      if (fresh.length) s = appendEntries(house, fresh.map(({ id, what, floor, label, fp }): Entry => ({ k: 'target', id, what, floor, label, ...(fp ? { fp } : {}) })));
      const open = rankTargets(raw, s).filter((t) => t.status === 'open').length;
      console.log(`${sidecarPath(house)}: ${s.targets.length} targets (${fresh.length} new), ${open} open${s.dropped ? `; ignored ${s.dropped} damaged line(s)` : ''}`);
      const n = nextTarget(raw, s);
      if (n) console.log(`next: ${n.id}:${n.what}  ${n.label}  (score ${n.score}: ${n.reason})`);
    } else if (sub === 'next') {
      const n = nextTarget(raw, s);
      if (!n) { console.log('nothing open: every target is measured or skipped'); return 0; }
      if (json) console.log(JSON.stringify(n, null, 2));
      else console.log(`${n.id}:${n.what}\n  ${n.label}; model says ${cm(n.model)}\n  score ${n.score}: ${n.reason}\n  record with: measure ${house0} record ${n.id}:${n.what} <value>`);
    } else if (sub === 'record' || sub === 'skip') {
      const [ref, value] = rest;
      if (!ref || (sub === 'record' && !value)) { console.error(HELP); return 1; }
      const [id, what] = splitRef(ref);
      const t = resolveTarget(raw, s, id, what);
      const now = new Date();
      if (sub === 'skip') { appendEntries(house, [{ k: 'skip', target: t.id, what: t.what, at: now.toISOString() }]); console.log(`${t.id}:${t.what} skipped`); return 0; }
      const source = (typeof flags.source === 'string' ? flags.source : flags.photo ? 'photo' : 'manual') as Source;
      const e = makeMeasurement(t, value, { source, photo: typeof flags.photo === 'string' ? flags.photo : undefined, note: typeof flags.note === 'string' ? flags.note : undefined, now });
      if (!s.targets.some((x) => targetKey(x) === targetKey(t))) appendEntries(house, [{ k: 'target', ...t }]);
      s = appendEntries(house, [e]);
      const c = checks(raw, s).find((x) => targetKey(x.target) === targetKey(t));
      console.log(`${t.id}:${t.what} = ${(e as any).value} m (${source}) recorded${c ? `; model ${cm(c.model)} → ${c.verdict}${c.verdict === 'conflict' ? ' (check the target and the value)' : ''}` : ''}`);
      for (const n of c?.notes ?? []) console.log(`  note: ${n}`);
    } else if (sub === 'status') {
      const ranked = rankTargets(raw, s), cs = checks(raw, s);
      if (json) { console.log(JSON.stringify({ session: sidecarPath(house), damaged_lines: s.dropped, targets: ranked, checks: cs.map(({ target, measured, model, delta, verdict, notes, measurement }) => ({ target: targetKey(target), measured, model, delta, verdict, notes, source: measurement.source, photo: measurement.photo, taken_at: measurement.taken_at })) }, null, 2)); return 0; }
      const counts = { open: 0, measured: 0, skipped: 0 };
      for (const t of ranked) counts[t.status]++;
      console.log(`${counts.measured} measured, ${counts.open} open, ${counts.skipped} skipped${s.dropped ? `; ${s.dropped} damaged line(s) ignored` : ''}`);
      for (const t of ranked) {
        const c = cs.find((x) => targetKey(x.target) === targetKey(t));
        console.log(`${String(t.score).padStart(3)}  ${t.status.padEnd(8)} ${t.id}:${t.what}  model ${cm(t.model)}${c ? `  measured ${cm(c.measured)} ${c.verdict}${c.measurement.photo ? ` [photo ${c.measurement.photo}]` : ''}` : ''}  - ${t.reason}`);
      }
    } else if (sub === 'apply') {
      const p = plan(raw, s, { force: !!flags.force });
      for (const { op, check } of p.ops) console.log(`${flags['dry-run'] ? 'would apply' : 'apply'}: ${JSON.stringify(op)}   # ${check.target.label}: ${cm(check.model)} → ${cm(check.measured)}`);
      for (const { check, why } of p.skipped) console.log(`skip ${check.target.id}:${check.target.what}: ${why}`);
      if (json) console.log(JSON.stringify(p.ops.map((x) => x.op)));
      for (const c of p.confirm) console.log(`${flags['dry-run'] ? 'would mark' : 'mark'} ${c.id}:${c.quantity} confirmed (${c.check.measurement.source} reading)`);
      if (!p.ops.length && !p.confirm.length) { console.log('nothing to apply'); return p.skipped.some((x) => x.check.verdict === 'conflict') ? 3 : 0; }
      if (flags['dry-run']) return 0;
      const doc = HouseDocument.parse(text);
      applyOps(doc, p.ops.map((x) => x.op), p.confirm);
      const tmp = `${house}.${process.pid}.tmp`;
      writeFileSync(tmp, doc.toString()); renameSync(tmp, house);
      appendEntries(house, appliedEntries(doc.raw(), p));
      console.log(`${p.ops.length} edit(s)${p.confirm.length ? ` and ${p.confirm.length} confirmed mark(s)` : ''} written to ${house0}`);
    } else { console.error(`measure: unknown command ${sub}\n${HELP}`); return 1; }
    return 0;
  } catch (e) {
    console.error(`measure: ${e instanceof Error ? e.message : e}`);
    return e instanceof MeasureError || e instanceof OpError ? 1 : 2;
  }
}
