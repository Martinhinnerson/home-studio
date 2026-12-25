// A phone held sideways (#627): the side panel is a sheet from the right, closed at first, behind one button
// (landscape.css places it). phone-sheet.ts passes what opens and lowers the portrait sheet on to it, so the
// same choices open and close this one. Escape closes it.
import { t } from './i18n.ts';
import { SHORT_TOUCH } from './panel-layout.ts';

export interface SideSheet { active(): boolean; show(on: boolean): void }

export function installSideSheet(main: HTMLElement, changed: () => void): SideSheet {
  const short = matchMedia(SHORT_TOUCH);
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'side-handle';
  b.innerHTML = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  b.setAttribute('aria-controls', 'panel');
  main.append(b);
  const open = () => main.classList.contains('side-open');
  const show = (on: boolean) => {
    main.classList.toggle('side-open', on);
    b.setAttribute('aria-expanded', String(on));
    b.title = on ? t('Hide panel') : t('Show panel');
    b.setAttribute('aria-label', b.title);
  };
  show(false);
  b.onclick = () => show(!open());
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !short.matches || !open() || document.querySelector('dialog[open]')) return;
    if ((e.target as Element).closest?.('input, select, textarea')) return;      // the field's own Escape first
    e.preventDefault();
    e.stopPropagation();
    show(false);
  }, true);
  // turned either way: closed, and the tool list shut
  short.addEventListener('change', () => {
    show(false);
    document.getElementById('tools-more')?.setAttribute('aria-expanded', 'false');
    changed();
  });
  return { active: () => short.matches, show };
}
