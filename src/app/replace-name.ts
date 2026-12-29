// The name a piece gets when "Replace with…" puts another in its place (#728). A name that only says what the piece
// was ("Chair", "Stol 3", "Bedroom wardrobe") takes the new piece's word; a name a person chose stays. Generic names
// are known in English and Swedish, whatever language the editor is in. When in doubt, the name stays.
import { CATALOGUE } from './catalogue.ts';
import { words as SV } from '#swedish';
import { haveSwedish } from './lang/pack.ts';
import { MODEL_NAMES } from './model-names.ts';

export type Lang = 'en' | 'sv';
/** What the new piece is called, in both languages. A name of one's own (a model, a file) is the same in both. */
export type PieceWord = Record<Lang, string>;
export const pieceWord = (english: string): PieceWord => ({ en: english, sv: SV[english] ?? english });

// The furniture and garden things the house templates name (template-say.ts), besides the catalogue's words.
const TEMPLATE_PIECES = ['Sofa bed', 'Coffee table', 'Dining table', 'Dining chair', 'Living room rug', 'Desk chair',
  'Washing machine', 'Kitchenette', 'Cottage bed', 'Cottage table', 'Cottage chair', 'Cupboard', 'Basin', 'Garden table',
  'Tree', 'Birch', 'Spruce'];

const plain = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Every generic word, in lower case, and the language it says; null when it is the same in both ("TV"). */
function genericWords(): Map<string, Lang | null> {
  const words = new Map<string, Lang | null>();
  const add = (word: string, lang: Lang) => { const k = plain(word); words.set(k, words.has(k) && words.get(k) !== lang ? null : lang); };
  for (const english of [...CATALOGUE.map((c) => c.name), ...Object.values(MODEL_NAMES), ...TEMPLATE_PIECES]) {
    const w = pieceWord(english);
    add(w.en, 'en');
    add(w.sv, 'sv');
  }
  add('Shelves', 'en');                            // "{room} shelves", which templates only write with a room
  add('Hyllor', 'sv');
  return words;
}
let WORDS = new Map<string, Lang | null>(), withSwedish = false;
/** Made when first asked for, and again when the Swedish words have come (#910). */
function ready(): void {
  if (WORDS.size && withSwedish === haveSwedish()) return;
  withSwedish = haveSwedish();
  WORDS = genericWords();
}

interface Generic {
  word: string;                                  // the generic word found, in lower case
  lang: Lang | null;
  /** The name with another word; null when it cannot be put there cleanly. */
  swap: (next: string) => string | null;
}

/** "TV" keeps its capitals inside a phrase. */
const lowerFirst = (s: string) => (/^\p{Lu}{2}/u.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const fits = (word: string) => !/[,(]/.test(word);

function phrase(name: string, rooms: Set<string>): Generic | null {
  // "Säng i sovrum 2"
  const sv = /^(.+?) i (.+)$/i.exec(name);
  if (sv && rooms.has(plain(sv[2]!)) && WORDS.has(plain(sv[1]!))) {
    return { word: plain(sv[1]!), lang: 'sv', swap: (next) => (fits(next) ? `${next} i ${sv[2]}` : null) };
  }
  // "Bedroom 2 wardrobe": the longest room first
  const parts = name.split(' ');
  for (let i = parts.length - 1; i > 0; i--) {
    const room = parts.slice(0, i).join(' '), rest = plain(parts.slice(i).join(' '));
    if (rooms.has(plain(room)) && WORDS.has(rest)) return { word: rest, lang: 'en', swap: (next) => (fits(next) ? `${room} ${lowerFirst(next)}` : null) };
  }
  return null;
}

/** What a name says when it only says what the piece is; null for a name a person chose. */
export function genericName(name: string, rooms: Iterable<string> = []): Generic | null {
  ready();
  const known = new Set([...rooms].map(plain)), full = name.trim().replace(/\s+/g, ' ');
  // the whole name, then without the piece's number ("Small plant 1" is a model's name, "Stol 3" is a numbered one)
  for (const s of new Set([full, full.replace(/ \d+$/, '')])) {
    const found = phrase(s, known) ?? (WORDS.has(plain(s)) ? { word: plain(s), lang: WORDS.get(plain(s))!, swap: (next: string) => next } : null);
    if (found) return found;
  }
  return null;
}

/** A lamp drawn as a model is found by the name it shares with its light (core/ops/rest.ts lampPairs). */
const namesALight = (raw: any, name: string) => (raw?.floors ?? []).some((f: any) => (f?.lamps ?? []).some((l: any) => l?.mesh === false && l.name === name));

/** The new names of the pieces being replaced, by id; a piece that keeps its name (or has none) is not in it.
 *  `lang` is the editor's, used when the old name does not say one. A word already taken, or given to several pieces,
 *  is numbered from 1, as a newly placed piece is. */
export function replaceNames(raw: any, pieces: { id: string; path: (string | number)[]; item: any }[], next: PieceWord, lang: Lang): Map<string, string> {
  const rooms: string[] = (raw?.floors ?? []).flatMap((f: any) => (f?.rooms ?? []).map((r: any) => String(r?.name ?? r?.key ?? '')));
  const wanted: { id: string; name: string }[] = [], kept = new Set<unknown>(pieces.map((p) => p.item));
  for (const { id, item } of pieces) {
    const old = item?.name;
    if (typeof old !== 'string' || namesALight(raw, old)) continue;
    const found = genericName(old, rooms);
    if (!found || found.word === plain(next.en) || found.word === plain(next.sv)) continue;       // it says it already
    const name = found.swap(next[found.lang ?? lang].trim());
    if (!name) continue;
    wanted.push({ id, name: name.charAt(0).toUpperCase() + name.slice(1) });
    kept.delete(item);
  }
  // the names beside them: their floor's furniture, or the garden
  const lists = new Set(pieces.map((p) => (p.path[0] === 'site' ? raw?.site?.outdoor : raw?.floors?.[p.path[1] as number]?.furniture)));
  const replaced = new Set<unknown>(pieces.map((p) => p.item));
  const taken = [...[...lists].flatMap((l: any) => l ?? []).filter((x: any) => !replaced.has(x)), ...kept].map((x: any) => plain(String(x?.name ?? '')));
  const out = new Map<string, string>();
  for (const { id, name } of wanted) {
    const base = plain(name), several = wanted.filter((w) => w.name === name).length > 1;
    const used = several || taken.some((t) => t === base || (t.startsWith(base + ' ') && /^\d+$/.test(t.slice(base.length + 1))));
    let called = name;
    if (used) { let n = 1; while (taken.includes(`${base} ${n}`)) n++; called = `${name} ${n}`; }
    taken.push(plain(called));
    out.set(id, called);
  }
  return out;
}
