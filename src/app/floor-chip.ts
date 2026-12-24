// #481: on a phone the floor list (#floors) is a popover behind one chip that names the current floor, with
// buttons that step one level up or down. The list's own buttons do the work; the desktop shows the list as before.
import { t } from './i18n.ts';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;

/** Wires the chip once; call the returned function after every redraw of #floors. */
export function mountFloorChip(): () => void {
  const list = $('#floors'), chip = $('#floor-chip'), current = $('#floor-current');
  const up = $<HTMLButtonElement>('#floor-up'), down = $<HTMLButtonElement>('#floor-down'), name = current.querySelector('.name')!;
  const buttons = () => [...list.querySelectorAll('button')];
  const chosen = () => buttons().findIndex((b) => b.classList.contains('on'));
  const open = () => list.classList.contains('open');
  const show = (on: boolean, refocus = false) => {
    list.classList.toggle('open', on);
    current.setAttribute('aria-expanded', String(on));
    if (on) (buttons()[chosen()] ?? buttons()[0])?.focus();
    else if (refocus) current.focus();
  };
  // the list runs from the top level down, so one up is the button before the chosen one
  const step = (by: number) => buttons()[chosen() + by]?.click();
  current.onclick = () => show(!open());
  up.onclick = () => step(-1);
  down.onclick = () => step(1);
  list.addEventListener('click', () => { if (open()) show(false, true); });
  list.addEventListener('keydown', (e) => {
    const all = buttons(), i = all.indexOf(e.target as HTMLButtonElement);
    const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null;
    if (!open() || to === null) return;
    e.preventDefault(); e.stopPropagation();   // not a nudge of the selection or a pan
    all[Math.max(0, Math.min(all.length - 1, to))]?.focus();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open()) { e.preventDefault(); e.stopPropagation(); show(false, true); } }, true);
  const outside = (n: Node) => !list.contains(n) && !chip.contains(n);
  document.addEventListener('pointerdown', (e) => { if (open() && outside(e.target as Node)) show(false); }, true);
  for (const el of [list, chip]) el.addEventListener('focusout', (e) => { if (open() && e.relatedTarget && outside(e.relatedTarget as Node)) show(false); });
  matchMedia('(max-width: 820px)').addEventListener('change', () => show(false));

  return () => {
    const all = buttons(), i = chosen(), label = all[i]?.textContent ?? '';
    chip.hidden = !all.length;
    name.textContent = label;
    current.setAttribute('aria-label', t('Floor: {name}', { name: label }));
    current.title = label;
    up.disabled = i <= 0;
    down.disabled = i < 0 || i === all.length - 1;
    if (!all.length) show(false);
  };
}
