// Where the editor keeps a measurement session (#588): the same log file the CLI uses, through the opened folder or the
// dev server (measure-api.ts). Where neither can be reached (a phone, a single file, the online demo) the log stays in
// this browser and can be copied out for `measure merge`.
import { appendedLog, type Entry } from '../core/measure-session.ts';
import type { Source } from './files.ts';
import { inFolder } from './versions-store.ts';
import { t } from './i18n.ts';
import { servedName } from './server-house.ts';

export interface MeasureStore {
  /** Said under the panel's title: where the log is. */
  where: string;
  /** True when it is only in this browser. */
  local: boolean;
  load(): Promise<string>;
  /** Adds entries and gives the log as it then is. */
  append(add: Entry[]): Promise<string>;
}

const missing = (e: unknown) => (e as Error).name === 'NotFoundError';

function folderStore(source: Source): MeasureStore {
  const project = source.project?.root, name = project ? 'measure.yaml' : `${source.handle!.name.replace(/\.ya?ml$/i, '')}.measure.yaml`;
  const dir = async (create: boolean) => (project ? project.getDirectoryHandle('private', { create }) : source.dir!);
  const load = async (): Promise<string> => {
    try { return await (await (await (await dir(false)).getFileHandle(name)).getFile()).text(); } catch (e) { if (missing(e)) return ''; throw e; }
  };
  return {
    where: t('Kept in {file}, beside the house.', { file: project ? `private/${name}` : name }),
    local: false,
    load,
    append: async (add) => {
      const text = appendedLog(await load(), add);
      const out = await (await (await dir(true)).getFileHandle(name, { create: true })).createWritable();
      await out.write(text);
      await out.close();
      return text;
    },
  };
}

function serverStore(house: string): MeasureStore {
  const call = async (init?: RequestInit): Promise<string> => {
    const r = await fetch(`api/measure?house=${encodeURIComponent(house)}`, { cache: 'no-store', ...init });
    if (!r.ok) throw new Error(t('The measurement file could not be read or written.'));
    return (await r.json()).log;
  };
  return {
    where: t('Kept in the measurement file beside the house.'), local: false,
    load: () => call(),
    append: (entries) => call({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries }) }),
  };
}

function browserStore(house: string): MeasureStore {
  const key = `home-studio:measure:${house}`;
  const load = async () => localStorage.getItem(key) ?? '';
  return {
    where: t('Kept only in this browser. Copy the log to move it to the computer.'), local: true,
    load,
    append: async (add) => { const text = appendedLog(await load(), add); localStorage.setItem(key, text); return text; },
  };
}

/** `house`: the house's own name, so two files of the same name do not share a log kept in the browser. */
export async function measureStoreFor(source: Source, house: string): Promise<MeasureStore> {
  if (await inFolder(source)) return folderStore(source);
  if (servedName(source)) {
    const r = await fetch(`api/measure?house=${encodeURIComponent(servedName(source))}`, { cache: 'no-store' }).catch(() => null);
    if (r?.ok) return serverStore(servedName(source));
  }
  return browserStore(`${source.example ?? source.name}:${house}`);
}
