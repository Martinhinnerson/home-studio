// The published site's view page (#645, view.html; tools/site.ts writes it): shows a shared view from a link or from
// a file. The file is untrusted (link.ts). What is shown is this site's own page code with the checked data, in a
// sandboxed frame: that frame has an origin of its own, so it cannot reach the editor's drafts or settings even if
// something in the viewer let a text through as markup. This page itself reads and writes no storage.
import { words as SV } from '../app/lang/sv.ts';
import { VIEW_ERRORS, VIEW_WORDS } from '../app/view-words.ts';
import { singleFile } from './files.ts';
import { checkLink, extractData, fetchShare, linkFromHash, MAX_BYTES, ShareError, validateShare, type Why } from './link.ts';
import type { ShareModel } from './model.ts';

const lang = /^sv\b/i.test(navigator.languages?.[0] ?? navigator.language) ? 'sv' : 'en';
document.documentElement.lang = lang;
const t = (s: string, vars: Record<string, string | number> = {}) =>
  (lang === 'sv' ? SV[s] ?? s : s).replace(/\{(\w+)\}/g, (m, k) => String(vars[k] ?? m));
document.title = t(VIEW_WORDS.title);

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}

// The page's own code, fetched at once: before the policy is narrowed, and while the site is surely the same version.
const runtime = fetch('api/share-runtime').then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.text(); });
runtime.catch(() => {});

const app = document.getElementById('app')!;
const alert = h('p', { role: 'alert' });
const status = h('p', { role: 'status' });
const fail = (why: Why | 'viewer', vars: Record<string, string | number> = {}) => {
  status.textContent = '';
  alert.textContent = t(VIEW_ERRORS[why], { size: MAX_BYTES / 1024 / 1024, ...vars });
};

/** From here on the page may connect to that one site and nowhere else (a second policy can only take away). */
function onlyTo(url: URL): void {
  document.head.append(h('meta', { 'http-equiv': 'Content-Security-Policy', content: `connect-src ${url.origin} blob:` }));
}

async function show(model: ShareModel, from: string): Promise<void> {
  let html: string;
  try { html = singleFile(model, await runtime); } catch { fail('viewer'); return; }
  // its name tells the frame which language this page is in, so the two never differ (page.ts)
  const frame = h('iframe', { name: `home-studio-view:${lang}`, sandbox: 'allow-scripts allow-forms allow-pointer-lock', title: t(VIEW_WORDS.view), referrerpolicy: 'no-referrer' });
  frame.srcdoc = html;
  const another = h('a', { href: 'view.html' }, t(VIEW_WORDS.another));
  another.onclick = (e) => { e.preventDefault(); history.replaceState(null, '', location.pathname); location.reload(); };
  app.className = 'showing';
  app.replaceChildren(h('div', { class: 'bar' }, h('span', { class: 'from' }, from), another), frame);
}

/** A file the person chose: no connection is made for it. */
async function openFile(file: File): Promise<void> {
  alert.textContent = '';
  status.textContent = t(VIEW_WORDS.opening);
  if (file.size > MAX_BYTES) return fail('large');
  let model: ShareModel;
  try {
    const data = extractData(await file.text());
    if (data === 'folder') return fail('folder');
    model = validateShare(data);
  } catch { return fail('notshare'); }
  await show(model, t(VIEW_WORDS.fromFile));
}

function picker(): HTMLElement {
  const input = h('input', { type: 'file', accept: '.html,.htm,.js', name: 'file' });
  input.onchange = () => { const f = input.files?.[0]; if (f) void openFile(f); };
  return h('label', {}, t(VIEW_WORDS.choose), input);
}

function start(): void {
  const given = linkFromHash(location.hash);
  const card = h('main', {}, h('h1', {}, t(VIEW_WORDS.title)));
  app.replaceChildren(card);
  let url: URL | null = null;
  if (given !== null) try { url = checkLink(given); } catch { fail('link'); }
  if (url) {
    const to = url, host = to.host;
    const open = h('button', { type: 'button', class: 'primary' }, t(VIEW_WORDS.open));
    open.onclick = async () => {
      open.disabled = true;
      alert.textContent = '';
      status.textContent = t(VIEW_WORDS.opening);
      await runtime.catch(() => {});
      onlyTo(to);
      let model: ShareModel;
      try { model = await fetchShare(to); } catch (e) {
        const err = e instanceof ShareError ? e : new ShareError('notshare');
        open.disabled = false;
        return fail(err.why, { host, status: err.status });
      }
      await show(model, t(VIEW_WORDS.fromHost, { host }));
    };
    const [before, after] = t(VIEW_WORDS.from).split('{host}');
    card.append(h('p', { class: 'source' }, before ?? '', h('strong', {}, host), after ?? ''), h('p', {}, t(VIEW_WORDS.wait)), open, status, alert, picker());
  } else {
    const input = h('input', { type: 'url', name: 'link', placeholder: 'https://' });
    const form = h('form', {}, h('label', {}, t(VIEW_WORDS.link), input), h('button', { type: 'submit' }, t(VIEW_WORDS.go)));
    form.onsubmit = (e) => { e.preventDefault(); if (input.value.trim()) location.hash = 'view=' + encodeURIComponent(input.value.trim()); };
    card.append(h('p', {}, t(VIEW_WORDS.intro)), picker(), form, status, alert);
  }
}

addEventListener('hashchange', () => location.reload());
start();
