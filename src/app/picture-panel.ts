// Render (#823): a picture of the house as it is shown, by the renderer on this Mac (photo-api.ts). Beside the drawing;
// a picture goes on being made while the panel is closed, and is there when it is opened again.
import { stringify } from 'yaml';
import { contextFile, dependencyPaths } from '../io/project-deps.ts';
import { fovFor, guessSeconds, ownSize, QUALITIES, readKept, SIDE, SIZES, viewSize, type PhotoWish, type Quality, type SizeName } from '../photo/wish.ts';
import type { Editor } from './editor.ts';
import { isModelFile } from './home-logic.ts';
import { inHomeAssistant } from './hosted.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import type { PhotoJob, PhotoState } from './photo-api.ts';
import { photoCamera, shownNow } from './photo-shown.ts';

interface Now { state: PhotoState; megabytes: number; job: PhotoJob | null }
let open: { show: () => void } | null = null;
/** The picture that was last here, with the name it is saved by: kept while the page is open. */
let last: { id: string; url: string; name: string } | null = null;
const names = new Map<string, string>();
/** What each picture was thought to take, by the plain rule, and for which house: how long it took corrects the next guess. */
const guesses = new Map<string, { key: string; seconds: number }>();
const chosen = { view: 'this', light: 'good', date: '', time: '15:00' };
// size and quality are remembered for each house in this browser; never in the house file
const keptKey = (ed: Editor) => `home-studio:picture:${ed.source ? ed.source.example ?? `${ed.source.label}/${ed.source.name}` : ''}`;
const recall = (key: string) => { try { return readKept(localStorage.getItem(key)); } catch { return readKept(null); } };
const about = (s: number) => (s < 90 ? t('about {n} s', { n: String(Math.max(5, Math.round(s / 5) * 5)) }) : t('about {n} min', { n: String(Math.round(s / 60)) }));

