// A house file, a project archive or a house's folder dropped on the editor opens (#807), as from the File menu: in
// Chrome and Edge the file or folder that was dropped is the place Save writes to, and the browser asks for that at the
// first Save. Elsewhere it is only read, and Save keeps the house in the browser.
import { ARCHIVE_EXT } from '../io/archive.ts';
import { archiveSource, canPick, fileSource, openDirectory, openRecentFile, type Source } from './files.ts';
import { folderSource, type PickedFile } from './folder-import.ts';

type Opened = { text: string; source: Source };
export interface Dropped { name: string; others: number; open(): Promise<Opened> }

/** The parts of DataTransferItem and the older file-system entries that are used. */
interface Entry { isDirectory: boolean; name: string; file?(ok: (f: File) => void, no: (e: unknown) => void): void; createReader?(): { readEntries(ok: (e: Entry[]) => void, no: (e: unknown) => void): void } }
interface Item { kind: string; getAsFile(): File | null; webkitGetAsEntry?(): Entry | null; getAsFileSystemHandle?(): Promise<FileSystemHandle | null> }

const HOUSE = /\.(ya?ml|hstudio)$/i;
const isArchive = (name: string): boolean => name.toLowerCase().endsWith(ARCHIVE_EXT);
const MOST_FILES = 5000;

/** What was dropped, when it is a house's; null for anything else, which is left to the others that take drops. Reads
 *  nothing yet, but must run inside the drop event: the browser takes the items back after it. */
export function droppedHouse(items: ArrayLike<Item>, handles = canPick): Dropped | null {
  const found = Array.from(items).filter((i) => i.kind === 'file').flatMap((item) => {
    const entry = item.webkitGetAsEntry?.() ?? null, file = entry?.isDirectory ? null : item.getAsFile(), name = entry?.name ?? file?.name ?? '';
    return entry?.isDirectory || (file && HOUSE.test(name)) ? [{ item, entry, file, name }] : [];
  });
  const first = found[0];
  if (!first) return null;
  const { item, entry, file, name } = first;
  const handle = handles && item.getAsFileSystemHandle ? item.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null);
  return {
    name, others: found.length - 1,
    async open() {
      if (file && isArchive(name)) return archiveSource(new Uint8Array(await file.arrayBuffer()), name);
      const h = await handle;
      if (h?.kind === 'directory') return openDirectory(h as FileSystemDirectoryHandle);
      if (h?.kind === 'file') return openRecentFile(h as FileSystemFileHandle);
      return file ? fileSource(file) : folderSource(await filesIn(entry!));
    },
  };
}

/** The files of a dropped folder, as <input webkitdirectory> would give them. Hidden and installed files are not looked at. */
async function filesIn(root: Entry): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  const walk = async (dir: Entry, path: string, depth: number): Promise<void> => {
    const reader = dir.createReader!();
    for (;;) {                                             // it answers a hundred at a time, then none
      const some = await new Promise<Entry[]>((ok, no) => reader.readEntries(ok, no));
      if (!some.length) return;
      for (const e of some) {
        if (e.name.startsWith('.') || e.name === 'node_modules' || out.length >= MOST_FILES) continue;
        const at = `${path}/${e.name}`;
        if (!e.isDirectory) out.push({ webkitRelativePath: at, arrayBuffer: async () => (await new Promise<File>((ok, no) => e.file!(ok, no))).arrayBuffer() });
        else if (depth < 6) await walk(e, at, depth + 1);
      }
    }
  };
  await walk(root, root.name, 0);
  return out.length ? out : [{ webkitRelativePath: `${root.name}/`, arrayBuffer: async () => new ArrayBuffer(0) }];      // an empty folder is still named
}
