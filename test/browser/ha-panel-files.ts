// The house's pictures and models in the editor inside Home Assistant (#813), and which editor built what is published
// (#814): a house with a plan picture and a model of its own opens with both, each read once; a picture added there goes
// along with Save; a failed upload and a stale save lose nothing; Publish builds with the files; another house over it
// leaves the earlier files out; a file that does not come is said; an older integration says so before a picture is
// picked. The built editor in the panel's iframe and a stand-in, all in memory, for Home Assistant's side as
// docs/ha-connection.md has it. bun test/browser/ha-panel-files.ts (installed Chrome or CHROME_PATH; SHOTS: a folder for
// screenshots). Never a real Home Assistant.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { sensorHouse } from '../ha-files-fixture.ts';
import { glb } from './glb-fixture.ts';
import { chromium, deadline, track, type Page } from './guard.ts';

deadline(300_000);
const root = join(import.meta.dir, '../..'), shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const out = mkdtempSync(join(tmpdir(), 'hs-hafiles-'));
track(() => rmSync(out, { recursive: true, force: true }));
const built = Bun.spawnSync([process.execPath, 'build', 'src/app/index.html', 'src/app/build-worker.ts', 'src/ha/panel-host.ts', '--outdir', join(out, 'studio'),
  '--target', 'browser', '--splitting', '--entry-naming', '[name].[ext]'], { cwd: root });
assert.equal(built.exitCode, 0, built.stderr.toString());

