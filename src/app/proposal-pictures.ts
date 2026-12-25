// The before-and-after plans under each group of the proposal card (#650). A picture is drawn when its place comes into
// view, one at a time, never while a button or finger is down, and kept per draft revision. proposal-pictures-logic.ts
// decides what is drawn; the SVG is shown as an image, so nothing the house file or the model wrote becomes markup.
import { groupPicture, changeWords, SITE, type GroupPicture } from './proposal-pictures-logic.ts';
import type { Proposal } from './proposals.ts';
import { t, tn } from './i18n.ts';

const CSS = `
.proposal-card .pr-pics { margin: 2px 0 4px; min-width: 0; }
.proposal-card .pr-pics > summary { font-weight: 400; font-size: 12px; color: var(--muted, #5b665f); }
.proposal-card .pr-pics-body { min-height: 24px; display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
.proposal-card .pr-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.proposal-card .pr-pair figure { margin: 0; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.proposal-card .pr-pair figcaption { font-size: 11px; color: var(--muted, #5b665f); }
.proposal-card img.pr-pic { display: block; width: 100%; height: auto; aspect-ratio: 4 / 3; box-sizing: border-box; border: 1px solid var(--line, #ccd); border-radius: 6px; background: #f1efe9; }
:root[data-theme=dark] .proposal-card img.pr-pic { filter: brightness(.82); }
`;

// one queue for every card: one picture per task, and none while the pointer is down (a drag must stay smooth)
const queue: (() => void)[] = [];
let timer: ReturnType<typeof setTimeout> | undefined, pressed = false, listening = false;
function pump(): void {
  timer = undefined;
  if (pressed) return;                 // the release starts it again
  queue.shift()?.();
  if (queue.length) timer = setTimeout(pump, 30);
}
const start = () => { if (queue.length && timer === undefined) timer = setTimeout(pump, 30); };
function listen(): void {
  if (listening) return;
  listening = true;
  addEventListener('pointerdown', () => { pressed = true; }, true);
  const released = () => { pressed = false; start(); };
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, released, true);
  addEventListener('blur', released);          // the window's own, not a field's
}

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

export interface Pictures {
  /** The element to put under a group, the same one as long as `revision` is; `draft` is the text it was checked on. */
  of(revision: string, draft: string, proposal: Proposal, group: string, open: boolean): HTMLElement;
  close(): void;
}

export function groupPictures(): Pictures {
  if (!document.getElementById('proposal-pictures-css')) {
    const s = node('style', '', CSS);
    s.id = 'proposal-pictures-css';
    document.head.append(s);
  }
  listen();
  const cache = new Map<string, GroupPicture | null>();      // by revision and group; null: could not be drawn
  const shown = new Map<string, { key: string; el: HTMLElement }>();
  const jobs = new WeakMap<Element, () => void>();
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      const job = jobs.get(e.target);
      if (job) { queue.push(job); start(); }
    }
  }, { rootMargin: '100px' });

  const fill = (holder: HTMLElement, body: HTMLElement, p: GroupPicture | null) => {
    holder.dataset.state = !p ? 'failed' : p.scopes.length ? 'drawn' : 'none';
    if (!p) return body.replaceChildren(node('small', '', t('The picture could not be drawn.')));
    if (!p.scopes.length) {
      const { list, more } = changeWords(p.objects);
      const words = list + (more ? ' ' + t('and {n} more', { n: more }) : '');
      // nothing to open: the sentence stands in its place
      return holder.replaceChildren(node('small', 'pr-nopic', words ? t('Nothing to see on the plan. Changes: {list}', { list: words }) : t('Nothing to see on the plan.')));
    }
    body.replaceChildren(...p.scopes.map((s) => {
      const where = s.scope === SITE ? t('Plot') : s.name;
      const names = (side: 'before' | 'after') => p.objects
        .filter((o) => o.change !== (side === 'before' ? 'added' : 'removed') && (s.scope === SITE ? !o.floor : o.floor === s.scope))
        .map((o) => o.id).slice(0, 8).join(', ');
      const figure = (side: 'before' | 'after') => {
        const img = node('img', 'pr-pic');
        const list = names(side);
        img.alt = (side === 'before' ? t('Plan before the change, {where}', { where }) : t('Plan after the change, {where}', { where })) + (list ? '. ' + t('Marked: {list}', { list }) : '');
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s[side])}`;
        img.dataset.side = side;
        const f = node('figure', '');
        f.append(node('figcaption', '', side === 'before' ? t('Before|proposal') : t('After|proposal')), img);
        return f;
      };
      const pair = node('div', 'pr-pair');
      pair.dataset.scope = s.scope;
      pair.append(figure('before'), figure('after'));
      const wrap = node('div', '');
      if (p.scopes.length > 1 || s.scope === SITE) wrap.append(node('small', '', where));
      wrap.append(pair);
      return wrap;
    }));
  };

  return {
    of(revision, draft, proposal, group, open) {
      const key = `${revision}|${proposal.revision}|${group}`, was = shown.get(group);
      if (was?.key === key) return was.el;
      const holder = node('details', 'pr-pics'), body = node('div', 'pr-pics-body');
      holder.open = (was?.el as HTMLDetailsElement | undefined)?.open ?? open;
      holder.dataset.group = group;
      holder.dataset.state = 'waiting';
      holder.append(node('summary', '', t('Before and after')), body);
      shown.set(group, { key, el: holder });
      if (cache.has(key)) fill(holder, body, cache.get(key)!);
      else {
        jobs.set(body, () => {
          if (shown.get(group)?.el !== holder || !holder.isConnected) return;
          const began = performance.now();
          let p: GroupPicture | null = null;
          try { p = groupPicture(draft, proposal, group); } catch (e) { console.warn('proposal picture', e); }
          holder.dataset.ms = String(Math.round(performance.now() - began));
          cache.set(key, p);
          if (cache.size > 60) cache.delete(cache.keys().next().value!);
          fill(holder, body, p);
        });
        seen.observe(body);
      }
      return holder;
    },
    close() { seen.disconnect(); cache.clear(); shown.clear(); },
  };
}
