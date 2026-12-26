// The language of a drawing sheet made in the editor or on the command line (#718), and the names of things in it.
// The exporters write their own words (src/export/sheet-words.ts); the names of materials, furniture and door styles
// are in the editor's dictionary, which only this file hands them. The command line imports it too: nothing
// here touches the DOM before it is called.
import type { SheetLang, SheetLanguage } from '../export/sheet-words.ts';
import { MODEL_NAMES } from './model-names.ts';
import { SHEET_LANGS } from '../export/sheet-words.ts';
import { words as SV } from './lang/sv.ts';

/** A thing's name in `lang`: 'Shower' is 'Dusch', the model `bedDouble` a 'Double bed'. The user's own names come
 *  back as they are. */
export const thingNames = (lang: SheetLang) => (given: string): string => {
  const english = Object.hasOwn(MODEL_NAMES, given) ? MODEL_NAMES[given]! : given;
  return lang === 'sv' && Object.hasOwn(SV, english) ? SV[english]! : english;
};

/** The language of a sheet: the one chosen for it, else the house file's own, else the editor's. */
export function sheetLanguage(raw: { language?: unknown } | null | undefined, editor: SheetLang, chosen?: string): Required<SheetLanguage> {
  const known = (v: unknown): SheetLang | undefined => (v === 'en' || v === 'sv' ? v : undefined);
  const language = known(chosen) ?? known(raw?.language) ?? editor;
  return { language, names: thingNames(language) };
}

/** On the command line: `--lang`, else the house's language, else English. Throws on another language. */
export function cliLanguage(chosen: string | undefined, house: string): Required<SheetLanguage> {
  if (chosen !== undefined && chosen !== 'en' && chosen !== 'sv') throw Error('--lang: en or sv');
  return sheetLanguage({ language: house }, 'en', chosen);
}

/** The dialogs' choice of language; each language by its own name. */
export function languageSelect(value: SheetLang): HTMLSelectElement {
  const el = document.createElement('select');
  el.name = 'language';
  for (const l of SHEET_LANGS) el.add(new Option({ en: 'English', sv: 'Svenska' }[l], l));
  el.value = value;
  return el;
}
