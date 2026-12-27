// Where the editor's time goes, for the main actions on any house: `bun run perf <house folder | house.yaml | example>`
// (docs/performance.md). Opens the house in headless Chrome, as the editor serves it, and for each action prints how
// long the handler held the page (sync), when the change was first drawn (seen: the plan, or in 3D the model), how
// long until everything was there and at rest (done), the longest task that
// blocked input, and the time by stage (src/app/perf.ts). Options: --view plan|floor (default both), --floor <id>,
// --app <checkout> (the editor of another checkout, to compare), --json <file>, --profile <folder> (a CPU profile of the page per action, for Chrome's DevTools), --only <words>, --open (only the opening, stage by stage),
// --dev (as `bun run dev` serves it: with the house's alternatives and versions), --synthetic (the made-up large house
// of test/perf-house.ts in place of a house).
// Every run also prints how the house opened: what was seen when, the stages, long tasks and files.
// Times are from one run on this machine under whatever else runs: compare runs taken in the same minutes, and
// prefer the counts. Nothing is written to the house.
import { existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadavg, tmpdir } from 'node:os';


const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf('--' + name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const views = opt('view')?.split(',') ?? ['plan', 'floor'];
const wantFloor = opt('floor'), jsonOut = opt('json'), profileDir = opt('profile'), only = opt('only')?.split(',');
const runs = Number(opt('runs') ?? 1);
const openOnly = args.includes('--open');
if (openOnly) args.splice(args.indexOf('--open'), 1);
// --app <checkout>: measure the editor of another checkout (an older commit in a worktree) with this script; it has
// no stages to print unless it has src/app/perf.ts
const app = resolve(opt('app') ?? join(import.meta.dir, '..'));
const { chromium, deadline, serveEditor, stepTimeout } = await import(join(app, 'test/browser/guard.ts')) as typeof import('../test/browser/guard.ts');
const { houseFolders } = await import(join(app, 'src/app/server.ts')) as typeof import('../src/app/server.ts');
const flag = (name: string) => { const i = args.indexOf('--' + name); if (i >= 0) args.splice(i, 1); return i >= 0; };
// --dev: served as `bun run dev` serves it (alternatives, versions, the agent's API); --synthetic: the made-up large house
const dev = flag('dev'), synthetic = flag('synthetic');
let target = args[0];
if (synthetic) {
  const { perfHouse } = await import('../test/perf-house.ts');
  target = join(mkdtempSync(join(tmpdir(), 'perf-house-')), 'house.yaml');
  writeFileSync(target, perfHouse());
}
if (!target) { console.error('usage: bun run perf <house folder | house.yaml | example name | --synthetic> [--dev] [--view plan,floor] [--floor id] [--open] [--only delete,drag] [--runs n] [--json file] [--profile folder]'); process.exit(2); }
deadline(Number(process.env.TEST_DEADLINE_MS ?? 300000));
stepTimeout(60000);

let name = target, houses = houseFolders();
if (existsSync(target)) {
  const p = resolve(target), dir = statSync(p).isDirectory() ? p : dirname(p);
  if (!existsSync(join(dir, 'house.yaml'))) { console.error(`${dir} has no house.yaml`); process.exit(2); }
  name = 'perf-house';
  houses = new Map([[name, dir]]);
} else if (!houses.has(target)) { console.error(`no such house or example: ${target}`); process.exit(2); }

const server = serveEditor(() => houses, 0, dev);
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
type Row = { view: string; action: string; sync: number; seen?: number; done: number; longest: number; stages: Record<string, number>; counts: Record<string, number>; note?: string };
const rows: Row[] = [];

/** Runs in the page: the measuring around one action. */
const HARNESS = () => {
  const w = window as any, P = w.studio.perf ?? { reset() {}, read: () => ({ ms: {}, count: {} }), note() {} };
  const frame = () => new Promise<number>((r) => requestAnimationFrame(() => r(performance.now())));
  const idle = () => { const ed = w.studio.ed; return ed.ready && !ed.building && !ed.liveFrame && !ed.liveNext && !ed.rebuildTimer; };
  const long: number[] = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push(e.duration); }).observe({ entryTypes: ['longtask'] }); } catch { /* none */ }
  w.__settle = async () => { for (let i = 0; i < 3; ) { await frame(); i = idle() ? i + 1 : 0; } };
  /** `act` (source of a function of studio) is run; done when `until` (default: the model is built) holds in a frame. */
  w.__measure = async (act: string, until?: string) => {
    await w.__settle();
    const run = new Function('s', `return (${act})(s)`), ok = until ? new Function('s', `return (${until})(s)`) : null;
    long.length = 0; P.reset();
    // seen: the first frame in which what is drawn is another house than before (the plan follows it at once; in 3D
    // it is the model's). Raw data, so it reads the same in an older checkout.
    const ed = w.studio.ed, shown = () => (ed.vp.drafting ? ed.drawnHouse : ed.house), was = shown(), text = ed.doc?.toString();
    const t0 = performance.now();
    const note = await run(w.studio);
    const sync = performance.now() - t0;
    let done = 0, seen = 0;
    for (let i = 0; i < 2000; i++) {
      const t = await frame();
      if (!seen && ed.doc?.toString() !== text && shown() !== was) seen = t - t0;
      if (ok ? ok(w.studio) : idle()) { done = t - t0; break; }
    }
    await frame();
    const got = P.read();
    await new Promise((r) => setTimeout(r, 60));          // long tasks are reported late
    return { sync, seen, done, longest: Math.max(0, ...long), stages: got.ms, counts: got.count, note: typeof note === 'string' ? note : undefined };
  };
};

