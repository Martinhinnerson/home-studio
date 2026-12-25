// The window the AI tools share (#419): words, pictures and for some a link; what will be sent, before it is; the steps,
// Stop and plain failures; and below them what came back, to look at before it is kept. Not modal: the plan and the 3D
// view stay usable beside it. One at a time.
import { askYes } from './ask-dialog.ts';
import * as THREE from 'three';
import { LIMITS } from '../agent/protocol.ts';
import type { ProviderInfo } from '../agent/protocol.ts';
import { TASK_LIMITS, type TaskEvent } from '../agent/task-protocol.ts';
import type { Photo } from '../agent/protocol.ts';
import { taskProviders, TaskFailure } from './ai-task.ts';
import { kb, reencode, type Encoded } from './chat-photos.ts';
import type { Editor } from './editor.ts';
import { icon } from './icons.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';

const PROVIDER_KEY = 'home-studio:ai-provider';
const saved = () => { try { return localStorage.getItem(PROVIDER_KEY); } catch { return null; } };

export interface Asked { text: string; link?: string; photos?: Photo[] }
export interface AiCardOptions {
  title: string;
  label: string;
  placeholder: string;
  link?: boolean;
  /** what is sent besides the words, pictures and link, in words */
  also?: () => string[];
  /** what is never sent */
  not: string;
  asking: () => string;
  /** why this cannot be sent yet, or '' */
  missing: (a: Asked) => string;
  /** ask and show what came back; true: the words and pictures are used up */
  ask: (a: Asked, provider: ProviderInfo, step: (e: TaskEvent) => void, signal: AbortSignal) => Promise<boolean>;
  /** work that closing would lose */
  unsaved: () => boolean;
  /** the question before closing over unsaved work */
  discard: string;
  closed?: () => void;
  /** the house changed (not opened anew, which closes the window) */
  changed?: (what: 'doc' | 'selection') => void;
}
export interface AiCard {
  dialog: HTMLDialogElement;
  /** where the answer is shown; hidden while empty */
  result: HTMLElement;
  text: HTMLTextAreaElement;
  textLabel: HTMLElement;
  go: HTMLButtonElement;
  error(message: string): void;
  refresh(): void;
  close(): void;
}

/** Frame a draft's rectangle; on a phone, in the part of the view above the window. */
export function showDraft(ed: Editor, [x0, y0, x1, y1]: [number, number, number, number]): void {
  const z = ed.vp.floorZ(), under = matchMedia('(max-width: 700px)').matches && ed.vp.mode === 'plan' ? (y1 - y0 + 2) * 1.6 : 0;
  const box = new THREE.Box3();
  for (const [x, y] of [[x0, y0 - under], [x1, y1]] as const) for (const up of [0, 1.25]) box.expandByPoint(new THREE.Vector3(x, y, z + up));
  ed.vp.frame(box.expandByVector(new THREE.Vector3(1, 1, 0)));
}

let current: AiCard | null = null;
export const aiCardOpen = (): boolean => !!current;

