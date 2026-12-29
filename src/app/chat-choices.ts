// The chat's model and its limit per answer (#274), for a provider that offers them: one line in the message form that
// opens. Both are kept in this browser, per provider; the prices and the models come from the server.
import { LIMITS, type ChatModel, type ChatRequest, type ProviderInfo, type TurnLimit } from '../agent/protocol.ts';
import { lang, msg, t } from './i18n.ts';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
const stored = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key: string, value: string | null) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* for this page only */ } };

const USES: Record<NonNullable<ChatModel['use']>, string> = {
  most: msg('Good for most questions and larger changes.'),
  quick: msg('Quicker and cheaper, good for everyday questions.'),
  simple: msg('Quickest and cheapest, for simple questions.'),
  hardest: msg('The most capable and the dearest, for the hardest questions.'),
};
/** $4, $0.10, $0.0123 */
export const dollars = (n: number) => {
  const digits = Number.isInteger(n) ? 0 : n < 0.01 ? 4 : 2;
  return '$' + n.toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
};
export const limitText = (l: TurnLimit) => ('usd' in l ? dollars(l.usd) : t('{n} tokens', { n: l.tokens.toLocaleString(lang) }));

export interface ChatChoices {
  element: HTMLDetailsElement;
  /** shows the provider's models and limit, or nothing if it has neither */
  offer(p: ProviderInfo | null): void;
  /** for the request; null when the limit typed is not a number (the field is shown) */
  take(): Pick<ChatRequest, 'model' | 'limit'> | null;
}

export function chatChoices(): ChatChoices {
  let provider: ProviderInfo | null = null, model: ChatModel | undefined;
  const line = el('summary');
  const pick = el('select', { 'aria-describedby': 'chat-model-note' });
  const about = el('p', { class: 'chat-choice-note', id: 'chat-model-note' });
  const limit = el('input', { type: 'number', inputmode: 'decimal', 'aria-describedby': 'chat-limit-note', placeholder: t('no limit') });
  const unit = el('span');
  const note = el('p', { class: 'chat-choice-note', id: 'chat-limit-note' });
  const models = el('label', {}, t('Model'), pick), limits = el('label', {}, t('Limit per answer'), el('span', { class: 'chat-limit' }, limit, unit));
  const element = el('details', { class: 'chat-choices' }, line, models, about, limits, note);

  const inMoney = () => !!model?.price;
  const key = (what: string) => `home-studio:chat-${what}:${provider!.id}`;
  const limitKey = () => key(inMoney() ? 'limit-usd' : 'limit-tokens');
  const bounds = () => (inMoney() ? [LIMITS.minUsd, LIMITS.maxUsd] as const : [LIMITS.minTokens, LIMITS.maxTokens] as const);
  /** what is in the field, within what the server takes; undefined = none */
  function value(): number | undefined {
    const n = limit.value === '' ? NaN : Number(limit.value), [min, max] = bounds();
    if (!(n > 0)) return undefined;
    const within = Math.min(max, Math.max(min, n));
    return inMoney() ? within : Math.floor(within);
  }
  const asLimit = (n: number): TurnLimit => (inMoney() ? { usd: n } : { tokens: n });

  function show(): void {
    const n = provider?.limits ? value() : undefined;
    line.textContent = [...(model ? [model.label] : []), ...(provider?.limits ? [n === undefined ? t('no limit per answer') : t('at most {limit} per answer', { limit: limitText(asLimit(n)) })] : [])].join(' · ');
  }
  function showModel(): void {
    const p = model?.price, use = model?.use && USES[model.use];
    const each = p && { in: dollars(p.input), out: dollars(p.output) };
    const cost = !each ? t('Its price is not known here.')
      : p.from ? t('From {in} in and {out} out per million tokens; more for long conversations.', each) : t('{in} in and {out} out per million tokens.', each);
    about.textContent = [...(use ? [t(use)] : []), cost].join(' ');
    // the unit follows the model; each unit keeps its own number
    const [min, max] = bounds();
    limit.min = String(min); limit.max = String(max); limit.step = inMoney() ? 'any' : '1';
    unit.textContent = inMoney() ? t('US dollars') : t('tokens');
    limit.value = stored(limitKey()) ?? '';
    const kept = value();
    limit.value = kept === undefined ? '' : String(kept);
    note.textContent = t('The answer ends when this is reached, and says so. It is checked before each step, so the last step can go a little over. Empty: no limit.');
    show();
  }
  pick.onchange = () => {
    model = provider?.models?.find((m) => m.id === pick.value);
    store(key('model'), model && !model.default ? model.id : null);      // the usual one stays whatever the server uses
    showModel();
  };
  limit.oninput = show;
  limit.onchange = () => {
    if (limit.validity.badInput) return;
    const n = value();
    limit.value = n === undefined ? '' : String(n);
    store(limitKey(), n === undefined ? null : String(n));
    show();
  };
  // Enter in the field keeps the limit; it does not send the message
  limit.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); limit.onchange?.(e); } };

  return {
    element,
    offer(p) {
      element.hidden = !p || !(p.models?.length || p.limits);
      if (p === provider) return;
      provider = p;
      if (!p || element.hidden) return;
      const last = stored(key('model'));
      model = p.models?.find((m) => m.id === last) ?? p.models?.find((m) => m.default) ?? p.models?.[0];
      pick.replaceChildren(...(p.models ?? []).map((m) => el('option', { value: m.id }, m.label)));
      if (model) pick.value = model.id;
      models.hidden = about.hidden = !p.models?.length;
      limits.hidden = note.hidden = !p.limits;
      showModel();
    },
    take() {
      if (!provider || element.hidden) return {};
      if (limit.validity.badInput) { element.open = true; limit.reportValidity(); limit.focus(); return null; }
      const n = provider.limits ? value() : undefined;
      return { ...(model ? { model: model.id } : {}), ...(n !== undefined ? { limit: asLimit(n) } : {}) };
    },
  };
}
