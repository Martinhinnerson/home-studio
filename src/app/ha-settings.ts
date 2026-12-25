// The Home Assistant settings dialog: the URL and a long-lived access token, a connection test, and saving
// to the dev server's local config (~/.config/home-studio/ha.json, mode 0600). The token field is
// write-only: the page never gets the saved token back, it only shows that one is saved.
//
//   import { openHaSettings } from './ha-settings.ts';  menuItem.onclick = () => openHaSettings();

import { haEntities, haSave, haStatus, haTest, type HaStatus } from './ha-data.ts';
import { t } from './i18n.ts';

const CSS = `
dialog.ha-settings{border:1px solid #bbb;border-radius:8px;padding:16px 18px;width:min(440px,92vw);font:13px/1.4 system-ui,sans-serif;color:#222}
dialog.ha-settings::backdrop{background:rgba(0,0,0,.25)}
dialog.ha-settings h2{font-size:15px;margin:0 0 10px}
dialog.ha-settings label{display:block;margin:8px 0 2px;font-weight:600}
dialog.ha-settings input{width:100%;box-sizing:border-box;padding:5px 7px;font:inherit}
dialog.ha-settings .ha-hint{color:#666;font-size:12px;margin-top:2px}
dialog.ha-settings .ha-msg{min-height:1.4em;margin:10px 0 4px;white-space:pre-wrap}
dialog.ha-settings .ha-msg.ok{color:#1a6b2f}
dialog.ha-settings .ha-msg.err{color:#b3261e}
dialog.ha-settings .ha-buttons{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}
dialog.ha-settings button{font:inherit;padding:4px 12px}
`;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return e;
}

/** Opens the settings dialog. Resolves with the status when it closes (null without the dev server's API). */
export async function openHaSettings(): Promise<HaStatus | null> {
  if (!document.getElementById('ha-settings-style')) {
    const s = h('style', { id: 'ha-settings-style' });
    s.textContent = CSS;
    document.head.append(s);
  }
  document.getElementById('ha-settings')?.remove();
  let status = await haStatus();
  const dlg = h('dialog', { id: 'ha-settings', class: 'ha-settings', 'aria-labelledby': 'ha-settings-title' });
  dlg.append(h('h2', { id: 'ha-settings-title' }, t('Home Assistant')));
  const url = h('input', { id: 'ha-url', type: 'url', placeholder: 'http://homeassistant.local:8123', autocomplete: 'off', spellcheck: 'false' });
  const token = h('input', { id: 'ha-token', type: 'password', autocomplete: 'off', spellcheck: 'false' });
  const msg = h('div', { class: 'ha-msg', role: 'status', 'aria-live': 'polite' });
  const test = h('button', { type: 'button', id: 'ha-test' }, t('Test connection'));
  const save = h('button', { type: 'button', id: 'ha-save' }, t('Save'));
  const close = h('button', { type: 'button', id: 'ha-close' }, t('Close'));
  const tlabel = h('label', { for: 'ha-token' }, t('Long-lived access token'));
  dlg.append(h('label', { for: 'ha-url' }, 'URL'), url, tlabel, token,
    h('div', { class: 'ha-hint' }, t('Create one in Home Assistant under your profile, Security. It stays on this computer, in the dev server\'s settings file; the editor only reads from Home Assistant.')),
    msg, h('div', { class: 'ha-buttons' }));
  dlg.querySelector('.ha-buttons')!.append(test, save, close);

  const say = (text: string, kind: '' | 'ok' | 'err' = '') => { msg.textContent = text; msg.className = `ha-msg ${kind}`; };
  const show = (s: HaStatus | null) => {
    if (!s) { say(t('This server has no Home Assistant connection (only the development server has one).'), 'err'); for (const b of [test, save]) b.disabled = true; return; }
    url.value = url.value || s.url || '';
    token.value = '';
    token.placeholder = s.tokenSaved ? t('saved|token') : t('paste the token');
    token.dataset.saved = String(s.tokenSaved);
    if (s.source === 'env') say(t('Using HA_URL and HA_TOKEN from the environment. Saved settings apply when those are not set.'));
    else if (s.error) say(s.error, 'err');
    else if (s.connected) say(s.haVersion ? t('Connected to Home Assistant {version}: {n} entities.', { version: s.haVersion, n: s.count! }) : t('Connected: {n} entities.', { n: s.count! }), 'ok');
    else if (s.configured) say(t('Saved. Not connected yet.'));
    else say(t('Not configured.'));
  };
  show(status);

  const busy = async (b: HTMLButtonElement, f: () => Promise<void>) => {
    test.disabled = save.disabled = true;
    const label = b.textContent;
    b.textContent = '…';
    try { await f(); } catch (e) { say((e as Error).message, 'err'); } finally { test.disabled = save.disabled = false; b.textContent = label; }
  };
  test.onclick = () => busy(test, async () => {
    say(t('Connecting…'));
    const r = await haTest(url.value, token.value);
    say(r.haVersion ? t('Connected to Home Assistant {version}: {n} entities in {areas} areas.', { version: r.haVersion, n: r.entities, areas: r.areas }) : t('Connected: {n} entities in {areas} areas.', { n: r.entities, areas: r.areas }), 'ok');
  });
  save.onclick = () => busy(save, async () => {
    status = await haSave(url.value, token.value);
    token.value = '';
    const snap = await haEntities(true);
    status = await haStatus();
    show(status);
    if (snap) say(t('Saved and connected: {n} entities.', { n: snap.entities.length }), 'ok');
    else if (!status?.error) say(t('Saved, but the entities could not be read.'), 'err');
  });
  dlg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.target === url || e.target === token)) { e.preventDefault(); save.click(); } });
  document.body.append(dlg);
  dlg.showModal();
  (url.value ? token : url).focus();
  return new Promise((resolve) => {
    close.onclick = () => dlg.close();
    dlg.addEventListener('close', () => { dlg.remove(); resolve(status); }, { once: true });
  });
}