/** Before the page's own scripts: long tasks, and the frames in which the plan or the model is first there. */
const WATCH = () => {
  const w = window as any, seen: Record<string, number> = {}, long: { at: number; ms: number }[] = [];
  w.__open = { seen, long };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push({ at: e.startTime, ms: e.duration }); }).observe({ type: 'longtask', buffered: true }); } catch { /* none */ }
  const look = () => {
    const now = performance.now(), vp = w.studio?.vp;
    if (document.querySelector('#toolbar')) seen['the page itself'] ??= now;
    if (vp) seen['the editor'] ??= now;
    if (vp?.drafting && vp.drawn.childElementCount) seen['the plan'] ??= now;
    if (vp && !vp.drafting && vp.model.children.length) seen['the model'] ??= now;
    if (now < 120000) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};
type Opening = { view: string; seen: Record<string, number>; marks: Record<string, number>; stages: Record<string, number>; counts: Record<string, number>; long: { at: number; ms: number }[]; files: { path: string; from: number; to: number; bytes: number }[]; rest: number };
const openings: Opening[] = [];
/** In the page, once the house is built: waits until nothing is fetched and no long task has run for 0.8 s. */
const OPENING = async (view: string): Promise<Opening> => {
  const w = window as any, files = () => performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  const last = () => Math.max(0, ...files().map((f) => f.responseEnd), ...w.__open.long.map((l: any) => l.at + l.ms));
  while (performance.now() - last() < 800) await new Promise((r) => setTimeout(r, 100));
  const read = w.studio.perf?.read() ?? {};
  return { view, seen: { ...w.__open.seen }, marks: read.marks ?? {}, stages: read.ms ?? {}, counts: read.count ?? {}, long: [...w.__open.long], rest: last(),
    files: files().map((f) => ({ path: f.name.replace(location.origin, '').split('?')[0]!, from: f.startTime, to: f.responseEnd, bytes: f.decodedBodySize })) };
};

