// What floats over the plan on a phone (#577). The option bar is one row: what does not fit is behind a button
// at its end. touch.css shows it only on a small touch screen; elsewhere it is not shown and nothing changes.
// The view's own buttons are Show and Studies there, the rest at the foot of Show (show-list.ts, #755).
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { installToolRow } from './tool-row.ts';

const svg = (d: string) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

export function installPhoneControls(ed: Editor, view: HTMLElement): void {
  barMore(ed, view);
  installToolRow(document.querySelector<HTMLElement>('#tools')!);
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
