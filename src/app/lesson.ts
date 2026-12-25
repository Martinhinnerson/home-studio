// The practice lesson card (#402): a checklist that ticks itself from the practice house. Progress (and the
// practice house itself, to resume it) is kept in the browser, never in the YAML.
import { askYes } from './ask-dialog.ts';
import type { Editor } from './editor.ts';
import { houseSteps, PRACTICE_HOUSE, PRACTICE_LABEL, STEPS, type StepId } from './lesson-steps.ts';
import { openRoomDialog } from './room-dialog.ts';
import { t } from './i18n.ts';

const KEY = 'home-studio:lesson';
interface Saved { open: boolean; text?: string; seen3d?: boolean }

export interface LessonHost {
  ed: Editor;
  /** Open the text as a house, after the usual question about unsaved changes. False: not opened. */
  open(text: string, label: string): boolean | Promise<boolean>;
  setTool(name: string): void;
  setView(mode: 'plan' | 'floor'): void;
  furniture(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
}

export function mountLesson(host: LessonHost): void {
  const { ed } = host;
  let saved: Saved = { open: false };
  try { saved = { ...saved, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { /* storage unavailable or old */ }
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* progress lasts for this page */ } };
  const practising = () => !!ed.doc && ed.source?.label === PRACTICE_LABEL;

  const card = el('aside', { id: 'lesson' });
  card.setAttribute('aria-label', t('Practice lesson'));
  let drawn = '';

  function done(): Record<StepId, boolean> {
    const s = houseSteps(ed.raw);
    if (s.room && ed.vp.mode === 'floor' && !saved.seen3d) { saved.seen3d = true; keep(); }
    return { ...s, view3d: !!saved.seen3d };
  }

  function show(id: StepId): void {
    if (id === 'view3d') return host.setView('floor');
    host.setView('plan');
    if (id === 'room' || id === 'second') {
      host.setTool('rooms');
      if (id === 'second' && ed.selection?.kind !== 'room') {
        const sel = ed.selectionFrom({ src: `${ed.floorId}.rooms[0]` });
        if (sel) ed.select(sel);
      }
      openRoomDialog(ed);
    } else if (id === 'door' || id === 'window') {
      host.setTool('openings');
      document.querySelector<HTMLButtonElement>(`#op-kinds [data-value="${id}"]`)?.click();
    } else host.furniture();
  }

  function render(): void {
    if (practising() && ed.raw) {
      const text = ed.doc!.toString();
      if (saved.text !== text) { saved.text = text; keep(); }
    }
    const visible = saved.open && practising();
    if (!visible) {
      if (card.isConnected) { card.remove(); drawn = ''; ed.vp.resize(); }
      return;
    }
    const state = done(), next = STEPS.find((s) => !state[s.id]);
    const key = STEPS.map((s) => +state[s.id]).join('');
    if (card.isConnected && key === drawn) return;
    drawn = key;
    const count = STEPS.filter((s) => state[s.id]).length;
    const focused = card.contains(document.activeElement) ? (document.activeElement as HTMLElement).id : '';
    const close = el('button', { type: 'button', id: 'lesson-close', className: 'ghost', textContent: '×', title: t('Close the lesson (resume it from Help or the start screen)') });
    close.setAttribute('aria-label', t('Close the lesson'));
    close.onclick = () => { saved.open = false; keep(); render(); };
    const list = el('ol');
    for (const s of STEPS) {
      const li = el('li', { className: state[s.id] ? 'done' : s === next ? 'now' : '' }, el('span', { className: 'fr-tick', textContent: state[s.id] ? '✓' : '' }), el('b', { textContent: s.title }));
      li.dataset.step = s.id;
      li.dataset.done = String(state[s.id]);
      if (s === next) {
        li.setAttribute('aria-current', 'step');
        const go = el('button', { type: 'button', id: 'lesson-show', textContent: t('Show me') });
        go.onclick = () => show(s.id);
        li.append(el('p', { textContent: s.text }), go);
      }
      list.append(li);
    }
    const status = el('span', { className: 'fr-count', textContent: t('{count} of {total}', { count, total: STEPS.length }) });
    status.setAttribute('role', 'status');
    const restart = el('button', { type: 'button', id: 'lesson-restart', className: 'link', textContent: t('Start over') });
    restart.onclick = async () => {
      if (!await askYes(t('Start the lesson over? The practice house is emptied.'), t('Start over'), true)) return;
      saved = { open: true };
      keep();
      if (await host.open(PRACTICE_HOUSE, PRACTICE_LABEL)) render();
    };
    card.replaceChildren(el('header', {}, el('strong', { textContent: t('Practice lesson') }), status, close), list,
      ...(next ? [] : [el('p', { className: 'fr-well', textContent: t('That is all of it. Start your own from File › New house.') })]),
      restart);
    if (!card.isConnected) { document.getElementById('work')!.prepend(card); ed.vp.resize(); }
    if (focused) card.querySelector<HTMLElement>(`#${focused}`)?.focus();
  }

  async function start(): Promise<void> {
    if (!practising() && !await host.open(saved.text ?? PRACTICE_HOUSE, PRACTICE_LABEL)) return;
    saved.open = true;
    keep();
    drawn = '';
    render();
  }

  window.addEventListener('home-studio:lesson', start);
  const startButton = document.getElementById('start-lesson');
  if (startButton) startButton.onclick = start;
  ed.on(render);
  // switching view changes no house: watch the view buttons
  new MutationObserver(render).observe(document.getElementById('views')!, { subtree: true, attributeFilter: ['class'] });
  render();
}
