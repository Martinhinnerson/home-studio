// home-studio publish <house.yaml> plan|apply|rollback|status --target dir:<path> (E7, #245)
import { existsSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { publicView, mergePublic } from '../core/inventory.ts';
import { parseRecords } from '../core/records.ts';
import { build, writeHouseGlb } from '../build.ts';
import { HouseDocument, loadHouse } from '../core/index.ts';
import { drift, driftSummary } from '../core/drift.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { planHash, planPreviewHtml, planText, sha256, type BuildManifest } from '../core/publish-plan.ts';
import { houseFileNames } from '../core/ha-files.ts';
import { withoutViewPhotos } from '../core/view-photo-text.ts';
import { builtBy } from '../io/built-by.ts';
import { referencedFiles } from '../io/project-deps.ts';
import { exportReader, isPrivatePath, openProject, privateMatch } from '../io/project.ts';
import { otherInstanceOf } from './ha-draft.ts';
import { applyPlan, makePlan, PublishError, rollback, status, twinBindings, type Draft } from '../io/publish-flow.ts';
import { isHaTarget, parseTarget } from '../io/publish-target.ts';
import { VIEWER_API } from '../viewer/contract.ts';
import { version as VIEWER_VERSION } from '../viewer/index.ts';
import { haExtraFiles } from '../export/ha-files.ts';
import { exceptRooms } from '../core/derived-entities.ts';
import { fileURLToPath } from 'node:url';
import { autoSnapshot } from '../io/snapshots.ts';

const LIBRARY = resolve(dirname(fileURLToPath(import.meta.url)), '../../library');
const fileReader = (dir: string) => async (p: string) => new Uint8Array(await readFile(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : resolve(dir, p)));

const HELP = `usage:
  home-studio publish <house.yaml> plan     --target T [--viewer house-viewer.js] [--preview plan.html] [--json]
  home-studio publish <house.yaml> apply    --target T --approve <plan hash> [--viewer F] [--keep N] [--this-instance]
  home-studio publish <house.yaml> rollback --target T [--this-instance]
  home-studio publish <house.yaml> status   --target T [--snapshot f.json]   (with a snapshot: drift summary)
T is dir:<path> (versions go to <path>/versions/<id>/, <path>/active.json points at the live one) or ha: the Home
Assistant saved in the editor's settings (or HA_URL and HA_TOKEN), through the Home Studio integration's Publish, as
its sidebar panel does; it keeps the versions, the viewer comes with it (no --viewer, no --keep), and the plan checks
the bound entities against Home Assistant's states.
The pictures, models and heights file that the house names are kept there with the version, for administrators only (at
most 60 MB a file, 300 MB and 300 files in all; it needs a Home Studio integration that keeps files). plan builds the draft in memory and compares it with what the
target serves; it writes nothing (except --preview). apply refuses without the exact hash the plan printed.
When the house was last sent to or fetched from another Home Assistant, or it cannot be told if this is the same one, plan
says so and apply and rollback stop (exit 3) until --this-instance says that this one is meant. Ask the owner first.`;

/** Oldest viewer that reads this twin: 1.2 terrain, 1.3 floor build-up, else 1.0. */
export function requiredViewer(twin: Record<string, unknown>): string {
  const floors = Object.values((twin.floors ?? {}) as Record<string, Record<string, unknown>>);
  if (floors.some((f) => f && f.buildup)) return '1.3.0';
  if ((twin.site as Record<string, unknown> | undefined)?.terrain) return '1.2.0';
  return '1.0.0';
}

export async function makeDraft(housePath: string, opts: { viewer?: string; at?: string } = {}): Promise<Draft> {
  const file = resolve(housePath), base = dirname(file);
  const text = await readFile(file, 'utf8');
  const { house, problems } = loadHouse(text, { dir: base, lenient: true });
  if (problems.length) throw new Error(`${file}: house has problems; run check`);
  // the build time inside house.glb and twin.json is the house file's own time, not the clock, so two drafts of an
  // unchanged house have the same bytes and version; the publish time stays in the manifest's `at`.
  const project = openProject(file);
  const r = await build(house, { readFile: exportReader(file, fileReader(base)), register: null, now: (await stat(file)).mtime });
  // the public subset of the inventory records (#391): name, category, model, maker, size, manuals, installed; never the private fields
  if (existsSync(project.paths.records)) {
    const view = publicView(parseRecords(await readFile(project.paths.records, 'utf8')).records, HouseDocument.parse(text).raw());
    if (Object.keys(view).length) { mergePublic(r.nodes as any, view); (r.twin as any).records = view; }
  }
  const files = new Map<string, Uint8Array>();
  files.set('house.glb', writeHouseGlb(r));
  files.set('twin.json', new TextEncoder().encode(JSON.stringify(r.twin, null, 1)));
  const missing: string[] = [], skipped: string[] = [], own = new Set(houseFileNames(HouseDocument.parse(text).raw())), houseFiles = new Map<string, Uint8Array>();
  for (const d of referencedFiles(HouseDocument.parse(text).raw())) {
    const f = join(base, d.path);
    if (!d.safe || isPrivatePath(project, f)) { if (!skipped.includes(d.path)) skipped.push(d.path); continue; }   // private, outside or a link out (#398)
    // a folder project's references start with assets/; the draft keeps one assets/ level (Q4)
    const to = `assets/${project.kind === 'folder' ? d.path.replace(/^assets\//, '') : d.path}`;
    if (!existsSync(f)) { missing.push(d.path); continue; }
    files.set(to, new Uint8Array(await readFile(f)));
    if (own.has(d.path)) houseFiles.set(d.path, files.get(to)!);
  }
  // building.json, derived-entities.json and sun.json (shared with the panel's Publish, #490); computed at the house
  // file's time (not the clock) for the same reason
  const extras = await haExtraFiles(house, HouseDocument.parse(text).raw(), { building: r.building, now: (await stat(file)).mtime.toISOString(), readFile: exportReader(file, fileReader(base)) });
  for (const u of extras.unresolved) console.warn(`ha_entities.sun: ${u} names no outer window or terrace; left out`);
  for (const u of exceptRooms(house).unmatched) console.warn(`ha_entities.except_rooms: ${u} names no room`);
  if (extras.sunUnavailable) console.warn(`sun table unavailable: ${extras.sunUnavailable}`);
  for (const [name, bytes] of extras.files) files.set(name, bytes);
  if (opts.viewer) files.set('house-viewer.js', new Uint8Array(await readFile(resolve(opts.viewer))));
  const twin = r.twin as unknown as Record<string, unknown>;
  const list = [...files].sort(([a], [b]) => a.localeCompare(b)).map(([path, b]) => ({ path, size: b.length, sha256: sha256(b) }));
  const buildId = (twin.build as { id: string }).id;
  const bindings = twinBindings(twin);   // every entity id the twin refers to (#378; was lamps and devices only)
  const manifest: BuildManifest = {
    format: 'home-studio-publish', buildId, at: opts.at ?? new Date().toISOString(), files: list, bindings,
    version: `${buildId}-${sha256(JSON.stringify(list)).slice(0, 6)}`,
    requires: { apiVersion: VIEWER_API, version: requiredViewer(twin) },
    ...(opts.viewer ? { viewer: { apiVersion: VIEWER_API, version: VIEWER_VERSION } } : {}),
    ...(missing.length ? { missing } : {}),
  };
  return { manifest, files, houseText: withoutViewPhotos(text), houseFiles, ...(skipped.length ? { skipped } : {}) };
}

export async function runPublish(argv: string[]): Promise<number> {
  const opt: Record<string, string | true> = {}, pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json' || a === '--no-snapshot' || a === '--this-instance') opt[a.slice(2)] = true;
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i];
    else pos.push(a);
  }
  if (pos.length < 2 || opt.help !== undefined || !opt.target) { console.log(HELP); return pos.length < 2 && !opt.target ? 1 : 1; }
  const [house, sub] = pos;
  try {
    const t = parseTarget(String(opt.target));
    if (sub === 'status') {
      const s = await status(t);
      let ds: ReturnType<typeof driftSummary> | undefined;
      if (typeof opt.snapshot === 'string') {   // K12: HA and model drift against the deployed build
        const file = resolve(house), text = await readFile(file, 'utf8'), l = loadHouse(text, { dir: dirname(file), lenient: true });
        ds = driftSummary(drift({ model: modelFromHouse(l.house, l.document.raw(), sha256(text)), snapshot: JSON.parse(await readFile(resolve(opt.snapshot), 'utf8')), draft: (await makeDraft(file)).manifest, deployed: s.manifest }));
      }
      console.log(opt.json ? JSON.stringify({ ...s, ...(ds ? { drift: ds } : {}) }, null, 2) : `active: ${s.active ? `${s.active.version} (previous ${s.active.previous ?? 'none'}, at ${s.active.at})` : 'nothing'}\nversions: ${s.versions.join(', ') || 'none'}${ds ? `\ndrift: ${ds.text}` : ''}`);
      return 0;
    }
    const other = isHaTarget(t) && ['plan', 'apply', 'rollback'].includes(sub) ? await otherInstanceOf(resolve(house), t) : undefined;
    if (other && sub === 'plan') console.warn(`warning: ${other.words}. To publish here, apply needs --this-instance`);
    else if (other && !opt['this-instance']) throw new PublishError(`${other.words}. Nothing was published. If this is the one that is meant, add --this-instance`);
    if (sub === 'rollback') {
      const r = await rollback(t);
      console.log(`rolled back ${r.from} -> ${r.to}`);
      return 0;
    }
    const draft = await makeDraft(house, { viewer: opt.viewer as string | undefined });
    const project = openProject(resolve(house)), base = dirname(resolve(house));
    for (const p of draft.skipped ?? []) {
      const why = privateMatch(project, resolve(base, p));
      console.warn(why === 'outside' ? `left out of the draft: ${p} is outside the project folder; move it into ${project.kind === 'folder' ? 'assets/' : "the house's folder"}`
        : `left out of the draft (${why ? `private, ${why}` : 'unsafe path'}): ${p}`);
    }
    if (sub === 'plan') {
      const plan = await makePlan(t, draft);
      if (opt.preview) await writeFile(resolve(String(opt.preview)), planPreviewHtml(plan));
      console.log(opt.json ? JSON.stringify({ ...plan, hash: planHash(plan) }, null, 2) : planText(plan));
      return plan.blocked ? 3 : 0;
    }
    if (sub === 'apply') {
      const snap = opt.approve && !opt['no-snapshot'] ? autoSnapshot(house, 'before-publish') : {};   // only a real apply; --no-snapshot for tests
      if (snap.error) console.warn(`snapshot before publish failed: ${snap.error}`);
      const r = await applyPlan(t, draft, typeof opt.approve === 'string' ? opt.approve : undefined, { keep: opt.keep ? Number(opt.keep) : undefined, builtBy: builtBy('cli') });
      console.log(`published ${r.version}: ${r.uploaded} uploaded, ${r.resumed} resumed${r.pruned.length ? `, pruned ${r.pruned.join(', ')}` : ''}`);
      return 0;
    }
    console.log(HELP);
    return 1;
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    return e instanceof PublishError ? 3 : 1;
  }
}
