// The folder a film's pictures wait in (#936), so that a film can be stopped and continued: one file for each different
// picture, named after what is in it, and film.json, which says whose folder it is and how fast this house goes.
import { createHash } from 'node:crypto';
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spell } from './plan.ts';

const MARK = 'home-studio film', OURS = /^[0-9a-f]{24}\.png(\.part)?$/;
export class FolderError extends Error {}
export const pictureName = (what: unknown): string => createHash('sha256').update(JSON.stringify(what)).digest('hex').slice(0, 24) + '.png';

export class Pictures {
  /** drawn now, and found from before */
  drawn = 0; kept = 0;
  private left = 0; private scenesLeft = 0; private told = 0; private latest = 0; private spent = 0; private paced = 0;
  constructor(readonly dir: string, private readonly say: (line: string) => void = () => {}, private readonly now: () => number = () => performance.now()) {}

  /** Makes the folder, or takes up one of an earlier try. A folder with anything else in it is left alone. */
  async open(): Promise<void> {
    const there = await readdir(this.dir).catch((e) => { if (e.code === 'ENOENT') return null; throw new FolderError(`${this.dir} is not a folder`); });
    if (there?.length && !await this.ours()) throw new FolderError(`${this.dir} has other things in it: choose another folder with --frames`);
    await mkdir(this.dir, { recursive: true });
    if (!there?.length) await writeFile(join(this.dir, 'film.json'), JSON.stringify({ of: MARK }) + '\n');
  }
  private async ours(): Promise<boolean> { try { return JSON.parse(await readFile(join(this.dir, 'film.json'), 'utf8')).of === MARK; } catch { return false; } }

  name(what: unknown): string { return pictureName(what); }
  path(name: string): string { return join(this.dir, name); }
  async has(name: string): Promise<boolean> { try { await access(this.path(name)); return true; } catch { return false; } }
  /** Written beside its place and then moved: a file that is there is whole. */
  async put(name: string, png: Uint8Array): Promise<void> {
    await writeFile(this.path(name) + '.part', png); await rename(this.path(name) + '.part', this.path(name));
    this.drawn++; this.left--;
    const t = this.now();
    // the first picture of a scene also loads it: it says nothing of the others
    if (this.latest) { this.spent += t - this.latest; this.paced++; }
    this.latest = t;
    if (this.paced && this.left > 0 && (this.told === 0 || t - this.told > 15_000)) { this.told = t; const each = this.spent / this.paced; this.say(`${this.left} pictures left${this.scenesLeft ? ' in this scene' : ''}, ${(each / 1000).toFixed(1)} s each: about ${spell((this.left * each) / 1000)}`); }
  }
  /** The renderer starts again: what comes next is not a picture's own time. */
  pause(): void { this.latest = 0; }
  scene(k: number, of: number): void { this.scenesLeft = of - k; this.latest = 0; this.say(of > 1 ? `scene ${k} of ${of}` : 'the scene is being built'); }
  expect(todo: number, kept: number): void { this.left = todo; this.kept += kept; this.say(`${todo} pictures to draw${kept ? `, ${kept} are there from before` : ''}`); }

  /** Seconds a picture of this kind took last time, or null; and kept for the next. */
  async paceOf(kind: string): Promise<number | null> { try { const v = JSON.parse(await readFile(join(this.dir, 'film.json'), 'utf8')); const n = v.of === MARK ? v.seconds?.[kind] : null; return typeof n === 'number' && n > 0 ? n : null; } catch { return null; } }
  async keepPace(kind: string): Promise<void> {
    if (!this.paced) return;
    const at = join(this.dir, 'film.json'), v = JSON.parse(await readFile(at, 'utf8'));
    await writeFile(at, JSON.stringify({ ...v, seconds: { ...v.seconds, [kind]: Math.round(this.spent / this.paced) / 1000 } }) + '\n');
  }

  /** Once the film is made: pictures of an earlier house, way or setting go. */
  async tidy(used: ReadonlySet<string>): Promise<void> {
    if (!await this.ours()) return;
    for (const f of await readdir(this.dir)) if (OURS.test(f) && !used.has(f)) await rm(this.path(f), { force: true });
  }
}
