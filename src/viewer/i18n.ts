// The viewer's few words (labels, tags, the weather chip), ported from ha-home-studio's i18n.js (#78).
//
// English strings double as keys: t('Basement') gives the word in the current language, or the English
// text when there is none. The viewer ships no dictionaries: a host adds its own with addWords() (the
// card passes its Swedish one), and sets the language from MountOptions.language or its own settings.

type Dict = Record<string, string>;
const LANGS: Record<string, Dict> = {};
let lang: string | null = null;

function detect(): string {
  const doc = typeof document !== 'undefined' && document.documentElement && document.documentElement.lang;
  const nav = typeof navigator !== 'undefined' && navigator.language;
  return String(doc || nav || 'en').toLowerCase();
}

/** A host's words for a language (merged into what was added before). */
export function addWords(language: string, dict: Dict): void {
  const k = language.toLowerCase().split('-')[0]!;
  LANGS[k] = { ...(LANGS[k] ?? {}), ...dict };
}

export function setLanguage(l: string | null | undefined): void {
  lang = l ? String(l).toLowerCase() : null;
}

/** As the card does: the config's language wins, else Home Assistant's. */
export function languageFromHass(hass: { locale?: { language?: string }; language?: string } | null | undefined, config?: { language?: string } | null): void {
  if (config && config.language) return setLanguage(config.language);
  const l = hass && ((hass.locale && hass.locale.language) || hass.language);
  if (l) setLanguage(l);
}

export function language(): string { return (lang || detect()).split('-')[0]!; }

/** The BCP 47 tag used for number formatting. */
export function locale(): string { return lang || detect(); }

export function t(text: string, vars?: Record<string, unknown>): string {
  const dict = LANGS[language()];
  let s = (dict && dict[text]) || text;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => String(vars[k] ?? m));
  return s;
}

/** A number in the current locale with at most `dec` decimals (and a real minus sign). */
export function num(v: unknown, dec = 0, min = 0): string {
  return Number(v).toLocaleString(locale(), { maximumFractionDigits: dec, minimumFractionDigits: min }).replace('-', '−');
}

const WX: Record<string, string> = {
  'sunny': 'Sunny', 'clear-night': 'Clear', 'partlycloudy': 'Partly cloudy', 'cloudy': 'Cloudy', 'fog': 'Fog',
  'rainy': 'Rain', 'pouring': 'Pouring', 'snowy': 'Snow', 'snowy-rainy': 'Sleet', 'hail': 'Hail', 'lightning': 'Thunder',
  'lightning-rainy': 'Thunder and rain', 'windy': 'Windy', 'windy-variant': 'Windy', 'exceptional': 'Exceptional weather',
};
export function weatherName(cond: string): string { return WX[cond] ? t(WX[cond]!) : cond; }

/** Compass points, clockwise from north, for wind directions. */
export function compass(i: number): string { return t(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][i % 8]!); }

export function monthShort(i: number): string {
  return new Date(2000, i, 15).toLocaleString(locale(), { month: 'short' }).replace('.', '');
}