const ask = async (path = '', init?: RequestInit): Promise<{ status: number; body: any }> => {
  const r = await fetch(`api/photo${path}`, init);
  return { status: r.status, body: await r.json().catch(() => null) };
};
const post = (path: string, body: object) => ask(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

function wrong(code: string | undefined): string {
  switch (code) {
    case 'empty': return t('There is nothing in this house to render yet. Draw some walls first.');
    case 'sun': return t('The sun is down or too low then. Choose a time in the middle of the day.');
    case 'place': return t('The house has no place on the map, so its sun is not known.');
    case 'late': return t('It took too long and was stopped.');
    case 'busy': return t('Another picture is being rendered. Wait for it, or stop it.');
    case 'large': return t('The house and its own models are too large to render from here.');
    default: return t('The picture could not be rendered.');
  }
}
function doing(job: PhotoJob): string {
  switch (job.step) {
    case 'setup': return t('Downloading and setting up…');
    case 'house': return t('Building the house…');
    case 'scene': return t('Planting trees and setting the light…');
    default: return t('Rendering…');
  }
}

/** The house on screen as text, and the models of its own that it names. */
async function sent(ed: Editor): Promise<{ house: string; files: [string, Uint8Array][] }> {
  const alt = ed.shownAlternative, house = alt ? stringify(alt.raw) : ed.doc!.toString(), read = ed.source?.readFile, files: [string, Uint8Array][] = [];
  if (read) for (const p of dependencyPaths(alt ? alt.raw : ed.raw)) {
    if (isModelFile(p)) try { files.push([p, await read(p)]); } catch { /* the editor has said that it is not there: the picture is without it */ }
  }
  // the neighbours' houses on the map (#941): the picture shows them too
  const map = contextFile(alt ? alt.raw : ed.raw);
  if (read && map?.safe) try { files.push([map.path, await read(map.path)]); } catch { /* not there: the picture is without them */ }
  return { house, files };
}

export function openPicture(ed: Editor): void {
  if (open) return open.show();
  if (!ed.doc) return;
  const opener = document.activeElement as HTMLElement | null;
  const button = (label: string, act: string, run: () => void, attrs: Record<string, string> = {}) => {
    const b = h('button', { type: 'button', 'data-act': act, ...attrs }, label) as HTMLButtonElement;
    b.onclick = run;
    return b;
  };
  let now: Now | null = null, said = '', detail = '', sending = false, timer: ReturnType<typeof setTimeout> | undefined;
  const close = () => {
    clearTimeout(timer);
    root.remove();
    open = null;
    if (soFar) URL.revokeObjectURL(soFar.url);
    ed.off(onEvent);
    views.disconnect();
    shape.disconnect();
    if (opener?.getClientRects().length) opener.focus();
  };
  let key = keptKey(ed), kept = recall(key);
  const keep = () => { try { localStorage.setItem(key, JSON.stringify(kept)); } catch { /* for this page only */ } };
  const picker = (name: string, label: string, options: [string, string][], pick: (v: string) => void) => {
    const s = h('select', { 'data-pick': name }, ...options.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
    s.onchange = () => { pick(s.value); draw(); };
    return { s, row: h('label', {}, h('span', {}, label), s) };
  };
  const choice = (name: 'view' | 'light', label: string, options: [string, string][]) => picker(name, label, options, (v) => { chosen[name] = v; });
  const view = choice('view', t('View'), [['this', t('As in the 3D view now')], ['best', t('Where the house shows best')]]);
  const light = choice('light', t('Light'), [['good', t('A good sun for the view')], ['date', t('The sun at a date and time')]]);
  const dots = (label: string, [w, hi]: readonly [number, number]) => `${label} · ${w} × ${hi}`;
  const size = picker('size', t('Size'), [['view', t('The shape of the 3D view')], ['small', dots(t('Small'), SIZES.small)], ['full', dots(t('Full HD'), SIZES.full)], ['large', dots('4K', SIZES.large)],
    ['square', dots(t('Square'), SIZES.square)], ['portrait', dots(t('Portrait'), SIZES.portrait)], ['own', t('Own size')]], (v) => { kept.size = v as SizeName; keep(); });
  const quality = picker('quality', t('Quality'), [['draft', t('Draft, to try a view')], ['normal', t('Normal|picture')], ['high', t('High, for fine detail')]], (v) => { kept.quality = v as Quality; keep(); });
  const side = (label: string) => h('input', { type: 'number', inputmode: 'numeric', min: String(SIDE.min), max: String(SIDE.max), step: '2', 'aria-label': label }) as HTMLInputElement;
  const wide = side(t('Width in pixels')), high = side(t('Height in pixels'));
  const typed = () => ownSize(wide.valueAsNumber, high.valueAsNumber);
  wide.oninput = high.oninput = () => { const o = typed(); if (o) { [kept.width, kept.height] = o; keep(); } draw(); };
  const own = h('div', { class: 'pic-when pic-own' }, wide, h('span', { 'aria-hidden': 'true' }, '×'), high);
  const fill = () => { wide.value = String(kept.width); high.value = String(kept.height); };
  fill();
  const guess = h('p', { class: 'pic-note pic-guess' });
  chosen.date ||= `${new Date().getFullYear()}-06-21`;
  const date = h('input', { type: 'date', 'aria-label': t('Date'), value: chosen.date }) as HTMLInputElement, time = h('input', { type: 'time', 'aria-label': t('Time'), value: chosen.time }) as HTMLInputElement;
  date.onchange = () => { chosen.date = date.value; };
  time.onchange = () => { chosen.time = time.value; };
  const when = h('div', { class: 'pic-when' }, date, time);
  const go = button(t('Render'), 'render', () => void render(), { class: 'primary' });
  const why = h('p', { class: 'pic-note' });
  const form = h('div', { class: 'pic-form' }, view.row, light.row, when, size.row, own, quality.row, why, guess, go);
  const setupText = h('p', {}), setupGo = button('', 'setup', () => void setup(), { class: 'primary' });
  const setupBox = h('div', { class: 'pic-setup' }, setupText, h('p', { class: 'pic-note' }, t('It comes from GitHub (the Bloodshot renderer and Intel’s denoiser) and Poly Haven (trees, ground and sky). Nothing about the house is sent anywhere.')), setupGo);
  const status = h('p', { class: 'pic-status', role: 'status' }), more = h('p', { class: 'pic-note' });
  const seconds = h('span', { class: 'pic-seconds' }), stop = button(t('Stop'), 'stop', () => void halt());
  const busy = h('div', { class: 'pic-busy' }, h('progress', { 'aria-label': t('Rendering…') }), seconds, stop);
  const img = h('img', { alt: t('The rendered picture') }) as HTMLImageElement;
  const save = button(t('Save the picture'), 'save', () => {
    if (!last) return;
    const a = document.createElement('a');
    a.href = last.url; a.download = last.name; a.click();
  });
  // the picture so far, while it is being rendered (#867)
  let soFar: { of: string; url: string } | null = null, fetching = '';
  const soFarImg = h('img', { alt: t('The picture so far') }) as HTMLImageElement;
  const soFarBox = h('div', { class: 'pic-result pic-look' }, soFarImg, h('p', { class: 'pic-note' }, t('A rough first look. The finished picture takes its place.')));
  const large = h('a', { target: '_blank', title: t('Open the picture in a tab of its own') }, img) as HTMLAnchorElement;
  const result = h('div', { class: 'pic-result' }, large, save);
  const root = h('section', { id: 'picture-panel', 'aria-label': t('Render a picture') },
    h('header', {}, h('h2', {}, t('Render a picture')), button('×', 'close', close, { 'aria-label': t('Close'), class: 'pic-close' })),
    h('div', { class: 'pic-body' }, setupBox, form, status, more, busy, soFarBox, result));
  for (const type of ['keydown', 'keyup', 'paste', 'copy', 'cut']) root.addEventListener(type, (e) => {
    e.stopPropagation();
    if (type === 'keydown' && (e as KeyboardEvent).key === 'Escape') close();
  });

  const viewAspect = () => ed.vp.el.clientWidth / ed.vp.el.clientHeight;
  /** The picture's size as chosen; null where what is typed cannot be rendered. */
  const measure = (): [number, number] | null => {
    const s = size.s.value as SizeName;
    return s === 'own' ? typed() : s === 'view' ? viewSize(viewAspect()) : [...SIZES[s]];
  };
  function draw(): void {
    const running = now?.job?.status === 'running', plan = ed.vp.mode === 'plan', placed = !!ed.house?.site.geo;
    setupBox.hidden = now?.state !== 'setup' || running;
    form.hidden = now?.state !== 'ready';
    const mb = String(now?.megabytes ?? 0);
    setupText.textContent = t('Rendering needs a renderer on this Mac. It is set up once: about {mb} MB is downloaded and about 700 MB kept, which takes a few minutes.', { mb });
    setupGo.textContent = t('Download {mb} MB and set up', { mb });
    (view.s.options[0] as HTMLOptionElement).disabled = plan;
    view.s.value = plan ? 'best' : chosen.view;
    (light.s.options[1] as HTMLOptionElement).disabled = !placed;
    light.s.value = placed ? chosen.light : 'good';
    when.hidden = light.s.value !== 'date';
    const here = view.s.value === 'this';
    (size.s.options[0] as HTMLOptionElement).disabled = !here;
    size.s.value = !here && kept.size === 'view' ? 'full' : kept.size;
    quality.s.value = kept.quality;
    own.hidden = size.s.value !== 'own';
    const m = measure();
    guess.textContent = m ? t('{w} × {h} pixels, {time} on this Mac.', { w: String(m[0]), h: String(m[1]), time: about(guessSeconds(...m, QUALITIES[kept.quality], kept.pace)) })
      : t('Width and height are {min} to {max} pixels, and no larger than 3840 × 2160 together.', { min: String(SIDE.min), max: String(SIDE.max) });
    why.textContent = [plan ? t('To choose the view yourself, go to 3D first.') : '', placed ? '' : t('Place the house on the map to choose a date and time.')].filter(Boolean).join(' ');
    setupGo.disabled = running || sending;
    go.disabled = running || sending || !m;
    busy.hidden = !running && !sending;
    stop.hidden = !running;
    status.textContent = running ? doing(now!.job!) : sending ? t('Sending the house to the renderer…') : said;
    more.textContent = running || sending ? '' : detail;
    seconds.textContent = running ? t('{n} s', { n: String(now!.job!.seconds) }) : '';
    result.hidden = !last || running;
    soFarBox.hidden = !running || !soFar?.of.startsWith(now!.job!.id);
    if (last && img.src !== last.url) img.src = large.href = last.url;
  }
  /** What the server is doing; asked every second while it works. */
  async function look(): Promise<void> {
    clearTimeout(timer);
    let got: { status: number; body: any } | null = null;
    try { got = await ask(); } catch { /* the server is not there */ }
    if (!root.isConnected) return;
    if (got?.status !== 200) {
      now = null;
      said = inHomeAssistant() || got ? t('Pictures are rendered on your own Mac with Apple silicon: use Home Studio on that computer.') : t('The local server does not answer. Start it again, and try once more.');
      return draw();
    }
    const before = now?.job?.status === 'running';
    now = got.body as Now;
    const job = now.job;
    if (now.state === 'no') said = t('Pictures are rendered on a Mac with Apple silicon. This computer cannot do it.');
    else if (job && job.status !== 'running') await ended(job, before);
    draw();
    if (job?.status === 'running') { void lookAt(job); timer = setTimeout(() => void look(), 1000); }
  }
  /** Fetches the picture so far when there is a newer one. The first is scrolled to, unless somebody is choosing in the panel. */
  async function lookAt(job: PhotoJob): Promise<void> {
    const of = `${job.id} ${job.look}`;
    if (!job.look || soFar?.of === of || fetching === of) return;
    fetching = of;
    try {
      const r = await fetch(`api/photo/${job.id}-look.png`);
      if (!r.ok) return;
      const url = URL.createObjectURL(await r.blob()), first = !soFar?.of.startsWith(job.id);
      if (!root.isConnected || fetching !== of) return URL.revokeObjectURL(url);
      if (soFar) URL.revokeObjectURL(soFar.url);
      soFar = { of, url };
      soFarImg.src = url;
      await soFarImg.decode();
      draw();
      if (first && !soFarBox.hidden && !document.activeElement?.matches('input, select')) soFarBox.scrollIntoView({ block: 'nearest' });
    } catch { /* the next one, or the finished picture */ } finally { if (fetching === of) fetching = ''; }
  }
  async function ended(job: PhotoJob, watched: boolean): Promise<void> {
    if (job.status === 'done' && job.kind === 'photo') {
      if (last?.id === job.id) return;
      const r = await fetch(`api/photo/${job.id}.png`).catch(() => null);
      if (!r?.ok) return;
      if (last) URL.revokeObjectURL(last.url);
      last = { id: job.id, url: URL.createObjectURL(await r.blob()), name: names.get(job.id) ?? 'house.png' };
      said = t('Rendered in {n} s.', { n: String(job.seconds) });
      const g = guesses.get(job.id);
      if (g) {
        const k = g.key === key ? kept : recall(g.key);
        k.pace = Math.min(20, Math.max(0.1, job.seconds / g.seconds));
        try { localStorage.setItem(g.key, JSON.stringify(k)); } catch { /* for this page only */ }
      }
    } else if (watched) {
      said = job.status === 'done' ? t('Ready. Press Render to make the first picture.') : job.status === 'stopped' ? t('Stopped.')
        : job.kind === 'setup' ? t('It could not be set up. Try again; what was already downloaded is kept.') : wrong(job.code);
      detail = job.status === 'failed' ? job.error ?? '' : '';
      if (['empty', 'sun', 'place'].includes(job.code ?? '')) detail = '';
    }
  }
  async function begin(run: () => Promise<{ status: number; body: any }>, name = '', seconds = 0): Promise<void> {
    const mine = key;
    said = detail = ''; sending = true; draw();
    try {
      const { status: code, body } = await run();
      if (code === 202) { now = { ...now!, job: body.job }; if (name) { names.set(body.job.id, name); guesses.set(body.job.id, { key: mine, seconds }); } } else said = wrong(body?.code);
    } catch { said = t('The local server does not answer. Start it again, and try once more.'); }
    sending = false;
    if (!root.isConnected) return;
    const note = said;
    await look();
    if (note) { said = note; draw(); }
  }
  const setup = () => begin(() => post('/setup', {}));
  const halt = async () => { if (now?.job) { await post('/stop', { id: now.job.id }).catch(() => null); await look(); } };
  async function render(): Promise<void> {
    const vp = ed.vp, here = view.s.value === 'this', c = here ? photoCamera(vp) : null, shown = here ? shownNow(ed) : undefined;
    const m = measure();
    if (!m) return;
    const [width, height] = m, samples = QUALITIES[kept.quality], fov = c && Math.min(100, Math.max(5, c.fov ?? 38));
    const wish: PhotoWish = { width, height, samples, ...(shown ? { shown } : {}), ...(c ? { camera: { position: c.position, target: c.target, fov: size.s.value === 'view' ? fov! : fovFor(fov!, viewAspect(), width / height) } } : {}) };
    if (light.s.value === 'date') {
      const [hh, mm] = time.value.split(':').map(Number);
      if (!date.value || !Number.isInteger(hh) || !Number.isInteger(mm)) { said = t('Choose a date and a time.'); return draw(); }
      wish.sun = { date: date.value, minutes: hh! * 60 + mm! };
    }
    const title = ed.shownAlternative?.title ?? '', name = [String(ed.raw?.house || 'house'), title].filter(Boolean).join('-').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'house';
    await begin(async () => {
      const { house, files } = await sent(ed), form = new FormData();
      form.set('wish', JSON.stringify(wish)); form.set('house', house);
      for (const [p, b] of files) form.set(`file:${p}`, new Blob([b as Uint8Array<ArrayBuffer>]), 'model');
      return ask('', { method: 'POST', body: form });
    }, `${name}.png`, guessSeconds(width, height, samples));
  }
  const onEvent = (e: string) => {
    if (e === 'selection') return;
    if (!ed.doc) return close();
    if (keptKey(ed) !== key) { key = keptKey(ed); kept = recall(key); fill(); }       // another house: its own choice
    draw();
  };
  ed.on(onEvent);
  const views = new MutationObserver(() => draw());        // 3D or the plan: the editor marks its button
  views.observe(document.querySelector('#views')!, { subtree: true, attributeFilter: ['class'] });
  const shape = new ResizeObserver(() => draw());          // the size that follows the drawing's shape
  shape.observe(ed.vp.el);
  document.body.append(root);
  draw();
  void look();
  open = { show: () => { root.querySelector<HTMLElement>('button:not([hidden]):not([data-act=close])')?.focus(); void look(); } };
  root.querySelector<HTMLElement>('.pic-close')!.focus();
}
