// A house in a folder the local server was started with (#804): what stands in for its file handle, as the Home
// Assistant panel's does (src/ha/panel-host.ts), so the editor's save path, its check against the file and its
// dialogs stay as they are. The routes and their rules: house-save-api.ts. The published site and the Home Assistant
// panel have no such server: api/features names no house there, and nothing here is asked.
import { baseHash } from './draft-match.ts';
import { fetchFeatures } from './hosted.ts';
import { DiskConflict, expectText, lastText, outsideText, type Autosave, type Source } from './files.ts';
import { t } from './i18n.ts';

const TOKEN_HEADER = 'x-home-studio-token';
interface Opened { token: string; place: string; folder: string; assets: string }

class Refused extends Error { constructor(readonly code: string, message: string, readonly text?: string) { super(message); } }

const sha256 = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** The Home Assistant part said no (house-ha-api.ts): `code`, and for `ha` why it could not be reached. */
export class HaRefused extends Error { constructor(readonly code: string, readonly why?: string) { super(`Home Assistant part: ${code}`); } }

/** What a refusal means for the person; the server's own words are for the log. */
function words(code: string, file: string): string {
  switch (code) {
    case 'token': return t('Not saved yet: the local server was restarted. Press Save once more to save in {file}.', { file });
    case 'readonly': case 'gone': case 'moved': return t('The local server no longer has this house, so it was not saved. Your changes are still here. Start the server with the house’s folder again, or use Save as in the File menu.');
    case 'locked': return t('Another program is writing {file}. Try again in a moment. If nothing is, remove the file house.yaml.home-studio.lock beside it.', { file });
    case 'large': return t('Not saved: it is too large for the local server.');
    case 'unread': return t('Not saved: the house has a mistake in it and would not open again. Undo the last change, or correct it, and save again.');
    case 'design': return t('Not saved: this is the house with designs shown on it, not the house itself.');
    case 'link': return t('Not saved: {file} or a folder beside it is a link, and the local server does not write through links.', { file });
    case 'history': return t('Not saved: the earlier version could not be kept in History first. Look at the folder’s free space and permissions.');
    case 'denied': return t('Not saved: this computer does not allow writing to {file}.', { file });
    case 'taken': return t('Another file has that name in the house’s folder.');
    default: return t('The local server could not write to {file}. Your changes are still here.', { file });
  }
}

/** The house file on the server, shaped like the FileSystemFileHandle the editor saves to. */
export class ServerHandle {
  readonly kind = 'file';
  readonly name = 'house.yaml';
  folder: string;
  /** Where the house's own files go: "assets/" in a project folder, else "". */
  assets = '';
  /** Done before a save is sent: files that could not be written when they were added. */
  before: (() => Promise<void>) | null = null;
  /** Told when a save has been written to the file (#816). */
  written: (() => void) | null = null;
  /** Set before a save: the person's own, so the server keeps what it writes as a version (#896). */
  hand = false;
  /** The house was written, but the server could not keep that version. */
  unkept = false;
  #token = '';
  #place = '';
  #checked: string | undefined;

  constructor(readonly house: string, private readonly base: string) { this.folder = house; }

