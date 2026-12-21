// Thumbnails for the placement menu, made by `bun run thumbs` into library/thumbs/ (see tools/thumbs/thumbs.ts).
// Ids: a catalogue type ("sofa") or a Kenney kit model ("kenney:loungeSofa").
import index from '../../library/thumbs/index.json';

interface Entry { file: string; hash: string }
const thumbs = (index as { thumbs: Record<string, Entry> }).thumbs;

/** URL of the thumbnail for a catalogue id (relative to the page, like the library's model files), or null when it has none.
 *  The hash in the query makes browsers fetch a changed picture again. */
export function thumbUrl(catalogueId: string): string | null {
  const e = Object.hasOwn(thumbs, catalogueId) ? thumbs[catalogueId] : undefined;
  return e ? `library/thumbs/${e.file}?v=${e.hash.slice(0, 8)}` : null;
}
