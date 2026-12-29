// home-studio ha status <project|house.yaml> [--json]   (#810)
// One answer for the house on this computer, the draft in Home Assistant and what is published, and which is newest.
// Reads only: the house file, the last sync beside it, and two questions to Home Assistant (its draft, its versions).
import { stat } from 'node:fs/promises';
import { haStateWords, haStatusOf, versionText, type HaFacts, type HaStatus, type Step, type Unreachable } from '../core/ha-status.ts';
import { HaError } from '../ha/client.ts';
import { HaTarget, isHaTarget, parseTarget } from '../io/publish-target.ts';
import { countFiles, type FileList } from '../core/ha-files.ts';
import { matchInstance } from '../core/ha-instance.ts';
import { DraftError, filesText, noteInstance, readBase, readHouse, readSync, sha, syncPath, withoutPhotos } from './ha-draft.ts';
import { compared, lookAtFiles, namesFor } from './ha-files.ts';

export const haStatusHelp = `usage: home-studio ha status <project|house.yaml> [--json]
One answer for the three copies of a house: this computer, the draft in Home Assistant (what its Home Studio panel
opens) and what is published (what the dashboards show), each with its time, and which is newest. It only reads.
  in-step            all three are the same house
  draft-newer        computer and draft are the same, what is published is older (or nothing is): publish
  published-differs  computer and draft are the same, something else was published
  computer-newer     changed here since the last sync: ha draft <house> push
  ha-newer           the draft changed in Home Assistant: ha draft <house> pull
  both-changed       both changed since the last sync: ha draft <house> merge
  never-sent         never sent to or fetched from this Home Assistant
  other-instance     the last sync was with another Home Assistant, or at another address where it cannot be told if this is the
                     same one (other.match in --json: other or unknown): ask the owner which one is meant
  not-reachable      no answer, a refused token, no Home Studio integration, or none set up
The house texts are compared, not their times, and so are the pictures, models and heights file that the house names: a
house with the same text and another picture is not in step. They are counted and named below: the same, missing there,
missing here, different, too large (60 MB a file, 300 MB and 300 files in all), or that Home Assistant needs a newer
Home Studio integration to keep them. --json: {state, newest, next, computer, draft, published, lastSync, canCombine,
files, unreachable}; the names above are stable.
Exit 0 answered (whatever the state), 1 not reachable or cannot read, 2 bad input.`;

/** Why Home Assistant gave no answer. */
export function whyOf(e: unknown): Unreachable {
  if (!(e instanceof HaError)) return 'error';
  if (e.haCode === 'unknown_command') return 'no-integration';
  if (e.code === 'auth') return 'token-refused';
  return e.code === 'connect' || e.code === 'timeout' ? e.code : 'error';
}

export async function haStatus(houseOrProject: string, o: { target?: HaTarget; /** a last sync that does not know its Home Assistant's id yet gets it (noteInstance) */ note?: boolean } = {}): Promise<HaStatus & { house: string }> {
  const paths = syncPath(houseOrProject), bytes = withoutPhotos(await readHouse(paths.house));
  const lastSync = await readSync(paths.syncFile), at = (await stat(paths.house)).mtime.toISOString();
  const facts: HaFacts = { url: null, computer: { hash: sha(bytes), at }, lastSync, canCombine: !!lastSync && (await readBase(paths, lastSync)) !== null };
  let t = o.target;
  if (!t) {
    try { const x = parseTarget('ha'); if (isHaTarget(x)) t = x; } catch (e) { facts.unreachable = { why: 'not-set-up', message: (e as Error).message }; }
  }
  if (t) {
    facts.url = t.url;
    try {
      const d = await t.draft();
      if (d.instance) { facts.instance = d.instance.id; if (d.instance.name) facts.name = d.instance.name; }
      if (o.note) await noteInstance(paths.syncFile, lastSync, t.url, d);
      facts.draft = { hash: d.text === null ? null : sha(d.text), revision: d.revision, at: d.saved_at ?? null, source: d.source };
      const local = bytes.toString('utf8'), sync = lastSync && matchInstance(lastSync, { url: t.url, instance: d.instance?.id }) === 'same' ? lastSync : null, f = await lookAtFiles(paths.house, local, d, sync?.files, t);
      const list = compared(f, namesFor(f, { same: d.text === local, here: sha(bytes) !== sync?.hash, there: d.text === null || sha(d.text) !== sync?.hash }));
      if (list.length) facts.files = { counts: countFiles(list, f.supported), list };
      const v = await t.versions().catch(() => null), a = v?.active ? v.versions.find((x) => x.version === v.active) : undefined;
      if (v) facts.active = !v.active ? null : a ? { version: a.version, at: a.at, revision: a.revision, hash: a.files['house.yaml']?.sha256 ?? null,
        ...(a.house_files && d.files ? { sameFiles: sameFiles(a.house_files, d.files) } : {}), ...(a.built_by ? { builtBy: a.built_by } : {}) } : undefined;
    } catch (e) {
      const why = whyOf(e);
      facts.unreachable = { why, message: why === 'no-integration' ? `the Home Studio integration at ${t.url} has no Studio draft (not set up, or older than its Studio)` : (e as Error).message };
    }
  }
  return { house: paths.house, ...haStatusOf(facts) };
}

