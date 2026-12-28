// What was on the screen, for a problem report (#873): the words, and what must never go with them. Pure, for tests.
import { t } from './i18n.ts';

export interface Screen {
  size: [number, number]; language: string; tab?: string; tool?: string;
  dialog?: string; menu?: string; clicked?: string;
  messages: string[];
  /** A short message that has gone again, and how many seconds ago it came. */
  gone?: { text: string; seconds: number };
}

const MOST_MESSAGES = 15, MOST_TEXT = 300, MOST_ALL = 4000;
const DOMAINS = 'alarm_control_panel|automation|binary_sensor|button|calendar|camera|climate|cover|device_tracker|event|fan|group|humidifier|image|input_[a-z]+|lawn_mower|light|lock|media_player|number|person|remote|scene|script|select|sensor|siren|switch|todo|update|vacuum|valve|water_heater|weather|zone';

/** One visible text, without what a public report must not carry: the house's names, entity ids, addresses, paths, keys. */
export function redact(text: string, names: string[] = []): string {
  let out = text.replace(/\s+/g, ' ').trim()
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '(address)')
    .replace(/\S+@\S+\.\w+/g, '(address)')
    .replace(/(^|[\s"“'(])(~|\/Users|\/home|[A-Z]:\\)[^\s"”')]*/g, '$1(path)')
    .replace(/\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b/g, '(address)')
    .replace(new RegExp(`\\b(${DOMAINS})\\.[a-z0-9_]+`, 'g'), '(entity)')
    .replace(/[A-Za-z0-9_.-]{32,}/g, '(hidden)');
  for (const n of [...names].filter((n) => n.trim().length > 2).sort((a, b) => b.length - a.length)) out = out.split(n).join('(house)');
  return out.length > MOST_TEXT ? `${out.slice(0, MOST_TEXT)}…` : out;
}

/** The text shown in the form and added to the report, the same both times. */
export function screenText(s: Screen, names: string[] = []): string {
  const clean = (v: string) => redact(v, names);
  const lines = [t('On the screen:'), t('Window {w} × {h}, language {language}', { w: s.size[0], h: s.size[1], language: s.language })];
  if (s.tab) lines.push(t('Open tab: {name}', { name: clean(s.tab) }));
  if (s.tool) lines.push(t('Tool: {name}', { name: clean(s.tool) }));
  if (s.dialog) lines.push(t('Dialog: {name}', { name: clean(s.dialog) }));
  if (s.menu) lines.push(t('Open menu: {name}', { name: clean(s.menu) }));
  if (s.clicked) lines.push(t('Last clicked: {what}', { what: clean(s.clicked) }));
  const said = [...new Set(s.messages.map(clean).filter(Boolean))];
  if (said.length) lines.push(t('Messages and notices:'), ...said.slice(0, MOST_MESSAGES).map((m) => `- ${m}`));
  if (said.length > MOST_MESSAGES) lines.push(t('and {n} more', { n: said.length - MOST_MESSAGES }));
  if (s.gone) lines.push(t('{n} s before: {text}', { n: s.gone.seconds, text: clean(s.gone.text) }));
  return lines.join('\n').slice(0, MOST_ALL);
}
