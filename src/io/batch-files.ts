// The files a batch of edit operations names (#765: terrain.import's heights file). Operations run at once and in
// places without a disk, so whoever runs a batch reads its files first and hands them over (CommandHooks.files).
// Pure: the reader is the caller's (src/cli/batch-files.ts). A path is relative to the house file and stays in its
// folder: refused here by its words, and by the reader when a link leads out.
import { HEIGHT_FILES, MAX_FILE, readContours, readHeights, type HeightFile } from './heights-file.ts';
import { isCredentialPath, safeRelativePath } from './project-deps.ts';
import { readAsciiGrid } from './terrain-grid.ts';
import type { HandFile } from './terrain-load.ts';
import { readGeoTiff } from './terrain-tiff.ts';

export interface CommandFiles {
  /** The heights file a terrain.import command names, read the way the command places it. Throws what is wrong. */
  heights(command: Record<string, unknown>): { placed: HeightFile } | { hand: HandFile };
}

/** The most different heights files one batch may name. */
export const MAX_BATCH_FILES = 4;

/** What is wrong with a path to a heights file in a command, or null. */
export function heightsPathProblem(file: unknown): string | null {
  if (typeof file !== 'string' || !file) return 'file is the heights file beside the house, like "heights.tif"';
  if (!safeRelativePath(file) || /^[a-z][\w+.-]*:/i.test(file) || isCredentialPath(file)) return `file '${file.slice(0, 120)}' must lie in the house file's folder: a relative path with / and without ..`;
  if (!HEIGHT_FILES.some((e) => file.toLowerCase().endsWith(e))) return `file must be a heights file: ${HEIGHT_FILES.join(', ')}`;
  return null;
}

/** Placing by hand (origin) reads a file more strictly than placing by survey points, as `terrain import` does. */
export async function readForHand(name: string, bytes: Uint8Array, field?: string): Promise<HandFile> {
  if (bytes.length > MAX_FILE) throw new Error('survey must be a regular file of at most 64 MiB');
  const extension = name.slice(name.lastIndexOf('.')).toLowerCase();
  if (extension === '.geojson' || extension === '.json') return { features: readContours(new TextDecoder().decode(bytes), field ?? 'elev', true) };
  if (extension === '.asc') return { grid: readAsciiGrid(new TextDecoder().decode(bytes)) };
  if (extension === '.tif' || extension === '.tiff') return { grid: await readGeoTiff(bytes) };
  throw new Error('expected ESRI ASCII grid (.asc), GeoTIFF (.tif or .tiff), or contour GeoJSON (.geojson or .json)');
}

const keyOf = (c: Record<string, unknown>) => JSON.stringify([c.file, c.field ?? null, c.origin !== undefined]);

/** Reads what the batch's commands name. What goes wrong is kept, and thrown when that command runs. */
export async function loadBatchFiles(commands: unknown, read: (path: string) => Promise<Uint8Array>): Promise<CommandFiles> {
  const found = new Map<string, { value: ReturnType<CommandFiles['heights']> } | { error: Error }>();
  for (const c of Array.isArray(commands) ? commands : []) {
    if (!c || typeof c !== 'object' || c.op !== 'terrain.import' || heightsPathProblem(c.file)) continue;
    const key = keyOf(c);
    if (found.has(key)) continue;
    if (found.size >= MAX_BATCH_FILES) { found.set(key, { error: new Error(`one batch reads at most ${MAX_BATCH_FILES} heights files`) }); continue; }
    const field = typeof c.field === 'string' ? c.field : undefined;
    try {
      const bytes = await read(c.file);
      found.set(key, { value: c.origin === undefined ? { placed: await readHeights(c.file, bytes, field) } : { hand: await readForHand(c.file, bytes, field) } });
    } catch (e) {
      found.set(key, { error: new Error(`${c.file}: ${(e as Error).message}`) });
    }
  }
  return {
    heights(c) {
      const hit = found.get(keyOf(c));
      if (!hit) throw new Error('the file was not read for this batch');
      if ('error' in hit) throw hit.error;
      return hit.value;
    },
  };
}
