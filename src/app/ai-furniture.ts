// "Create with AI" in the Furniture tab (#418): say what the piece is in words, pictures or a link, see it from every
// side, ask for changes, then keep it in "My furniture". Nothing is sent before Create, and the window says what goes
// where. The house is not sent.
import { askYes } from './ask-dialog.ts';
import { LIMITS } from '../agent/protocol.ts';
import type { ProviderInfo } from '../agent/protocol.ts';
import { TASK_LIMITS, type FurnitureInput, type LibraryEntry, type TaskEvent } from '../agent/task-protocol.ts';
import type { ModelSpec } from '../core/model-spec.ts';
import { runTask, taskProviders, TaskFailure } from './ai-task.ts';
import { kb, reencode, type Encoded } from './chat-photos.ts';
import { readNumber } from './controls.ts';
import { icon } from './icons.ts';
import { t, tn } from './i18n.ts';
import { ModelView } from './model-view.ts';
import { categoryName, removeMyModel, saveMyModel } from './my-models.ts';
import { h } from './panel.ts';
import { editMine } from './piece-open.ts';

const STEPS = {
  reading_link: () => t('Reading the page…'), asking: () => t('Designing the piece…'),
  checking: () => t('Checking the measurements…'), fixing: () => t('Fixing what did not fit…'),
};
const PROVIDER_KEY = 'home-studio:ai-provider';
const cm = (m: number) => String(Math.round(m * 1000) / 10);

export interface AskedPiece { entry: LibraryEntry; place: boolean }

/** Open the window; `entry`: a piece of the person's own to change, `words`: what the description starts as.
 *  `kept` is told what was saved. */