/** A plain picture in one colour with a darker frame. */
function png(w: number, h: number, [r, g, b]: number[]): Uint8Array {
  const crc = (d: Uint8Array) => { let c = ~0; for (const x of d) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const chunk = (type: string, data: Uint8Array) => { const d = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(data.length); c.writeUInt32BE(crc(d)); return Buffer.concat([n, d, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = x < 6 || y < 6 || x >= w - 6 || y >= h - 6 ? 0.4 : 1, o = y * (w * 3 + 1) + 1 + x * 3;
    rows.set([r! * k, g! * k, b! * k], o);
  }
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const entry = (b: Uint8Array) => ({ sha256: sha(b), size: b.length });
const plan = png(400, 300, [250, 225, 150]), other = png(320, 200, [150, 200, 250]), chair = glb([0.8, 0.8, 1.2]), oak = glb([0.5, 0.6, 0.9]);
const HOUSE = sensorHouse({ entities: '' }).replace('    rooms:\n', `    underlay: {image: references/plan.png, at: [4, 2.5], width: 9, opacity: 0.6}
    furniture:
      - {type: import, model: models/chair.glb, at: [2, 2]}
    rooms:
`);

// --- Home Assistant's side, in memory -----------------------------------------------------------------------------------
type List = Record<string, { sha256: string; size: number }>;
interface Version { version: string; at: string; revision: number | null; by?: string; summary?: string; built_by?: unknown; files: Record<string, unknown>; yaml: string }
const COMMIT = 'a1b2c3d4e5'.repeat(4);
const editor = { version: '0.9', commit: COMMIT, at: '2026-12-28T08:00:00Z' };
const ha = {
  old: false,                  // an integration from before studio/info
  oldPanel: false,             // a panel page that does not know the file operations
  refusePut: '' as string,     // why an upload is refused
  stale: false,                // somebody else saves while the files are sent
  files: new Map<string, Uint8Array>(),
  draft: { text: HOUSE as string | null, revision: 1, files: {} as List },
  versions: [] as Version[], active: null as string | null,
  gets: [] as string[], puts: [] as string[], saves: [] as any[], fields: [] as Record<string, string>[], glb: new Uint8Array(),
  asked: [] as string[],
};
const no = (code: string, message: string, status = 400) => Response.json({ code, message }, { status });
function ws(m: any): Response {
  ha.asked.push(m.type);
  switch (m.type.replace('home_studio/studio/', '')) {
    case 'info': if (ha.old) break; return Response.json({ features: ['files', 'built_by'], editor, limits: { file: 62914560, total: 314572800, count: 300 }, keep: 3 });
    case 'files/have': if (ha.old) break; return Response.json({ missing: m.sha256.filter((h: string) => !ha.files.has(h)) });
    case 'draft': return Response.json({ text: ha.draft.text, revision: ha.draft.revision, saved_at: 'x', source: 'draft', ...(ha.old ? {} : { files: ha.draft.files }) });
    case 'save': {
      ha.saves.push(m);
      if (m.revision !== ha.draft.revision) return no('stale', 'The draft was saved elsewhere', 409);
      const files: List = m.files ?? ha.draft.files;
      const gone = Object.entries(files).filter(([, e]) => ha.files.get(e.sha256)?.length !== e.size);
      if (gone.length && !ha.old) return no('missing_files', `not here: ${gone.map(([p]) => p).join(', ')}`);
      ha.draft = { text: m.text, revision: ha.draft.revision + 1, files };
      return Response.json({ revision: ha.draft.revision, saved_at: 'x' });
    }
    case 'versions': return Response.json({ active: ha.active, previous: null, versions: ha.versions, ...(ha.old ? {} : { keep: 3 }) });
    case 'context': return Response.json({ text: null });
  }
  return no('unknown_command', 'Unknown command.');
}

const PANEL = (w: string, h: string) => `<!doctype html><title>panel</title><style>body{margin:0}</style><iframe id="f" src="/studio/index.html?host=ha" style="width:${w};height:${h};border:0;display:block"></iframe><script>
const f = document.getElementById('f');
addEventListener('message', async (e) => {
  const m = e.data;
  if (e.source !== f.contentWindow || m?.hs !== 'req') return;
  const say = (body) => e.source.postMessage({ hs: 'res', id: m.id, ...body }, location.origin);
  const old = document.cookie.includes('oldpanel');
  if (m.op === 'hello' || m.op === 'menu') return say({ ok: true, result: m.op === 'hello' ? { narrow: innerWidth < 870 } : null });
  if (m.op === 'features') return say({ ok: true, result: { features: old ? ['watch', 'service'] : ['watch', 'service', 'files'] } });
  let r;
  if (m.op === 'file-get' && !old) {
    r = await fetch('/panel/files/' + m.sha256);
    return r.ok ? say({ ok: true, result: { data: await r.arrayBuffer() } }) : say({ ok: false, error: { code: { 403: 'not_admin', 404: 'not_found' }[r.status] || 'file', message: 'the file request failed (' + r.status + ')' } });
  }
  if (m.op === 'file-put' && !old && !(m.data instanceof ArrayBuffer)) return say({ ok: false, error: { code: 'invalid', message: 'data must be an ArrayBuffer' } });
  if (m.op === 'file-put' && !old) r = await fetch('/panel/files/' + m.sha256, { method: 'PUT', body: m.data });
  else if (m.op === 'publish') {
    const form = new FormData();
    for (const [name, blob] of Object.entries(m.files)) form.append(name, blob, name);
    for (const [k, v] of Object.entries(m.fields)) form.append(k, v);
    r = await fetch('/panel/publish', { method: 'POST', body: form });
  } else if (m.op === 'ws') r = await fetch('/panel/ws', { method: 'POST', body: JSON.stringify(m.msg) });
  else return say({ ok: false, error: { code: 'unknown', message: 'unknown request ' + m.op } });
  const body = await r.json();
  say(r.ok ? { ok: true, result: body } : { ok: false, error: { code: body.code, message: body.message } });
});
</script>`;
const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/') return new Response(PANEL('100vw', '100vh'), { headers: { 'content-type': 'text/html', 'set-cookie': ha.oldPanel ? 'oldpanel=1' : 'oldpanel=; Max-Age=0' } });
    if (path === '/panel/ws') return ws(await req.json());
    if (path.startsWith('/panel/files/')) {
      const hash = path.slice('/panel/files/'.length);
      if (req.method === 'GET') { ha.gets.push(hash); const b = ha.files.get(hash); return b ? new Response(b as BodyInit) : new Response('', { status: 404 }); }
      const b = new Uint8Array(await req.arrayBuffer());
      if (ha.refusePut) return no('no_room', ha.refusePut, 507);
      if (sha(b) !== hash) return no('invalid', 'another file than its name says');
      ha.files.set(hash, b); ha.puts.push(hash);
      if (ha.stale) { ha.stale = false; ha.draft = { ...ha.draft, revision: ha.draft.revision + 1 }; }
      return Response.json({ sha256: hash, size: b.length });
    }
    if (path === '/panel/publish') {
      const form = await req.formData(), fields: Record<string, string> = {}, files: Record<string, unknown> = {};
      let yaml = '';
      for (const [k, v] of form as any) {
        if (typeof v === 'string') fields[k] = v; else { files[k] = {}; if (k === 'house.yaml') yaml = await v.text(); if (k === 'house.glb') ha.glb = new Uint8Array(await v.arrayBuffer()); }
      }
      ha.fields.push(fields);
      const version = `v${ha.versions.length + 1}`;
      ha.versions.unshift({ version, at: new Date().toISOString(), revision: Number(fields.revision), by: 'Anna', files, yaml, ...(fields.built_by ? { built_by: JSON.parse(fields.built_by) } : { built_by: null }) });
      ha.active = version;
      return Response.json({ version });
    }
    if (path.includes('..') || !path.startsWith('/studio/')) return new Response('not found', { status: 404 });
    if (path === '/studio/examples/index.json') return Response.json(['bungalow', 'small-villa']);
    if (path.startsWith('/studio/examples/') || path.startsWith('/studio/library/')) return new Response(Bun.file(join(root, path.slice('/studio/'.length))));
    const file = Bun.file(join(out, path));
    if (!(await file.exists())) return new Response('not found', { status: 404 });
    if (path === '/studio/index.html') return new Response((await file.text()).replace('</body>', '<script type="module" src="panel-host.js"></script></body>'), { headers: { 'content-type': 'text/html' } });
    return new Response(file);
  },
}));