  get file(): string { return `${this.folder}/${this.name}`; }
  /** Which folder it is, to tell another house of the same name from it later; '' until the server has said. */
  get place(): string { return this.#place; }

  async #send(route: string, body: object): Promise<any> {
    const r = await fetch(new URL(`api/house-save${route}`, this.base), {
      method: 'POST', headers: { 'content-type': 'application/json', [TOKEN_HEADER]: this.#token }, body: JSON.stringify({ house: this.house, ...body }),
    }).catch(() => { throw new Error(t('The local server does not answer, so nothing was saved. Your changes are still here. Start it again with the same folder, and save again.')); });
    const v = await r.json().catch(() => null);
    if (r.ok && v) return v;
    const code = String(v?.code ?? (r.status === 404 ? 'readonly' : 'failed'));
    if (code === 'token') this.#token = '';           // the next save asks for the new one
    console.warn('house-save:', r.status, v?.error ?? '');
    throw new Refused(code, words(code, this.file), typeof v?.text === 'string' ? v.text : undefined);
  }

  /** Asks the server for the house; again after it was started anew, and then only for the same folder. */
  async open(): Promise<void> {
    if (this.#token) return;
    const v: Opened = await this.#send('/open', {});
    if (this.#place && v.place !== this.#place) throw new Refused('moved', words('moved', this.file));
    this.#place = v.place;
    this.#token = v.token;
    this.folder = v.folder;
    this.assets = v.assets;
  }

  /** Asks the server's Home Assistant part about this house (#812). A server that was started again is asked once more:
   *  what it answers to is checked anew there. */
  async ha(route: string, body: object = {}, again = true): Promise<any> {
    try { await this.open(); } catch (e) { throw new HaRefused(e instanceof Refused ? e.code : 'server'); }
    const r = await fetch(new URL(`api/house-ha${route}`, this.base), {
      method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json', [TOKEN_HEADER]: this.#token }, body: JSON.stringify({ house: this.house, place: this.#place, ...body }),
    }).catch(() => { throw new HaRefused('server'); });
    const v = await r.json().catch(() => null);
    if (r.ok && v) return v;
    const code = String(v?.code ?? 'server');
    if (code === 'token') { this.#token = ''; if (again) return this.ha(route, body, false); }
    throw new HaRefused(code, v?.why);
  }
  /** The fingerprint of the file's text as this page last read or wrote it: '' before it has. */
  async holds(): Promise<string> { const text = lastText(this as unknown as FileSystemFileHandle); return text === undefined ? '' : sha256(text); }

  async getFile(): Promise<File> {
    const r = await fetch(new URL(`examples/${encodeURIComponent(this.house)}/${this.name}`, this.base), { cache: 'no-store' })
      .catch(() => { throw new Error(t('The local server does not answer, so nothing was saved. Your changes are still here. Start it again with the same folder, and save again.')); });
    if (!r.ok) throw new Error(words('gone', this.file));
    return new File([await r.arrayBuffer()], this.name, { type: 'text/yaml' });
  }

  async isSameEntry(other: unknown): Promise<boolean> { return other === this || (other instanceof ServerHandle && !!this.#place && other.#place === this.#place); }

  /** The text of the file that the next write replaces, as files.save has just compared it. */
  expects(text: string): void { this.#checked = text; }

  async createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void> }> {
    const last = lastText(this as unknown as FileSystemFileHandle), read = this.#checked ?? last;
    this.#checked = undefined;
    let text = '';
    return {
      write: async (part: string) => { text += part; },
      close: async () => {
        if (read === undefined) throw new Error(words('failed', this.file));
        await this.open();
        await this.before?.();
        try {
          // replace: what the file holds came from something else (Overwrite, or taken in here), so it is always kept as a version
          this.unkept = false;
          const done = await this.#send('', { place: this.#place, base: await sha256(read), text, ...(this.hand ? { hand: true } : {}), ...(read !== last || outsideText({ handle: this as unknown as FileSystemFileHandle }) !== undefined ? { replace: true } : {}) });
          this.unkept = !!done.unkept;
        } catch (e) {
          if (e instanceof Refused && e.code === 'changed' && e.text !== undefined) throw new DiskConflict(e.text);
          throw e;
        }
        this.written?.();
      },
    };
  }

  /** For pictures and models: they never replace anything, so a new start of the server needs no word about it. */
  async #file(route: string, body: object): Promise<any> {
    await this.open();
    try { return await this.#send(route, { place: this.#place, ...body }); } catch (e) {
      if (!(e instanceof Refused) || e.code !== 'token') throw e;
      await this.open();
      return this.#send(route, { place: this.#place, ...body });
    }
  }
  async taken(path: string): Promise<boolean> { return (await this.#file('/look', { path })).taken; }
  async writeFile(path: string, bytes: Uint8Array): Promise<void> {
    const url = await new Promise<string>((done, fail) => {
      const r = new FileReader();
      r.onload = () => done(String(r.result));
      r.onerror = () => fail(r.error);
      r.readAsDataURL(new Blob([bytes as BlobPart]));
    });
    await this.#file('/file', { path, data: url.slice(url.indexOf(',') + 1) });
  }
}

/** The stand-in of a house the local server writes, or null. */
export const serverHandle = (source: Source | null | undefined): ServerHandle | null => {
  const handle: unknown = source?.handle;
  return handle instanceof ServerHandle ? handle : null;
};
/** The name of a house whose folder the local server reads and, for its own files, writes: an example, or a house it was
 *  started with. '' for a house that lives anywhere else. */
export const servedName = (source: Source | null | undefined): string => (source?.example && (!source.handle || serverHandle(source)) ? source.example : '');

/** The handle for a house of the server's list, or null where it is only read (an example, the published site). */
export async function serverHandleFor(house: string, base: string): Promise<ServerHandle | null> {
  const features = await fetchFeatures().then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!Array.isArray(features?.saves) || !features.saves.includes(house)) return null;
  const handle = new ServerHandle(house, base);
  await handle.open().catch(() => {});       // said when saving, which asks again
  return handle;
}

/** A draft of a house the server was started with finds that house again after a reload (#804): its source, or null when
 *  the server does not have it (any more). What the draft started from stays what Save compares with, so a file that
 *  changed meanwhile is asked about. */
export async function servedDraft(a: Pick<Autosave, 'served' | 'base' | 'baseText'>, open: (house: string) => Promise<{ text: string; source: Source }>): Promise<Source | null> {
  if (!a.served) return null;
  try {
    const { text, source } = await open(a.served.house), handle = serverHandle(source);
    if (!handle || !handle.place || handle.place !== a.served.place) return null;
    // '' (a full browser kept no text): no file is that, so Save asks
    if (a.baseText !== undefined || a.base !== baseHash(text)) expectText(source.handle!, a.baseText ?? '');
    return source;
  } catch { return null; }
}