/** Null when no AI can be asked, or another AI window will not give way. */
export async function openAiCard(ed: Editor, o: AiCardOptions): Promise<AiCard | null> {
  if (current) { current.dialog.querySelector<HTMLButtonElement>('.ai-close')!.click(); if (current) return null; }
  const providers = await taskProviders();
  if (current || !providers.length) return null;
  let provider = providers.find((p) => p.id === saved()) ?? providers[0]!;
  let photos: Encoded[] = [], running: AbortController | null = null;
  const house = ed.opened;

  const text = h('textarea', { id: 'ai-card-text', rows: '3', maxlength: String(TASK_LIMITS.text), placeholder: o.placeholder }) as HTMLTextAreaElement;
  const textLabel = h('label', { for: 'ai-card-text' }, o.label);
  const file = h('input', { type: 'file', accept: 'image/*', multiple: '', hidden: '', id: 'ai-card-files' }) as HTMLInputElement;
  const add = h('button', { type: 'button', class: 'ai-add' }, icon('camera'), h('span', {}, t('Add pictures')));
  const strip = h('div', { class: 'ai-pictures', role: 'list', 'aria-label': t('Pictures') });
  const link = h('input', { type: 'url', id: 'ai-card-link', maxlength: String(TASK_LIMITS.link), placeholder: 'https://', spellcheck: 'false' }) as HTMLInputElement;
  const who = h('select', { 'aria-label': t('AI') }, ...providers.map((p) => h('option', { value: p.id }, p.label))) as HTMLSelectElement;
  who.value = provider.id;
  who.hidden = providers.length < 2;
  const sends = h('p', { class: 'ai-sends' });
  const status = h('p', { class: 'ai-status', role: 'status' });
  const error = h('p', { class: 'ai-error', role: 'alert' });
  const go = h('button', { type: 'submit', class: 'primary' }, t('Create')) as HTMLButtonElement;
  const stop = h('button', { type: 'button' }, t('Stop')) as HTMLButtonElement;
  const form = h('form', { class: 'ai-form' }, textLabel, text, h('div', { class: 'ai-row' }, add, file, strip),
    ...(o.link ? [h('label', { for: 'ai-card-link', class: 'ai-link-label' }, t('Link to a page that shows it')), link] : []),
    sends, error, h('div', { class: 'ai-row ai-go' }, who, status, stop, go)) as HTMLFormElement;
  const result = h('section', { class: 'ai-result', hidden: '' });
  const close = h('button', { type: 'button', class: 'ghost ai-close', 'aria-label': t('Close') }, '×');
  const dialog = h('dialog', { class: 'ai-dialog ai-card', 'aria-labelledby': 'ai-card-title' },
    h('div', { class: 'ai-head' }, h('h3', { id: 'ai-card-title' }, o.title), close),
    h('div', { class: 'ai-body' }, result, form)) as HTMLDialogElement;

  function refresh(): void {
    const busy = !!running;
    stop.hidden = !busy;
    for (const b of [go, add, who, text, link] as (HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement)[]) b.disabled = busy;
    result.inert = busy;
    strip.replaceChildren(...photos.map((p, i) => {
      const x = h('button', { type: 'button', 'aria-label': t('Remove picture {n}', { n: i + 1 }) }, '×') as HTMLButtonElement;
      x.disabled = busy;
      x.onclick = () => { photos.splice(i, 1); refresh(); add.focus(); };
      return h('span', { role: 'listitem' }, h('img', { src: p.url, alt: t('Picture {n}', { n: i + 1 }) }), x);
    }));
    const parts = [...(text.value.trim() ? [t('your words')] : []),
      ...(photos.length ? [tn(photos.length, '{n} picture without camera or location data ({size})', '{n} pictures without camera or location data ({size})', { size: kb(photos.reduce((n, p) => n + p.bytes, 0)) })] : []),
      ...(o.link && link.value.trim() ? [t('what the page says')] : []), ...(o.also?.() ?? [])];
    sends.textContent = `${t('Sent')}: ${parts.join(', ') || t('your words')}. ${o.not} ${provider.taskDestination ?? provider.label}`;
  }

  async function addFiles(files: File[]): Promise<void> {
    error.textContent = '';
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
    if (running) return;
    error.textContent = '';
    const url = o.link ? link.value.trim() : '';
    const asked: Asked = {
      text: text.value.trim(), ...(url ? { link: url } : {}),
      ...(photos.length ? { photos: photos.map((p) => ({ type: 'image/jpeg' as const, data: p.data })) } : {}),
    };
    const missing = o.missing(asked);
    if (missing) { error.textContent = missing; text.focus(); return; }
    if (url && !/^https?:\/\//i.test(url)) { link.focus(); error.textContent = t('A link starts with https://'); return; }
    const own = running = new AbortController();
    let about = '';
    refresh();
    stop.focus();
    status.textContent = o.asking();
    const step = (e: TaskEvent) => {
      if (e.type === 'step') status.textContent = e.step === 'reading_link' ? t('Reading the page…') : e.step === 'checking' ? t('Checking the answer…') : e.step === 'fixing' ? t('Fixing what did not fit…') : o.asking();
      if (e.type === 'link') about = e.note ?? '';
    };
    try {
      const used = await o.ask(asked, provider, step, own.signal);
      if (!dialog.isConnected) return;
      if (used) { text.value = link.value = ''; photos = []; }
      if (about) error.textContent = about;
    } catch (e) {
      if (!own.signal.aborted && dialog.isConnected) error.textContent = e instanceof TaskFailure && e.code !== 'provider_failed' ? e.message : t('The AI could not make it: {why}', { why: (e as Error).message });
    } finally {
      running = null;
      status.textContent = '';
      if (dialog.isConnected) { refresh(); (result.hidden ? text : result).focus({ preventScroll: true }); }
    }
  }

  const watch = (what: 'doc' | 'selection' | 'model' | 'status') => {
    if (ed.opened !== house) return dialog.close();
    if (what === 'doc' || what === 'selection') o.changed?.(what);
  };
  const shut = () => { running?.abort(); ed.off(watch); dialog.remove(); current = null; o.closed?.(); };
  const leave = async () => { if (!(running || o.unsaved()) || await askYes(o.discard, t('Close'), true)) dialog.close(); };

  result.tabIndex = -1;
  form.onsubmit = (e) => { e.preventDefault(); void ask(); };
  text.onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); void ask(); } };
  text.oninput = link.oninput = refresh;
  add.onclick = () => file.click();
  file.onchange = () => { const list = [...(file.files ?? [])]; file.value = ''; void addFiles(list); };
  const images = (list: Iterable<File>) => [...list].filter((f) => f.type.startsWith('image/'));
  dialog.addEventListener('paste', (e) => { const list = images(e.clipboardData?.files ?? []); if (list.length && !running) { e.preventDefault(); void addFiles(list); } });
  dialog.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  dialog.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); if (!running) void addFiles(images(e.dataTransfer?.files ?? [])); });
  who.onchange = () => { provider = providers.find((p) => p.id === who.value)!; try { localStorage.setItem(PROVIDER_KEY, who.value); } catch { /* not kept */ } refresh(); };
  stop.onclick = () => running?.abort();
  close.onclick = leave;
  dialog.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); leave(); } });       // the editor's shortcuts stay out of it
  dialog.addEventListener('close', shut);
  ed.on(watch);
  current = { dialog, result, text, textLabel, go, error: (m) => { error.textContent = m; }, refresh, close: () => dialog.close() };
  document.body.append(dialog);
  dialog.show();
  refresh();
  text.focus();
  return current;
}