try {
  for (const view of views) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en' });
    const page = await context.newPage();
    await page.addInitScript(WATCH);
    page.on('pageerror', (e) => console.error('page error:', e.message, (e.stack ?? '').split('\n').slice(1, 4).join(' ')));
    const cdp = profileDir ? await context.newCDPSession(page) : null;
    if (cdp) { mkdirSync(profileDir!, { recursive: true }); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); }
    if (cdp) await cdp.send('Profiler.start');
    const t0 = Date.now();
    await page.goto(`${server.url}?example=${encodeURIComponent(name)}&view=${view}${wantFloor ? `&floor=${wantFloor}` : ''}`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building, undefined, { timeout: 120000 });
    const opened = Date.now() - t0;
    openings.push(await page.evaluate(OPENING, view));
    if (cdp) writeFileSync(join(profileDir!, `${view}-open.cpuprofile`), JSON.stringify((await cdp.send('Profiler.stop')).profile));
    await page.evaluate(HARNESS);
    const first = await page.evaluate(() => { const b = (window as any).studio.ed.lastBuild; return { build: b.ms, show: b.show }; });
    rows.push({ view, action: 'open the house', sync: 0, done: opened, longest: 0, stages: { build: first.build, show: first.show }, counts: {} });
    if (openOnly) { await context.close(); continue; }
    const measure = async (action: string, act: string, until?: string) => {
      if (only && !only.some((o) => action.includes(o))) return;
      let best: Row | null = null;
      for (let i = 0; i < runs; i++) {
        if (cdp) await cdp.send('Profiler.start');
        const r = await page.evaluate(([a, u]) => (window as any).__measure(a, u), [act, until] as const);
        if (cdp) writeFileSync(join(profileDir!, `${view}-${action.replace(/\W+/g, '-')}.cpuprofile`), JSON.stringify((await cdp.send('Profiler.stop')).profile));
        if (!best || r.done < best.done) best = { view, action, ...r };
        if (i + 1 < runs && /^(delete|move|undo|redo)/.test(action)) break;      // these change the house: once
      }
      rows.push(best!);
    };
    // what there is to act on, on the floor shown
    const has = await page.evaluate(() => {
      const { ed } = (window as any).studio, raw = ed.raw, fi = ed.floorIndex, f = raw.floors[fi] ?? {};
      const walls: any[] = f.walls ?? [];
      // an inner wall first: deleting it leaves the outline alone, as in the reports
      const wi = Math.max(0, walls.findIndex((x) => !x.outer && !(x.openings ?? []).length));
      const feats: any[] = raw.site?.features ?? [];
      const deck = feats.findIndex((x) => x.type === 'deck' && Array.isArray(x.points));
      const item = ['furniture', 'devices'].flatMap((k) => (f[k] ?? []).map((x: any, i: number) => ({ path: [k, i], x }))).find((q: any) => Array.isArray(q.x.at) && (q.x.id || q.x.uid));
      const room = (f.rooms ?? []).findIndex((r: any) => r.rects || r.points);
      return { floor: f.id, floors: raw.floors.length, wall: walls.length ? `${f.id}.walls[${wi}]` : null, deck, feature: deck >= 0 ? deck : feats.findIndex((x) => Array.isArray(x.points)),
        item: item ? { path: ['floors', fi, ...item.path], at: item.x.at } : null, room: room >= 0 ? `${f.id}.rooms[${room}]` : null, fi };
    });
    const sel = (src: string) => `(s) => { s.ed.select(s.ed.selectionFrom({ src: ${JSON.stringify(src)} })); }`;
    if (has.wall) {
      await measure('select a wall', sel(has.wall), '() => true');
      await measure('select nothing', '(s) => { s.ed.select(null); }', '() => true');
      // a drag: 12 steps, each waited for (what one frame of the drag costs), then the release
      const drag = (label: string, step: string, commit: string) => measure(label, `async (s) => {
        const ed = s.ed, frame = () => new Promise((r) => requestAnimationFrame(r)); let worst = 0, sum = 0; const n = 12;
        for (let k = 1; k <= n; k++) {
          const t = performance.now(); let seen = false; const on = () => { seen = true; }; ed.onLive.add(on);
          ed.live({ key: 'perf' + k, apply: (doc) => { ${step} } });
          for (let i = 0; i < 600 && !(seen && !ed.liveNext && !ed.liveFrame && (ed.vp.drafting || !ed.building)); i++) await frame();
          ed.onLive.delete(on);
          const dt = performance.now() - t; worst = Math.max(worst, dt); sum += dt;
        }
        const t1 = performance.now();
        ed.edit((doc) => { const k = 12; ${commit} });
        s.perf?.note('release', performance.now() - t1);
        return 'a step ' + Math.round(sum / n) + ' ms, worst ' + Math.round(worst) + ' ms';
      }`);
      const wallStep = `const w = doc.get(doc.pathOf(${JSON.stringify(has.wall)})); const d = k * 0.02; doc.setWallLine(${JSON.stringify(has.wall)}, [w.from[0] + d, w.from[1] + d], [w.to[0] + d, w.to[1] + d]);`;
      await drag('move a wall (12 steps, release)', wallStep, wallStep);
      await measure('undo', '(s) => { s.ed.undo(); }');
      if (has.item) {
        const step = `doc.set(${JSON.stringify([...has.item.path, 'at'])}, [${has.item.at[0]} + k * 0.03, ${has.item.at[1]}${has.item.at.length > 2 ? ', ' + has.item.at[2] : ''}]);`;
        await drag('move a piece of furniture (12 steps, release)', step, step);
        await measure('undo', '(s) => { s.ed.undo(); }');
      }
      if (has.feature >= 0) {
        const path = JSON.stringify(['site', 'features', has.feature, 'points']);
        const step = `const p = doc.get(${path}); doc.set(${path}, p.map((q) => [q[0] + k * 0.05, q[1], ...q.slice(2)]));`;
        await drag(`move a ${has.deck >= 0 ? 'deck' : 'garden feature'} (12 steps, release)`, step, `const p = doc.get(${path}); doc.set(${path}, p.map((q) => [Math.round((q[0] + 0.6) * 1000) / 1000, q[1], ...q.slice(2)]));`);
        await measure('undo', '(s) => { s.ed.undo(); }');
      }
      await measure('delete a wall (Delete key)', `async (s) => { s.ed.select(s.ed.selectionFrom({ src: ${JSON.stringify(has.wall)} })); await new Promise((r) => requestAnimationFrame(r)); const n = s.ed.history.undoStack.length; document.activeElement?.blur?.(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', bubbles: true, cancelable: true })); return s.ed.history.undoStack.length > n ? '' : 'NOT DELETED'; }`);
      await measure('undo', '(s) => { s.ed.undo(); }');
      await measure('redo', '(s) => { s.ed.redo(); }');
      await measure('undo', '(s) => { s.ed.undo(); }');
      await measure('type a wall thickness', `(s) => { s.ed.edit((doc) => { const p = [...doc.pathOf(${JSON.stringify(has.wall)}), 'thickness']; doc.set(p, (Number(doc.get(p)) || 0.1) + 0.01); }); }`);
      await measure('undo', '(s) => { s.ed.undo(); }');
    }
    if (has.room) {
      await measure('paint a room floor', `(s) => { s.ed.edit((doc) => { const p = [...doc.pathOf(${JSON.stringify(has.room)}), 'floor']; doc.set(p, doc.get(p) === 'tile' ? 'wood_floor' : 'tile'); }); }`);
      await measure('undo', '(s) => { s.ed.undo(); }');
    }
    if (has.floors > 1) {
      await measure('switch floor', `(s) => { s.setFloor((s.ed.vp.floor + 1) % ${has.floors}); }`);
      await measure('switch floor back', `(s) => { s.setFloor(${has.fi}); }`);
    }
    await measure('switch to site level', '(s) => { s.setSite(); }');
    await measure('switch floor back', `(s) => { s.setFloor(${has.fi}); }`);
    await measure('switch view', `(s) => { s.setView(s.vp.mode === 'plan' ? 'floor' : 'plan'); }`);
    await measure('switch view back', `(s) => { s.setView(${JSON.stringify(view)}); }`);
    for (const [what, css] of [['the Properties tab', '#panel-tabs [data-tab=properties]'], ['the House tab', '#panel-tabs [data-tab=house]'], ['Show', '#show-button'], ['Search', '#find-button'], ['Studies', '#studies-button, [data-open=studies]']]) {
      await measure(`open ${what}`, `(s) => { const b = document.querySelector(${JSON.stringify(css)}); if (!b) return 'not found'; b.click(); }`, '() => true');
      if (what === 'Show' || what === 'Search') await page.keyboard.press('Escape');
    }
    if (view === 'floor') {
      // orbit: 30 frames, the camera turned a little each; the time between frames
      const orbit = `async (s) => { const c = s.vp.controls, cam = s.vp.camera; const frame = () => new Promise((r) => requestAnimationFrame(() => r(performance.now()))); let last = await frame(), worst = 0, sum = 0; const n = 30;
        for (let i = 0; i < n; i++) { const t = c.target, dx = cam.position.x - t.x, dz = cam.position.z - t.z, a = 0.03; cam.position.x = t.x + dx * Math.cos(a) - dz * Math.sin(a); cam.position.z = t.z + dx * Math.sin(a) + dz * Math.cos(a); c.update(); s.vp.invalidate?.(); s.vp.render?.(); const now = await frame(); worst = Math.max(worst, now - last); sum += now - last; last = now; }
        return 'a frame ' + (sum / n).toFixed(1) + ' ms, worst ' + Math.round(worst) + ' ms'; }`;
      await measure('orbit (30 frames)', orbit, '() => true');
    }
    await context.close();
  }
} finally {
  await browser.close();
  server.stop(true);
}

