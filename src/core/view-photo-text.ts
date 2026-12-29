// A house text without its saved views' photos (#934), for what is sent somewhere, and the photos back in a text that
// comes from there. Everything else keeps its formatting; a house without photos gives the very same text.
import { isMap, isScalar, parse, parseDocument, visit } from 'yaml';
import { HouseDocument } from './document.ts';

const named = (raw: any): boolean => Array.isArray(raw?.views) && raw.views.some((v: any) => v && typeof v === 'object' && 'photo' in v);

export function withoutViewPhotos(text: string): string {
  if (!/photo/.test(text)) return text;
  let raw: any;
  try { raw = parse(text); } catch { return text.replace(/^([ \t]*-?[ \t]*)["']?photo["']?[ \t]*:.*$/gm, '$1'); }      // no house that can be read: the lines alone
  if (!named(raw)) return text;
  try {
    const doc = HouseDocument.parse(text);
    raw.views.forEach((v: any, i: number) => { if (v && typeof v === 'object' && 'photo' in v) doc.remove(['views', i, 'photo']); });
    const out = doc.toString();
    if (!named(parse(out))) return out;
  } catch { /* written in a way that cannot be edited in place (an anchor, say) */ }
  const doc = parseDocument(text), values = new Set(raw.views.map((v: any) => v?.photo));
  visit(doc, { Pair: (_, p) => (isScalar(p.key) && p.key.value === 'photo' && !isMap(p.value) && values.has((p.value as any)?.toJS?.(doc)) ? visit.REMOVE : undefined) });
  return String(doc);
}

/** `text` with the photos that the house `mine` has for the same views. Its own are kept. */
export function withViewPhotos(text: string, mine: string): string {
  if (!/photo/.test(mine)) return text;
  if (withoutViewPhotos(mine) === text) return mine;
  let photos: Map<string, unknown>;
  try { photos = new Map((parse(mine)?.views ?? []).filter((v: any) => v?.photo !== undefined).map((v: any) => [String(v.id), v.photo])); } catch { return text; }
  if (!photos.size) return text;
  const doc = HouseDocument.parse(text), views: any[] = Array.isArray(doc.raw()?.views) ? doc.raw().views : [];
  views.forEach((v, i) => { const p = photos.get(String(v?.id)); if (p !== undefined && v.photo === undefined) doc.set(['views', i, 'photo'], p); });
  return doc.toString();
}
