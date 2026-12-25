// The files a handbook names, made ready for one format (#329), by the command line and the editor alike. Pictures lose
// their metadata (position, time, camera) for the web pages and are re-encoded for the PDF; what cannot be included is
// said in the handbook itself, never left out quietly.
import { cleanImage, pictureType } from '../io/picture-clean.ts';
import { sayer, type Handbook, type Table } from './handbook.ts';

export const PICTURE_SIDE = 1600;
export interface Picture { jpeg: Uint8Array; width: number; height: number }
/** Decodes, turns upright, scales and writes a JPEG; throws when it cannot. */
export type Recode = (bytes: Uint8Array) => Promise<Picture>;
export type ReadPicture = (from: string) => Promise<Uint8Array | 'missing' | 'private'>;

export interface Ready {
  /** A copy of the handbook that names only what is there. */
  hb: Handbook;
  /** Web pages: what each `from` is written as. */
  files: Map<string, Uint8Array>;
  /** PDF: the picture of each `from`. */
  pictures: Map<string, Picture>;
  /** Pictures left out, each with why, in the handbook's language. */
  failed: { name: string; why: string }[];
}

/** Kinds of picture that carry a position and that nothing here can clean. */
const UNCLEANABLE = /\.(heic|heif|tiff?|avif|jxl|dng)$/i;

export async function readyFiles(source: Handbook, format: 'html' | 'pdf', read: ReadPicture, recode?: Recode): Promise<Ready> {
  const hb = structuredClone(source), say = sayer(hb.lang);
  const files = new Map<string, Uint8Array>(), pictures = new Map<string, Picture>(), failed: { name: string; why: string }[] = [];
  const got = new Map<string, Uint8Array | 'missing' | 'private'>();
  const load = async (from: string) => {
    let v = got.get(from);
    if (v === undefined) got.set(from, v = await read(from));
    return v;
  };
  /** The bytes the web pages carry, or why there are none. */
  const web = async (from: string): Promise<string | null> => {
    const bytes = await load(from);
    if (bytes === 'private') return say('private file, not included');
    if (bytes === 'missing') return say('missing');
    if (!pictureType(bytes)) {
      if (UNCLEANABLE.test(from)) return say('its location data cannot be removed');
      files.set(from, bytes);
      return null;
    }
    const clean = cleanImage(bytes, { keepTurn: true });
    if (!clean) return say('its location data cannot be removed');
    files.set(from, clean.bytes);
    return null;
  };

  for (const s of hb.sections) {
    for (const t of s.tables) for (const r of t.rows) for (const c of r.cells) for (const l of c.links ?? []) {
      if (!l.from) continue;
      // the PDF lists a file by its name; only the web pages carry it
      const why = format === 'html' ? await web(l.from) : null;
      if (why) { l.text = `${l.text} (${why})`; l.href = ''; delete l.from; }
    }
    const kept = [];
    for (const f of s.figures) {
      let why = f.problem ?? null;
      if (!why && f.from) {
        if (format === 'html') {
          why = await web(f.from);
          if (!why && !pictureType(files.get(f.from)!)) why = say('not a picture that can be read');
        } else {
          const bytes = await load(f.from);
          if (bytes === 'private') why = say('private file, not included');
          else if (bytes === 'missing') why = say('missing');
          else if (!recode) why = say('not a picture that can be read');
          else if (!pictures.has(f.from)) {
            try { pictures.set(f.from, await recode(bytes)); }
            catch (e) { why = (e as Error).message === 'webp' ? say('a WebP picture: only the web pages and the editor can include it') : say('not a picture that can be read'); }
          }
        }
      }
      if (why) failed.push({ name: f.caption, why }); else kept.push(f);
    }
    s.figures = kept;
  }
  const photos = hb.sections.find((s) => s.id === 'photos');
  if (failed.length && photos) {
    const table: Table = { title: say('Pictures that could not be included'), columns: [say('Picture'), say('Why')], rows: failed.map((f) => ({ cells: [{ v: f.name }, { v: f.why }] })) };
    photos.tables.push(table);
  }
  return { hb, files, pictures, failed };
}