/** A draft with its picture and model in Home Assistant, and nothing published. */
function fresh(): void {
  Object.assign(ha, { old: false, oldPanel: false, refusePut: '', stale: false, files: new Map([plan, chair].map((b) => [sha(b), b])), versions: [], active: null,
    draft: { text: HOUSE, revision: 1, files: { 'references/plan.png': entry(plan), 'models/chair.glb': entry(chair) } }, gets: [], puts: [], saves: [], fields: [], asked: [] });
}

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];
/** The panel opened anew, in a browser of its own. */
async function visit(o: { size?: [number, number]; lang?: string; dark?: boolean; plain?: boolean } = {}) {
  const [width, height] = o.size ?? [1280, 860];
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: o.dark ? 'dark' : 'light' });
  await context.addInitScript((lang) => localStorage.setItem('home-studio:language', lang), o.lang ?? 'en');
  // Home Assistant over plain http: the browser offers no crypto.subtle
  if (o.plain) await context.addInitScript(() => Object.defineProperty(crypto, 'subtle', { value: undefined }));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.port}/`);
  const frame = page.frameLocator('#f');
  await frame.locator('.ha-host-status', { hasText: /revision|version/ }).waitFor({ state: 'attached' });
  const inFrame = <T, A = undefined>(fn: (a: A) => T, a?: A) => page.frames().find((f) => f.url().includes('/studio/'))!.evaluate(fn as any, a as any) as Promise<Awaited<T>>;
  const until = (fn: () => unknown) => page.frames().find((f) => f.url().includes('/studio/'))!.waitForFunction(fn);
  const status = (words: string | RegExp) => frame.locator('.ha-host-status', { hasText: words }).waitFor({ state: 'attached' }).catch(async () => {
    throw new Error(`status ${words}: it says "${await frame.locator('.ha-host-status').textContent()}", toast "${await inFrame(() => document.querySelector('#toast')?.textContent ?? '')}"`);
  });
  const toast = (words: string | RegExp) => frame.locator('#toast', { hasText: words }).waitFor({ state: 'attached' });
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
  const save = () => inFrame(() => document.querySelector<HTMLElement>('#menu-save')!.click());
  const underlay = async () => {
    await inFrame(() => { const s = (window as any).studio; s.setView('plan'); });
    if (await frame.locator('#tools-more').isVisible()) await frame.locator('#tools-more').click();
    await frame.locator('[data-tool=underlay]').click();
  };
  const pick = async (page: Page, bytes: Uint8Array, name: string) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), frame.locator('[data-underlay=add]').click()]);
    await chooser.setFiles({ name, mimeType: 'image/png', buffer: Buffer.from(bytes) });
  };
  return { page, frame, inFrame, until, status, toast, shot, save, underlay, pick: (b: Uint8Array, n: string) => pick(page, b, n), close: () => context.close() };
}
const image = () => (window as any).studio.ed.raw.floors[0].underlay?.image as string;
const held = () => Object.keys((window as any).studio.ed.source.held ?? {});

try {
  // --- a house with a picture and a model opens with both ------------------------------------------------------------------
  fresh();
  let v = await visit({ plain: true });
  await v.until(() => (window as any).studio.ed.ready);
  assert.equal(await v.inFrame(() => (window as any).studio.ed.error || ''), '', 'the model is built');
  await v.underlay();
  await v.until(() => !!document.querySelector('#plan-paper .underlay-image'));
  assert.equal(await v.frame.locator('#missing-files').count(), 0);
  assert.deepEqual([...ha.gets].sort(), [sha(plan), sha(chair)].sort(), 'each read once');
  await v.shot('01-plan-picture-and-model');
  // the model in 3D and in Live
  await v.inFrame(() => { (window as any).studio.setView('floor'); });
  await v.page.waitForTimeout(500);
  await v.shot('01-model-3d');
  await v.frame.locator('#render-button').click();
  await v.until(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId(); });
  await v.shot('01-model-live');
  assert.equal(ha.gets.length, 2, 'Live reads nothing again');
  await v.inFrame(() => { (window as any).studio.render.leave(); });
  await v.frame.locator('#views [data-view=plan]').click();
  await v.underlay();

  // --- a picture added in the panel ----------------------------------------------------------------------------------------
  await v.pick(other, 'New plan.png');
  await v.until(() => (window as any).studio.ed.raw.floors[0].underlay.image === 'references/new-plan.png');
  await v.frame.locator('.underlay-note', { hasText: 'The picture goes to Home Assistant when you save.' }).waitFor();
  await v.shot('02-picture-added');
  // refused: said, nothing saved, nothing lost
  ha.refusePut = 'No room left in Home Assistant';
  await v.save();
  await v.toast(/new-plan\.png could not be sent to Home Assistant \(there is no room left there\)\. Your changes are still here/);
  await v.status('Not saved in Home Assistant');
  assert.equal(ha.saves.length, 0, 'the text is not saved without its files');
  assert.equal(ha.draft.text, HOUSE);
  assert.deepEqual(await v.inFrame(held), ['references/new-plan.png']);
  assert.equal(await v.inFrame(() => (window as any).studio.ed.dirty), true);
  await v.shot('03-upload-refused');
  // saved elsewhere while the files are sent: as a stale save is said today, and still nothing lost
  ha.refusePut = ''; ha.stale = true;
  await v.save();
  await v.status('Saved elsewhere since you opened it');
  assert.equal(ha.draft.text, HOUSE);
  assert.deepEqual(await v.inFrame(held), ['references/new-plan.png']);
  assert.equal(await v.inFrame(image), 'references/new-plan.png');
  ha.draft.revision = 1;       // the other save undone, for the rest of this
  const puts = ha.puts.length;
  await v.save();
  await v.status('Saved in Home Assistant · revision 2');
  assert.equal(ha.puts.length, puts, 'sent before: not again');
  assert.deepEqual(ha.draft.files, { 'models/chair.glb': entry(chair), 'references/new-plan.png': entry(other) }, 'the whole list, without the picture no longer used');
  assert.deepEqual(await v.inFrame(held), []);
  await v.until(() => !document.querySelector('.underlay-note.held'));
  assert.deepEqual([...ha.gets].sort(), [sha(plan), sha(chair)].sort(), 'nothing read again');

  // Undo brings the earlier picture back, also into the list, from what this page has read
  await v.inFrame(() => { (window as any).studio.ed.undo(); });
  assert.equal(await v.inFrame(image), 'references/plan.png');
  ha.files.delete(sha(plan));       // cleaned away there meanwhile
  await v.save();
  await v.status('Saved in Home Assistant · revision 3');
  assert.deepEqual(ha.draft.files, { 'models/chair.glb': entry(chair), 'references/plan.png': entry(plan) });
  assert(ha.files.has(sha(plan)), 'sent again');
  await v.inFrame(() => { (window as any).studio.ed.redo(); });
  await v.save();
  await v.status('Saved in Home Assistant · revision 4');

  // --- a model of one's own, dropped on the plan ----------------------------------------------------------------------------
  await v.inFrame(([bytes]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [x, y] = vp.toScreen([6, 2, vp.floorZ()]), data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes as number[])], 'Oak chair.glb'));
    for (const type of ['dragover', 'drop']) document.querySelector('#viewport canvas')!.dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true }));
  }, [[...oak]]);
  await v.frame.locator('.file-size').waitFor();
  const [px, py] = await v.inFrame(() => { const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [x, y] = vp.toScreen([6, 2, vp.floorZ()]); return [r.left + x, r.top + y] as [number, number]; });
  await v.page.mouse.click(px, py);
  await v.toast('The model goes to Home Assistant when you save.');
  await v.page.keyboard.press('Escape');
  await v.save();
  await v.status('Saved in Home Assistant · revision 5');
  assert.deepEqual(Object.keys(ha.draft.files).sort(), ['models/chair.glb', 'models/oak-chair.glb', 'references/new-plan.png']);
  assert.deepEqual((ha.draft.files as List)['models/oak-chair.glb'], entry(oak));

  // --- Publish builds with them, and says who built it -----------------------------------------------------------------------
  await v.frame.locator('.ha-publish').click();
  await v.status(/^Published v1/);
  assert.deepEqual(JSON.parse(ha.fields[0]!.built_by!), { app: 'home-studio', version: '0.9', commit: COMMIT, where: 'panel' });
  assert.equal(ha.fields[0]!.revision, '5');
  const inGlb = JSON.parse(new TextDecoder().decode(ha.glb.slice(20, 20 + new DataView(ha.glb.buffer).getUint32(12, true))));
  assert(inGlb.materials.some((m: any) => m.pbrMetallicRoughness?.baseColorFactor?.[0] > 0.75 && m.pbrMetallicRoughness.baseColorFactor[1] < 0.05), 'the red model is in house.glb');
  assert.deepEqual(await v.inFrame(async () => { const s = (window as any).studio.ed.source; return [(await s.readFile('models/chair.glb')).length, (await s.readFile('references/new-plan.png')).length]; }), [chair.length, other.length], 'still readable after the build');

  // --- Versions ----------------------------------------------------------------------------------------------------------------
  ha.versions.push({ version: 'v0', at: '2026-11-02T10:00:00Z', revision: 1, by: 'Anna', files: {}, yaml: '', built_by: null },
    { version: 'v00', at: '2026-11-01T10:00:00Z', revision: 1, files: {}, yaml: '', built_by: { app: 'home-studio', version: '0.8', commit: '99887766', where: 'desktop' } });
  const versions = async (x: typeof v) => { await x.inFrame(() => document.querySelector<HTMLElement>('.ha-versions')!.click()); await x.frame.locator('.ha-versions-dialog').waitFor(); };
  await versions(v);
  const dialog = v.frame.locator('.ha-versions-dialog');
  assert.equal(await dialog.locator('.ha-v-editor').count(), 1, 'the same version: only which editor this is');
  assert.equal(await dialog.locator('.ha-v-editor').textContent(), 'This editor is Home Studio 0.9 (a1b2c3d).');
  assert.deepEqual(await dialog.locator('li').evaluateAll((l) => l.map((x) => x.querySelector('.ha-v-built')?.textContent ?? null)), ['Built by Home Studio 0.9 (a1b2c3d)', null, 'Built by Home Studio 0.8 (9988776)']);
  await v.shot('04-versions');
  await dialog.getByRole('button', { name: 'Close' }).click();
  ha.active = 'v00';
  await versions(v);
  assert.match((await dialog.locator('.ha-v-other').textContent())!, /^The house on the dashboards was built by another version, Home Studio 0\.8 \(9988776\)\. Publish builds it with this one\.$/);
  await v.shot('05-versions-another');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // --- another house over it: the earlier house's files are not in its list ----------------------------------------------------
  await v.inFrame(() => { (window as any).studio.open('house: Hut\nfloors:\n  - id: ground\n    z: 0\n    rooms:\n      - {key: hall, name: Hall, rects: [[0, 0, 4, 4]]}\n', { name: 'hut.yaml', label: 'hut.yaml', handle: null, readFile: async (p: string) => { throw new Error(p); } }); });
  await v.status('Not in Home Assistant yet');
  await v.save();
  await v.frame.locator('dialog[data-ask-dialog] [data-ask=ok]').click();
  await v.status('Saved in Home Assistant · revision 6');
  assert.deepEqual(ha.draft.files, {});
  await v.close();

  // --- a file that does not come: said once by the editor's own card, and the house is open --------------------------------------
  fresh();
  ha.files.set(sha(chair), new Uint8Array(chair.length));       // damaged
  ha.draft.text = HOUSE.replace('references/plan.png', 'references/lost.png');       // and one not there at all
  v = await visit();
  await v.frame.locator('#missing-files li', { hasText: 'models/chair.glb' }).waitFor();
  assert.deepEqual(await v.frame.locator('#missing-files li').allTextContents(), ['models/chair.glb', 'references/lost.png']);
  assert.equal(await v.inFrame(() => (window as any).studio.ed.raw.house), 'Sensor fixture');
  await v.shot('06-files-missing');
  await v.frame.getByRole('button', { name: 'Show without the missing models' }).click();
  await v.until(() => (window as any).studio.ed.ready && !(window as any).studio.ed.error);
  // an edit is saved all the same, and the text keeps naming both
  await v.inFrame(() => { (window as any).studio.ed.edit((d: any) => d.set(['house'], 'Edited')); });
  await v.save();
  await v.status('without references/lost.png, which could not be found');
  assert.match(ha.draft.text!, /references\/lost\.png/);
  assert.deepEqual(Object.keys(ha.draft.files), ['models/chair.glb']);
  await v.close();

  // --- an older integration, and an older panel page: as before, and said before a picture is picked ---------------------------------
  for (const kind of ['old', 'oldPanel'] as const) {
    fresh();
    ha.draft.text = sensorHouse({ entities: '' });
    ha.draft.files = {};
    ha[kind] = true;
    v = await visit();
    await v.underlay();
    let choosers = 0;
    v.page.on('filechooser', () => choosers++);
    await v.frame.locator('[data-underlay=add]').click();
    const ask = v.frame.locator('dialog[data-ask-dialog]');
    await ask.waitFor();
    assert.match((await ask.textContent())!, /cannot keep pictures and models yet.*needs a newer Home Studio integration/s);
    if (kind === 'old') await v.shot('07-older-integration');
    await ask.locator('[data-ask=cancel]').click();
    await v.page.waitForTimeout(200);
    assert.equal(choosers, 0, 'no file is asked for');
    await v.frame.locator('[data-underlay=add]').click();
    const [chooser] = await Promise.all([v.page.waitForEvent('filechooser'), ask.locator('[data-ask=ok]').click()]);
    await chooser.setFiles({ name: 'New plan.png', mimeType: 'image/png', buffer: Buffer.from(other) });
    await v.until(() => (window as any).studio.ed.raw.floors[0].underlay?.image === 'references/new-plan.png');
    await v.save();
    await v.status('Saved in Home Assistant · revision 2');
    assert.match(ha.draft.text!, /references\/new-plan\.png/, 'the house keeps naming it');
    assert.equal('files' in ha.saves[0], false);
    assert.equal(ha.puts.length, 0);
    await v.frame.locator('.ha-publish').click();
    await v.status(/^Published v1/);
    assert.equal('built_by' in ha.fields[0]!, kind === 'oldPanel');
    await v.close();
  }

  // --- a phone, dark, Swedish -------------------------------------------------------------------------------------------------------
  for (const [name, o] of [['390', { size: [390, 844] }], ['390-sv-dark', { size: [390, 844], lang: 'sv', dark: true }], ['1280-sv-dark', { lang: 'sv', dark: true }]] as const) {
    fresh();
    ha.versions = [{ version: 'v2', at: '2026-12-20T10:00:00Z', revision: 1, by: 'Anna', summary: 'Villa, 2 floors, 9 rooms', files: {}, yaml: '', built_by: { app: 'home-studio', version: '0.8', commit: '99887766', where: 'cli' } }, { version: 'v1', at: '2026-11-02T10:00:00Z', revision: 1, by: 'Anna', files: {}, yaml: '' }];
    ha.active = 'v2';
    v = await visit(o as any);
    await v.until(() => (window as any).studio.ed.ready);
    await versions(v);
    await v.shot(`08-versions-${name}`);
    const box = await v.frame.locator('.ha-versions-dialog').evaluate((d) => [d.scrollWidth, d.clientWidth]);
    assert(box[0]! <= box[1]!, `${name}: nothing is wider than the dialog`);
    await v.page.keyboard.press('Escape');
    await v.frame.locator('.ha-versions-dialog').waitFor({ state: 'detached' });
    await v.underlay();
    await v.until(() => !!document.querySelector('#plan-paper .underlay-image'));
    await v.pick(other, 'New plan.png');
    await v.frame.locator('.underlay-note.held').waitFor({ state: 'attached' });
    await v.shot(`09-picture-added-${name}`);
    await v.close();
    ha.old = true;
    v = await visit(o as any);
    await v.underlay();
    await v.frame.locator('[data-underlay=add]').click();
    await v.frame.locator('dialog[data-ask-dialog]').waitFor();
    await v.shot(`10-older-${name}`);
    await v.close();
  }

  assert.deepEqual(errors, []);
  console.log('The editor in Home Assistant reads the house’s pictures and models from there and sends them with Save; nothing is lost when that fails; Versions says which editor built each');
} finally { await browser.close(); server.stop(true); }