const ms = (n: number) => (n >= 100 ? String(Math.round(n)) : n.toFixed(1));
for (const o of openings) {
  const list = (r: Record<string, number>, min = 0) => Object.entries(r).filter(([, v]) => v >= min).sort((a, b) => a[1] - b[1]).map(([k, v]) => `${k} ${ms(v)}`).join(', ');
  console.log(`\nopening, ${o.view}; ms since the page was asked for`);
  console.log(`  seen:   ${list(o.seen)}, at rest ${ms(o.rest)}`);
  console.log(`  moments: ${list(o.marks)}`);
  console.log(`  stages (how long, not when): ${Object.entries(o.stages).filter(([, v]) => v >= 0.5).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${ms(v)}`).join(', ')}`);
  console.log(`  counts: ${Object.entries(o.counts).map(([k, v]) => `${k}×${v}`).join(' ')}`);
  console.log(`  long tasks: ${o.long.map((l) => `${ms(l.ms)} at ${Math.round(l.at)}`).join(', ')}`);
  const by = (f: Opening['files']) => `${f.length} files, ${(f.reduce((n, x) => n + x.bytes, 0) / 1048576).toFixed(2)} MB`;
  const code = o.files.filter((f) => /\.(js|css)$/.test(f.path)), models = o.files.filter((f) => f.path.startsWith('/library/') || /\.glb$/.test(f.path));
  console.log(`  fetched: ${by(o.files)}; code ${by(code)}, there at ${ms(Math.max(0, ...code.map((f) => f.to)))}; models ${by(models)}${models.length ? `, ${ms(Math.min(...models.map((f) => f.from)))} to ${ms(Math.max(...models.map((f) => f.to)))}` : ''}`);
  for (const f of o.files.filter((x) => !models.includes(x))) console.log(`    ${f.path} ${ms(f.from)}-${ms(f.to)} ${Math.round(f.bytes / 1024)} kB`);
}
console.log(`\nload average ${loadavg().map((x) => x.toFixed(1)).join(' ')}; times in ms`);
console.log(['view', 'action', 'sync', 'seen', 'done', 'longest task', 'stages (ms) and counts'].join(' | '));
for (const r of rows) {
  const stages = Object.entries(r.stages).filter(([, v]) => v >= 0.5).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${ms(v)}`).join(', ');
  const counts = Object.entries(r.counts).map(([k, v]) => `${k}×${v}`).join(' ');
  console.log([r.view, r.action, ms(r.sync), r.seen ? ms(r.seen) : '', ms(r.done), ms(r.longest), [stages, counts, r.note].filter(Boolean).join(' · ')].join(' | '));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ at: new Date().toISOString(), load: loadavg(), rows, openings }, null, 1));
