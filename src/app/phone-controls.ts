// What floats over the plan on a phone (#577). The option bar is one row: what does not fit is behind a button
// at its end. The display buttons are behind one button in the view's top corner. touch.css shows both only on
// a small touch screen; elsewhere their buttons are not shown and nothing changes.
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { SHORT_TOUCH } from './panel-layout.ts';
import { installToolRow } from './tool-row.ts';

const svg = (d: string) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

export function installPhoneControls(ed: Editor, view: HTMLElement): void {
  displayToggle(view);
  barMore(ed, view);
  installToolRow(document.querySelector<HTMLElement>('#tools')!);
}

function displayToggle(view: HTMLElement): void {
  const options = view.querySelector<HTMLElement>('#display-options')!;
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'display-toggle';
  b.className = 'float';
  b.innerHTML = svg('M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6');
  b.title = t('View options');
  b.setAttribute('aria-label', t('View options'));
  b.setAttribute('aria-controls', 'display-options');
  options.before(b);
  const open = () => options.classList.contains('open');
  const show = (on: boolean) => {
    options.classList.toggle('open', on);
    b.setAttribute('aria-expanded', String(on));
  };
  show(false);
  b.onclick = () => show(!open());
  matchMedia(SHORT_TOUCH).addEventListener('change', () => show(false));     // turned (#627)
  // a press on the drawing or elsewhere closes it; its own switches do not
  document.addEventListener('pointerdown', (e) => { if (open() && !options.contains(e.target as Node) && !b.contains(e.target as Node)) show(false); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open()) { e.preventDefault(); e.stopPropagation(); show(false); b.focus(); } }, true);
}

function barMore(ed: Editor, view: HTMLElement): void {
  const bar = view.querySelector<HTMLElement>('#context-bar')!;
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'bar-more';
  bar.append(b);
  const set = (all: boolean) => {
    bar.classList.toggle('all', all);
    b.setAttribute('aria-expanded', String(all));
    const label = all ? t('Fewer options') : t('All options');
    if (b.title !== label) { b.title = label; b.setAttribute('aria-label', label); b.innerHTML = svg(all ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'); }
  };
  set(false);
  let queued = false;
  // is anything cut off? Measured without the button, which itself takes room.
  const measure = () => {
    queued = false;
    const all = bar.classList.contains('all');
    bar.classList.remove('has-more', 'all');
    const more = bar.scrollHeight > bar.clientHeight + 4;
    if (!more) set(false);
    else { bar.classList.add('has-more'); set(all); }
  };
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(measure); } };
  b.onclick = () => { set(!bar.classList.contains('all')); bar.scrollTop = 0; };
  // another tool or another selection starts on one row again
  let was = '';
  new MutationObserver((list) => {
    const tool = bar.dataset.tool ?? '';
    if (tool !== was) { was = tool; set(false); }
    // the classes set here are not a change to measure again
    if (list.some((m) => m.target !== b && !(m.target === bar && m.attributeName === 'class') && !b.contains(m.target))) later();
  }).observe(bar, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class', 'data-tool', 'disabled'] });
  ed.on((what) => { if (what === 'selection') { set(false); later(); } });
  new ResizeObserver(later).observe(view);
  later();
}
