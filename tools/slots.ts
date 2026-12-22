// A machine-wide limit on heavy checks: every job that run-checks.ts starts (checkpoint, land, test:browser; any
// worktree) first takes one of HOME_STUDIO_CHECK_SLOTS slots, first come first served. The queue is a small SQLite
// file in one fixed folder, so taking a slot and clearing a dead holder's are atomic across processes.
// A holder whose process is gone, or that is far over its own time limit, loses its slot.
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { cpus, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_SLOTS = Math.min(5, Math.max(2, cpus().length - 3));
export const slotCount = () => Math.max(1, Math.floor(Number(process.env.HOME_STUDIO_CHECK_SLOTS)) || DEFAULT_SLOTS);
// not os.tmpdir() on macOS and Linux: sandboxes change TMPDIR, and then the sessions would not see each other
const slotsDir = () => process.env.HOME_STUDIO_SLOTS_DIR || join(process.platform === 'win32' ? tmpdir() : '/tmp', `home-studio-checks-${userInfo().username}`);

type Row = { id: number; pid: number; what: string; cwd: string; held: number; at: number };
export interface SlotOptions {
  /** how long the job may run, seconds */ limit: number;
  /** longest wait, seconds (default CHECKPOINT_WAIT_S or 600) */ wait?: number;
  /** stop waiting (then the result is null) */ cancelled?: () => boolean;
  log?: (s: string) => void; dir?: string; slots?: number;
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e: any) { return e.code === 'EPERM'; } };

export function openSlots(dir = slotsDir()): Database {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new Database(join(dir, 'slots-v1.sqlite'), { create: true });
  db.exec('pragma busy_timeout = 10000');
  db.exec('create table if not exists slots (id integer primary key autoincrement, pid int, what text, cwd text, held int, at int, seen int, expires int)');
  return db;
}

/** Waits for a slot; returns the function that gives it back, or null when cancelled. Throws after the longest wait. */
export async function acquireSlot(what: string, o: SlotOptions): Promise<(() => void) | null> {
  const max = o.slots ?? slotCount(), wait = (o.wait ?? (Number(process.env.CHECKPOINT_WAIT_S) || 600)) * 1000, t0 = Date.now();
  let db: Database;
  try { db = openSlots(o.dir); }
  catch (e) { (o.log ?? console.log)(`checkpoint: no machine-wide limit, the slot folder cannot be used (${(e as Error).message})`); return () => {}; }
  let id: number | null = null, told = 0;
  const attempt = db.transaction((): Row[] | null => {
    const now = Date.now();
    for (const r of db.query('select id, pid from slots').all() as Row[]) if (!alive(r.pid)) db.run('delete from slots where id = ?', [r.id]);
    db.run('delete from slots where (held = 1 and expires < ?) or (held = 0 and seen < ?)', [now, now - 30_000]);
    db.run('insert or replace into slots (id, pid, what, cwd, held, at, seen, expires) values (?, ?, ?, ?, 0, ?, ?, 0)', [id, process.pid, what, process.cwd(), now, now]);
    id ??= Number((db.query('select last_insert_rowid() as id').get() as { id: number }).id);
    const ahead = db.query('select * from slots where id <> ? and (held = 1 or id < ?) order by held desc, id').all(id, id) as Row[];
    if (ahead.length >= max) return ahead;
    db.run('update slots set held = 1, expires = ? where id = ?', [now + (o.limit + 60) * 1000, id]);
    return null;
  });
  const drop = () => { try { if (id !== null) db.run('delete from slots where id = ?', [id]); db.close(); } catch { /* cleared by the next process */ } };
  try {
    for (;;) {
      if (o.cancelled?.()) { drop(); return null; }
      const ahead = attempt.immediate();
      if (!ahead) return drop;
      const waited = Date.now() - t0, held = ahead.filter((r) => r.held);
      const who = held.map((r) => `${r.what} (pid ${r.pid}, ${Math.round((Date.now() - r.at) / 1000)} s, ${r.cwd})`).join('; ');
      if (waited > wait) throw new Error(`no free check slot for ${what} after ${Math.round(wait / 1000)} s (CHECKPOINT_WAIT_S); in use: ${who}`);
      if (Date.now() - told > 60_000) { told = Date.now(); (o.log ?? console.log)(`checkpoint: ${what} waits for one of ${max} machine-wide check slots; in use: ${who}`); }
      await Bun.sleep(Math.min(300 + Math.random() * 200, wait + 1));
    }
  } catch (e) { drop(); throw e; }
}
