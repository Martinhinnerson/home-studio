// The display buttons and the rows of the Show list (#581, #755): their name, shortcut and what they do, shown at once under the pointer and
// on keyboard focus, which the browser's own tooltip does not do. The words are the button's `title` (key-labels.ts
// writes the key there), held aside while the tip shows so that the two do not lie over each other. Mouse and
// keyboard only: the phone's layout is its own.

/** "Name: what it does (K)" as [name, keys, what]. */
export function tipParts(title: string, label: string): { name: string; keys: string; what: string } {
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(title);
  const text = m ? m[1]! : title, keys = m ? m[2]! : '';
  const colon = text.indexOf(': ');
  if (colon > 0) return { name: text.slice(0, colon), keys, what: text.slice(colon + 2) };
  return label && text !== label ? { name: label, keys, what: text } : { name: text, keys, what: '' };
}

export function mountDisplayTips(...roots: HTMLElement[]): void {
  const tip = document.createElement('div');
  tip.id = 'display-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);
  let at: HTMLElement | null = null, held = '', escaped = false;

  const hide = () => {
    if (!at) return;
    if (!at.hasAttribute('title')) at.title = held;
    at.removeAttribute('aria-describedby');
    at = null;
    tip.hidden = true;
  };
  const show = (b: HTMLElement) => {
    if (at === b) return;
    hide();
    if (!b.title || b.closest<HTMLDetailsElement>('summary')?.parentElement?.hasAttribute('open')) return;
    at = b;
    held = b.title;
    b.removeAttribute('title');
    b.setAttribute('aria-describedby', tip.id);
    const { name, keys, what } = tipParts(held, b.getAttribute('aria-label') ?? '');
    const head = document.createElement('b'), body = document.createElement('span');
    head.textContent = name;
    if (keys) head.append(Object.assign(document.createElement('kbd'), { textContent: keys }));
    body.textContent = what;
    tip.replaceChildren(head, ...(what ? [body] : []));
    tip.hidden = false;
    // beside the column of buttons, level with this one, and inside the window
    const r = b.getBoundingClientRect(), x = (roots.find((c) => c.contains(b)) ?? b).getBoundingClientRect();
    tip.style.left = `${Math.max(8, x.left - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.max(8, Math.min(innerHeight - tip.offsetHeight - 8, r.top + r.height / 2 - tip.offsetHeight / 2))}px`;
  };

  const own = (e: Event) => (e.target as Element).closest?.<HTMLElement>('button, summary') ?? null;
  for (const root of roots) {
  root.addEventListener('pointerover', (e) => { const b = own(e); if (b && (e as PointerEvent).pointerType === 'mouse') show(b); });
  root.addEventListener('pointerout', (e) => { if (at && own(e) === at && !at.contains(e.relatedTarget as Node)) hide(); });
  root.addEventListener('focusin', (e) => { const b = own(e); if (!escaped && b?.matches(':focus-visible')) show(b); });
  root.addEventListener('focusout', hide);
  root.addEventListener('click', hide);
  }
  window.addEventListener('keydown', (e) => {      // before the Show list takes the key
    if (e.key !== 'Escape') return;
    hide();
    escaped = true;                                   // the button the focus goes back to stays quiet
    setTimeout(() => { escaped = false; });
  }, true);
}