export async function openFurnitureAI(kept: (p: AskedPiece) => void, entry?: LibraryEntry, words = ''): Promise<void> {
  if (document.querySelector('.ai-dialog[open]:not(.ai-card)')) return;
  const providers = await taskProviders();
  if (document.querySelector('.ai-dialog[open]:not(.ai-card)') || (!providers.length && !entry)) return;
  let provider = providers.find((p) => p.id === saved()) ?? providers[0];
  let photos: Encoded[] = [], versions: ModelSpec[] = entry ? [entry.spec] : [], running: AbortController | null = null;
  let view: ModelView | null = null;
  const current = () => versions.at(-1);

  // --- what is wanted -------------------------------------------------------------------------------------
  const text = h('textarea', { id: 'ai-text', rows: '3', maxlength: String(TASK_LIMITS.text) }) as HTMLTextAreaElement;
  text.value = words;
  const textLabel = h('label', { for: 'ai-text' });
  const file = h('input', { type: 'file', accept: 'image/*', multiple: '', hidden: '', id: 'ai-files' }) as HTMLInputElement;
  const add = h('button', { type: 'button', class: 'ai-add' }, icon('camera'), h('span', {}, t('Add pictures')));
  const strip = h('div', { class: 'ai-pictures', role: 'list', 'aria-label': t('Pictures') });
  const link = h('input', { type: 'url', id: 'ai-link', maxlength: String(TASK_LIMITS.link), placeholder: 'https://', spellcheck: 'false' }) as HTMLInputElement;
  const size = (id: string, label: string) => {
    const input = h('input', { type: 'text', id, inputmode: 'decimal', size: '5' }) as HTMLInputElement;
    return { input, el: h('label', { class: 'ai-size' }, h('span', {}, label), h('span', { class: 'ai-cm' }, input, 'cm')) };
  };
  const width = size('ai-width', t('Width')), depth = size('ai-depth', t('Depth')), height = size('ai-height', t('Height'));
  const known = h('details', { class: 'ai-more' }, h('summary', {}, t('Link and sizes')),
    h('label', { for: 'ai-link' }, t('Link to a page that shows it')), link,
    h('div', { class: 'ai-sizes' }, width.el, depth.el, height.el));
  const who = h('select', { 'aria-label': t('AI') }, ...providers.map((p) => h('option', { value: p.id }, p.label))) as HTMLSelectElement;
  if (provider) who.value = provider.id;
  who.hidden = providers.length < 2;
  const sends = h('p', { class: 'ai-sends' });
  const status = h('p', { class: 'ai-status', role: 'status' });
  const error = h('p', { class: 'ai-error', role: 'alert' });
  const go = h('button', { type: 'submit', class: 'primary' }) as HTMLButtonElement;
  const stop = h('button', { type: 'button' }, t('Stop')) as HTMLButtonElement;
  const form = h('form', { class: 'ai-form' }, textLabel, text, h('div', { class: 'ai-row' }, add, file, strip), known,
    sends, error, h('div', { class: 'ai-row ai-go' }, who, status, stop, go)) as HTMLFormElement;

  // --- what came back -------------------------------------------------------------------------------------
  const name = h('input', { type: 'text', id: 'ai-name', maxlength: '80' }) as HTMLInputElement;
  const facts = h('p', { class: 'ai-facts' }), note = h('p', { class: 'ai-note' });
  const back = h('button', { type: 'button' }, icon('undo'), h('span', {}, t('Previous version'))) as HTMLButtonElement;
  const keep = h('button', { type: 'button' }, entry ? t('Save changes') : t('Add to my furniture')) as HTMLButtonElement;
  const place = h('button', { type: 'button', class: 'primary' }, entry ? t('Save and place') : t('Add and place')) as HTMLButtonElement;
  const byHand = h('button', { type: 'button', class: 'ai-parts' }, t('Edit its parts…')) as HTMLButtonElement;      // #856
  const remove = h('button', { type: 'button', class: 'ai-remove' }, t('Delete')) as HTMLButtonElement;
  remove.hidden = !entry;
  const stageEl = h('div', { class: 'ai-stage' });
  const result = h('section', { class: 'ai-result', 'aria-label': t('The piece') }, stageEl,
    h('label', { for: 'ai-name' }, t('Name')), name, facts, note, h('div', { class: 'ai-row ai-keep' }, back, remove, byHand, keep, place));

  const close = h('button', { type: 'button', class: 'ghost ai-close', 'aria-label': t('Close') }, '×');
  const dialog = h('dialog', { class: 'ai-dialog', 'aria-labelledby': 'ai-title' },
    h('div', { class: 'ai-head' }, h('h3', { id: 'ai-title' }, entry ? t('Change your furniture') : t('Create furniture with AI')), close),
    h('div', { class: 'ai-body' }, result, form)) as HTMLDialogElement;

  function sizes(): { value?: FurnitureInput['size']; bad?: HTMLInputElement } {
    const value: NonNullable<FurnitureInput['size']> = {};
    for (const [key, f] of [['width', width], ['depth', depth], ['height', height]] as const) {
      f.input.removeAttribute('aria-invalid');
      const r = readNumber(f.input.value);
      if (!r.ok || (r.value !== null && !(r.value >= 1 && r.value <= 1200))) { f.input.setAttribute('aria-invalid', 'true'); return { bad: f.input }; }
      if (r.value !== null) value[key] = Math.round(r.value * 10) / 1000;
    }
    return Object.keys(value).length ? { value } : {};
  }

  function refresh(): void {
    const spec = current(), busy = !!running;
    textLabel.textContent = spec ? t('What should be different?') : t('What should it be?');
    text.placeholder = spec ? t('For example: thinner legs, and make it 20 cm wider') : t('For example: a low sideboard in oak with three sliding doors and black legs');
    go.textContent = spec ? t('Change it') : t('Create');
    go.classList.toggle('primary', !spec);
    form.hidden = !providers.length;
    result.hidden = !spec;
    stop.hidden = !busy;
    for (const b of [go, add, who, back, keep, place, remove, name, text, link, width.input, depth.input, height.input] as (HTMLButtonElement | HTMLInputElement)[]) b.disabled = busy;
    back.hidden = versions.length < 2;
    byHand.hidden = !entry || versions.length > 1;
    byHand.disabled = busy;
    dialog.classList.toggle('has-piece', !!spec);
    strip.replaceChildren(...photos.map((p, i) => {
      const x = h('button', { type: 'button', 'aria-label': t('Remove picture {n}', { n: i + 1 }) }, '×') as HTMLButtonElement;
      x.disabled = busy;
      x.onclick = () => { photos.splice(i, 1); refresh(); add.focus(); };
      return h('span', { role: 'listitem' }, h('img', { src: p.url, alt: t('Picture {n}', { n: i + 1 }) }), x);
    }));
    const parts = [t('your words'), ...(photos.length ? [tn(photos.length, '{n} picture without camera or location data ({size})', '{n} pictures without camera or location data ({size})', { size: kb(photos.reduce((n, p) => n + p.bytes, 0)) })] : []),
      ...(link.value.trim() ? [t('what the page says')] : []), ...(spec ? [t('the piece shown')] : [])];
    sends.textContent = provider ? `${t('Sent')}: ${parts.join(', ')}. ${t('Not your house.')} ${provider.taskDestination ?? provider.label}` : '';
  }

  function show(): void {
    const spec = current();
    refresh();
    if (!spec) return;
    if (!view) try { stageEl.append((view = new ModelView()).el); } catch { stageEl.textContent = t('No 3D picture here'); }
    try { view?.show(spec); } catch (e) { error.textContent = (e as Error).message; }
    name.value = spec.name;
    facts.textContent = spec.size.map(cm).join(' × ') + ' cm · ' + categoryName(spec.category);
    note.textContent = spec.note ?? '';
  }

  async function addFiles(files: File[]): Promise<void> {
    for (const f of files) {
      if (photos.length >= TASK_LIMITS.photos) { error.textContent = t('At most {n} pictures', { n: TASK_LIMITS.photos }); break; }
      try {
        const p = await reencode(f);
        if (photos.reduce((n, q) => n + q.bytes, 0) + p.bytes > LIMITS.photosBytes) error.textContent = t('The pictures are too large together');
        else photos.push(p);
      } catch { error.textContent = t('A picture could not be read'); }
    }
    refresh();
  }

  async function ask(): Promise<void> {
    if (running || !provider) return;
    error.textContent = '';
    const s = sizes(), words = text.value.trim(), url = link.value.trim();
    if (s.bad) { known.setAttribute('open', ''); s.bad.focus(); error.textContent = t('Sizes are in centimetres, from 1 to 1200'); return; }
    if (!words && !photos.length && !url && !(current() && s.value)) { text.focus(); error.textContent = t('Describe the piece, or add a picture or a link'); return; }
    if (url && !/^https?:\/\//i.test(url)) { known.setAttribute('open', ''); link.focus(); error.textContent = t('A link starts with https://'); return; }
    const own = running = new AbortController();
    const input: FurnitureInput = {
      text: words, ...(url ? { link: url } : {}), ...(s.value ? { size: s.value } : {}), ...(current() ? { change: { ...current()!, name: name.value.trim() || current()!.name } } : {}),
      ...(photos.length ? { photos: photos.map((p) => ({ type: 'image/jpeg' as const, data: p.data })) } : {}),
    };
    let about = '';
    refresh();
    stop.focus();
    status.textContent = STEPS.asking();
    const step = (e: TaskEvent) => {
      if (e.type === 'step') status.textContent = STEPS[e.step]();
      if (e.type === 'link') about = e.note ?? '';
    };
    try {
      const { spec } = await runTask({ provider: provider.id, kind: 'furniture', input }, step, own.signal);
      if (!dialog.isConnected) return;
      versions.push(spec);
      // what was sent is in the piece now; the next words are about it
      text.value = link.value = width.input.value = depth.input.value = height.input.value = '';
      photos = [];
      if (about) error.textContent = about;
    } catch (e) {
      if (own.signal.aborted) { status.textContent = ''; }
      else error.textContent = e instanceof TaskFailure && e.code !== 'provider_failed' ? e.message : t('The AI could not make it: {why}', { why: (e as Error).message });
    } finally {
      running = null;
      status.textContent = '';
      if (dialog.isConnected) { show(); text.focus(); }
    }
  }

  async function save(andPlace: boolean): Promise<void> {
    const spec = current();
    if (!spec || running) return;
    error.textContent = '';
    keep.disabled = place.disabled = true;
    try {
      const done = await saveMyModel({ ...spec, name: name.value.trim() || spec.name }, entry?.id);
      dialog.close();
      kept({ entry: done, place: andPlace });
    } catch (e) { refresh(); error.textContent = t('Could not save it: {why}', { why: (e as Error).message }); }
  }

  /** Work that closing would lose: an answer on its way, or a piece not kept. */
  const unsaved = () => !!running || versions.length > (entry ? 1 : 0);
  const leave = async () => { if (!unsaved() || await askYes(t('Close without keeping the piece?'), t('Close'), true)) dialog.close(); };

  form.onsubmit = (e) => { e.preventDefault(); void ask(); };
  text.onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); void ask(); } };
  add.onclick = () => file.click();
  file.onchange = () => { const list = [...(file.files ?? [])]; file.value = ''; void addFiles(list); };
  dialog.addEventListener('paste', (e) => { const list = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/')); if (list.length && !running) { e.preventDefault(); void addFiles(list); } });
  dialog.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  dialog.addEventListener('drop', (e) => { e.preventDefault(); if (!running) void addFiles([...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'))); });
  link.oninput = refresh;
  who.onchange = () => { provider = providers.find((p) => p.id === who.value) as ProviderInfo; try { localStorage.setItem(PROVIDER_KEY, who.value); } catch { /* not kept */ } refresh(); };
  stop.onclick = () => running?.abort();
  back.onclick = () => { versions.pop(); show(); };
  keep.onclick = () => void save(false);
  place.onclick = () => void save(true);
  byHand.onclick = () => { dialog.close(); editMine(entry!); };
  remove.onclick = async () => {
    if (!entry || !await askYes(t('Delete {name} from your furniture? Houses that use it keep it.', { name: entry.spec.name }), t('Delete'), true)) return;
    try { await removeMyModel(entry.id); versions = []; dialog.close(); } catch (e) { error.textContent = (e as Error).message; }
  };
  close.onclick = leave;
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); leave(); });
  dialog.addEventListener('keydown', (e) => e.stopPropagation());       // the editor's shortcuts stay out of it
  dialog.addEventListener('close', () => { running?.abort(); view?.dispose(); dialog.remove(); });
  document.body.append(dialog);
  dialog.showModal();
  show();
  (form.hidden ? name : text).focus();
}

function saved(): string | null { try { return localStorage.getItem(PROVIDER_KEY); } catch { return null; } }