const sameFiles = (a: FileList, b: FileList): boolean => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every((p) => a[p]!.sha256 === b[p]?.sha256); };

const two = (n: number) => String(n).padStart(2, '0');
/** The computer's own time, to the minute. */
export function clock(at: string | null): string {
  if (!at) return 'time not known   ';
  const d = new Date(at);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function haStatusText(s: HaStatus & { house: string }): string {
  const L = [`${haStateWords(s)}.`];
  const row = (what: string, at: string | null, more: string) => L.push(`  ${what.padEnd(14)} ${clock(at)}  ${more}`.trimEnd());
  row('this computer', s.computer.at, s.computer.changed === null ? '' : s.computer.changed ? 'changed since the last sync' : 'as at the last sync');
  if (s.draft) {
    const d = s.draft;
    if (d.source === 'none') L.push('  draft          none, and nothing is published');
    else if (d.source === 'published') L.push('  draft          none saved: the panel opens the published house');
    else row('draft', d.at, [`revision ${d.revision}`, d.sameAsComputer ? 'the same as this computer' : d.changed === null ? 'not the same as this computer' : d.changed ? 'changed since the last sync' : 'as at the last sync'].join(', '));
    const p = s.published;
    if (p.state === 'none') L.push('  published      nothing');
    else if (!p.version) L.push('  published      not known');
    else row('published', p.at, [`version ${p.version}`, { same: d.source === 'draft' ? 'the same as the draft' : '', older: 'older than the draft', differs: 'not the same as the draft', unknown: 'not known if it is the draft', none: '' }[p.state], p.builtBy ? `built by Home Studio ${versionText(p.builtBy)}` : ''].filter(Boolean).join(', '));
  }
  if (s.files) L.push(...filesText(s.files.list, s.files.counts));
  if (s.lastSync) row('last sync', s.lastSync.at, `revision ${s.lastSync.revision}${s.state === 'other-instance' ? `, with ${s.lastSync.url}` : s.url && s.lastSync.url !== s.url && !s.other ? `, the same Home Assistant, then at ${s.lastSync.url}` : ''}`);
  L.push(`  Home Assistant ${s.url ?? 'none is set up'}${s.name ? ` (${s.name})` : ''}`);
  if (s.unreachable) L.push(`  ${s.unreachable.message}`);
  const house = JSON.stringify(s.house), DO: Record<Step, string> = {
    push: `send it: home-studio ha draft ${house} push`, pull: `fetch it: home-studio ha draft ${house} pull`,
    merge: `combine them: home-studio ha draft ${house} merge`, publish: `publish it: home-studio publish ${house} plan --target ha`,
  };
  if (s.next) L.push(`Next, ${DO[s.next]}`);
  else if (s.state === 'both-changed') L.push('The text of the last sync is not kept, so they cannot be combined: choose one side with ha draft pull --force or push --force.');
  else if (s.state === 'other-instance') L.push('If this is the one that is meant, choose a side: ha draft push --this-instance sends this house, pull --this-instance takes the house Home Assistant has. Where the other side would be replaced they need --force too.');
  else if (s.state === 'never-sent') L.push('Choose a side: ha draft pull --force takes the house Home Assistant has, push --force sends this one.');
  return L.join('\n');
}

export async function runHaStatus(argv: string[], o: { target?: HaTarget; log?: (s: string) => void; err?: (s: string) => void } = {}): Promise<number> {
  const log = o.log ?? console.log, err = o.err ?? console.error;
  if (argv.includes('--help') || argv.includes('-h')) { log(haStatusHelp); return 0; }
  const pos = argv.filter((a) => !a.startsWith('-')), bad = argv.find((a) => a.startsWith('-') && a !== '--json');
  if (bad || pos.length !== 1) { err(bad ? `ha status: unknown option ${bad}\n${haStatusHelp}` : haStatusHelp); return 2; }
  try {
    const s = await haStatus(pos[0]!, { ...o, note: true });
    log(argv.includes('--json') ? JSON.stringify(s, null, 2) : haStatusText(s));
    return s.state === 'not-reachable' ? 1 : 0;
  } catch (e) {
    err(`ha status: ${(e as Error).message}`);
    return e instanceof DraftError ? e.status : 1;
  }
}
