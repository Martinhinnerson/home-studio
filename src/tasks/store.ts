// The local task list: one Markdown file per task in tasks/ (YAML front matter, description, "## Log").
// Shared by the dev server and the `task` CLI, which may run at the same time, so ids are claimed with an
// exclusive create, every change to a task holds a per-task lock, and files are written atomically.

import { PRIORITIES, taskPriority, type Priority } from './priority.ts';
import { cleanAnchor, cleanSketch, type Anchor, type Sketch } from './sketch.ts';
import { sharedTasksDir } from './repo.ts';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse, stringify } from 'yaml';

export const STATUSES = ['open', 'taken', 'done', 'dropped'] as const;
export type Status = (typeof STATUSES)[number];
export const KNOWN_LABELS = ['bug', 'idea', 'question', 'agent-ready', 'needs-owner'];

export interface TaskContext {
  house?: string; view?: string; floor?: string; selection?: string;
  camera?: { position?: number[]; target?: number[] };
}
export interface LogEntry { time: string; author: string; text: string }
export interface Task {
  id: number; title: string; status: Status; labels: string[]; created: string; by: string;
  taken_by?: string; taken_at?: string; context?: TaskContext; anchor?: Anchor; sketch?: string;
  body: string; log: LogEntry[]; file: string;
}
export class TaskError extends Error {
  constructor(message: string, readonly code: 'not-found' | 'taken' | 'invalid' | 'forbidden' | 'conflict') { super(message); }
}

/** Shared by every worktree of this repository: the main checkout's tasks/ (repo.ts), so claims and ids never clash. */
export const localTasksDir = (): string => resolve(import.meta.dir, '../../tasks');
export const defaultTasksDir = (): string => sharedTasksDir(resolve(import.meta.dir, '../..'));
const pad = (id: number) => String(id).padStart(4, '0');
const now = () => new Date().toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function slugify(title: string): string {
  const s = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return s || 'task';
}

// ---- format -------------------------------------------------------------------------------------

const LOG_HEAD = '## Log';
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

export function serialize(t: Omit<Task, 'file'>): string {
  const front: Record<string, unknown> = {
    id: t.id, title: oneLine(t.title), status: t.status, labels: t.labels, created: t.created, by: t.by,
  };
  if (t.anchor) front.anchor = t.anchor;
  if (t.sketch) front.sketch = t.sketch;
  if (t.taken_by) front.taken_by = t.taken_by;
  if (t.taken_at) front.taken_at = t.taken_at;
  if (t.context && Object.keys(t.context).length) front.context = t.context;
  // A "## Log" line in the description would be taken for the log: demote it.
  const body = t.body.replace(/\r\n/g, '\n').replace(/^## Log[ \t]*$/gm, '### Log').trim();
  const log = t.log.map((e) => `- ${e.time} ${oneLine(e.author) || 'unknown'}: ${e.text.replace(/\r\n/g, '\n').trim().replace(/\n/g, '\n  ')}`);
  return `---\n${stringify(front, { lineWidth: 0 })}---\n\n${body ? body + '\n\n' : ''}${LOG_HEAD}\n\n${log.length ? log.join('\n') + '\n' : ''}`;
}

export function parseTask(text: string, file = ''): Task {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
  if (!m) throw new TaskError(`${file}: no front matter`, 'invalid');
  const f = parse(m[1]) as Record<string, any>;
  if (!f || typeof f.id !== 'number' || typeof f.title !== 'string') throw new TaskError(`${file}: bad front matter`, 'invalid');
  const rest = m[2];
  const at = rest.search(/^## Log[ \t]*$/m);
  const body = (at < 0 ? rest : rest.slice(0, at)).trim();
  const log: LogEntry[] = [];
  if (at >= 0) {
    for (const line of rest.slice(at).split('\n').slice(1)) {
      const e = /^- (\d{4}-\d\d-\d\dT[\d:.]+Z?) ([^:\n]*): (.*)$/.exec(line);
      if (e) log.push({ time: e[1], author: e[2], text: e[3] });
      else if (line.startsWith('  ') && log.length) log[log.length - 1].text += '\n' + line.slice(2);
    }
  }
  const status = STATUSES.includes(f.status) ? f.status : 'open';
  return {
    id: f.id, title: f.title, status, labels: Array.isArray(f.labels) ? f.labels.map(String) : [],
    created: String(f.created ?? ''), by: String(f.by ?? 'owner'),
    ...(f.anchor ? { anchor: cleanAnchor(f.anchor) } : {}),
    ...(f.sketch === `files/${f.id}-sketch.json` ? { sketch: f.sketch } : {}),
    ...(f.taken_by ? { taken_by: String(f.taken_by) } : {}), ...(f.taken_at ? { taken_at: String(f.taken_at) } : {}),
    ...(f.context && typeof f.context === 'object' ? { context: f.context } : {}), body, log, file,
  };
}

// ---- files, locks -------------------------------------------------------------------------------

function atomicWrite(path: string, data: string | Uint8Array): void {
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

const names = (dir: string): string[] => { try { return readdirSync(dir); } catch { return []; } };
const fileOf = (dir: string, id: number): string | null => names(dir).find((n) => n.startsWith(pad(id) + '-') && n.endsWith('.md')) ?? null;

async function withLock<T>(dir: string, key: string, fn: () => T | Promise<T>): Promise<T> {
  const lockDir = join(dir, '.locks');
  mkdirSync(lockDir, { recursive: true });
  const lock = join(lockDir, key);
  for (let i = 0; ; i++) {
    try { writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; }
    catch (e: any) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { force: true }); } catch { /* released meanwhile */ }
      if (i > 400) throw new TaskError(`could not lock ${key}`, 'conflict');
      await sleep(5 + Math.random() * 15);
    }
  }
  try { return await fn(); } finally { rmSync(lock, { force: true }); }
}

function readTask(dir: string, name: string): Task { return parseTask(readFileSync(join(dir, name), 'utf8'), name); }

// ---- queries ------------------------------------------------------------------------------------

export function listTasks(dir: string, filter: { status?: string; label?: string } = {}): Task[] {
  const out: Task[] = [];
  for (const n of names(dir)) {
    if (!/^\d{4,}-.*\.md$/.test(n)) continue;
    try { out.push(readTask(dir, n)); } catch { /* a half-edited or foreign file: skip */ }
  }
  return out
    .filter((t) => (!filter.status || t.status === filter.status) && (!filter.label || t.labels.includes(filter.label)))
    .sort((a, b) => a.id - b.id);
}

export function getTask(dir: string, id: number): Task {
  const n = Number.isInteger(id) && id > 0 ? fileOf(dir, id) : null;
  if (!n) throw new TaskError(`no task ${id}`, 'not-found');
  return readTask(dir, n);
}

// ---- changes ------------------------------------------------------------------------------------

export interface NewTask { title: string; priority?: string | null; body?: string; labels?: string[]; by?: string; context?: TaskContext; anchor?: Anchor; sketch?: Sketch }

function cleanPriority(priority: unknown): Priority | null | undefined {
  if (priority === undefined || priority === null) return priority;
  if (!PRIORITIES.includes(priority as Priority)) throw new TaskError('priority must be P0, P1, P2, P3 or null', 'invalid');
  return priority as Priority;
}

const MAX_LABELS = 20;

function withPriority(labels: string[], priority: Priority | null | undefined): string[] {
  if (priority === undefined) return labels;
  const retained = labels.filter(label => !taskPriority([label]));
  if (!priority) return retained;
  if (retained.length >= MAX_LABELS) throw new TaskError('labels must be a short list', 'invalid');
  const label = priority.toLowerCase();
  if (labels.length === retained.length + 1 && labels.includes(label)) return labels;
  return [...retained, label];
}

function cleanLabels(labels: unknown): string[] {
  if (labels === undefined) return [];
  if (!Array.isArray(labels) || labels.length > MAX_LABELS) throw new TaskError('labels must be a short list', 'invalid');
  const out: string[] = [];
  for (const l of labels) {
    const s = String(l).trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9 _.-]{0,30}$/.test(s)) throw new TaskError(`bad label: ${JSON.stringify(l)}`, 'invalid');
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

const author = (a: unknown, fallback = 'owner'): string => {
  const s = a === undefined || a === '' ? fallback : String(a).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9 _.@-]{0,30}$/.test(s)) throw new TaskError(`bad author name: ${JSON.stringify(a)}`, 'invalid');
  return s;
};

function cleanContext(c: unknown): TaskContext | undefined {
  if (c === undefined || c === null) return undefined;
  if (typeof c !== 'object' || Array.isArray(c)) throw new TaskError('context must be an object', 'invalid');
  const o = c as Record<string, any>, out: TaskContext = {};
  for (const k of ['house', 'view', 'floor', 'selection'] as const) if (o[k] !== undefined && o[k] !== null && o[k] !== '') out[k] = String(o[k]).slice(0, 200);
  const nums = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && isFinite(x)) ? v.map((x) => Math.round(x * 1000) / 1000) : undefined;
  if (o.camera && typeof o.camera === 'object') {
    const position = nums(o.camera.position), target = nums(o.camera.target);
    if (position || target) out.camera = { ...(position ? { position } : {}), ...(target ? { target } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

export const MAX_TITLE = 200, MAX_TEXT = 20_000;
function text(s: unknown, max: number, what: string): string {
  if (s === undefined || s === null) return '';
  if (typeof s !== 'string' || s.length > max) throw new TaskError(`${what} must be text of at most ${max} characters`, 'invalid');
  return s;
}

/** Claims the next id with an exclusive create (so concurrent processes never share one), then writes the task. */
export async function createTask(dir: string, input: NewTask): Promise<Task> {
  const title = oneLine(text(input.title, MAX_TITLE, 'title'));
  if (!title) throw new TaskError('a task needs a title', 'invalid');
  const body = text(input.body, MAX_TEXT, 'description').replace(/\r\n/g, '\n').replace(/^## Log[ \t]*$/gm, '### Log').trim();
  const priority = cleanPriority(input.priority);
  const labels = withPriority(cleanLabels(input.labels), priority), by = author(input.by), context = cleanContext(input.context);
  const anchor = cleanAnchor(input.anchor);
  const sketch = input.sketch == null ? undefined : cleanSketch(input.sketch);
  const claims = join(dir, '.ids');
  mkdirSync(claims, { recursive: true });
  for (let tries = 0; tries < 200; tries++) {
    let max = 0;
    for (const n of [...names(dir), ...names(claims)]) { const m = /^(\d+)/.exec(n); if (m) max = Math.max(max, Number(m[1])); }
    const id = max + 1;
    try { writeFileSync(join(claims, pad(id)), String(process.pid), { flag: 'wx' }); }
    catch (e: any) { if (e.code === 'EEXIST') { if (tries > 3) await sleep(Math.random() * 10); continue; } throw e; }
    const task: Omit<Task, 'file'> = { id, title, status: 'open', labels, created: now(), by, ...(context ? { context } : {}), body, log: [] };
    if (anchor) task.anchor = anchor;
    if (sketch?.strokes.length) {
      mkdirSync(join(dir, 'files'), { recursive: true });
      task.sketch = `files/${id}-sketch.json`;
      atomicWrite(join(dir, task.sketch), JSON.stringify(sketch));
    }
    const file = `${pad(id)}-${slugify(title)}.md`;
    atomicWrite(join(dir, file), serialize(task));
    return { ...task, file };
  }
  throw new TaskError('could not allocate a task id', 'conflict');
}

async function mutate(dir: string, id: number, fn: (t: Task) => void): Promise<Task> {
  return withLock(dir, pad(id), () => {
    const t = getTask(dir, id);
    fn(t);
    atomicWrite(join(dir, t.file), serialize(t));
    return t;
  });
}

const log = (t: Task, who: string, msg: string) => t.log.push({ time: now(), author: who, text: msg });
const isOwner = (who: string) => who === 'owner';

function takeInto(t: Task, by: string, force: boolean): void {
  if (t.status === 'done' || t.status === 'dropped') throw new TaskError(`task ${t.id} is ${t.status}`, 'conflict');
  if (t.status === 'taken' && !force) throw new TaskError(`task ${t.id} is already taken by ${t.taken_by}`, 'taken');
  if (t.labels.includes('needs-owner') && !isOwner(by) && !force) throw new TaskError(`task ${t.id} is labelled needs-owner`, 'forbidden');
  t.status = 'taken'; t.taken_by = by; t.taken_at = now();
  log(t, by, 'taken');
}

/** Compare-and-set: fails when the task is already taken (unless force). */
export async function takeTask(dir: string, id: number, by: string, force = false): Promise<Task> {
  const who = author(by, '');
  return mutate(dir, id, (t) => takeInto(t, who, force));
}

/** Takes the oldest open task with the label (default agent-ready) that is not for the owner. */
export async function nextTask(dir: string, by: string, label = 'agent-ready'): Promise<Task | null> {
  const who = author(by, '');
  for (const c of listTasks(dir, { status: 'open', label })) {
    if (c.labels.includes('needs-owner')) continue;
    try { return await mutate(dir, c.id, (t) => takeInto(t, who, false)); }
    catch (e) { if (e instanceof TaskError && (e.code === 'taken' || e.code === 'conflict' || e.code === 'forbidden')) continue; throw e; }
  }
  return null;
}

export interface Update { priority?: string | null; status?: string; labels?: string[]; note?: string; by?: string; commit?: string }

/** Status, labels, priority and an appended note, each logged with the author. */
export async function updateTask(dir: string, id: number, u: Update): Promise<Task> {
  const who = author(u.by);
  if (u.status !== undefined && !STATUSES.includes(u.status as Status)) throw new TaskError(`bad status: ${JSON.stringify(u.status)}`, 'invalid');
  const priority = cleanPriority(u.priority);
  const labels = u.labels === undefined ? undefined : cleanLabels(u.labels);
  const note = u.note === undefined ? undefined : text(u.note, MAX_TEXT, 'note').trim();
  const commit = u.commit === undefined ? undefined : String(u.commit);
  if (commit !== undefined && !/^[0-9a-fA-F]{4,64}$/.test(commit)) throw new TaskError('commit must be a hex sha', 'invalid');
  return mutate(dir, id, (t) => {
    if (labels && labels.join() !== t.labels.join()) { t.labels = labels; log(t, who, `labels: ${labels.join(', ') || '(none)'}`); }
    if (priority !== undefined) {
      const updated = withPriority(t.labels, priority);
      if (updated.join() !== t.labels.join()) {
        t.labels = updated;
        log(t, who, `priority: ${priority ?? '(none)'}`);
      }
    }
    if (u.status !== undefined && u.status !== t.status) {
      const s = u.status as Status;
      t.status = s;
      if (s === 'open') { delete t.taken_by; delete t.taken_at; }
      log(t, who, `status: ${s}${commit ? ` (commit ${commit})` : ''}`);
    } else if (commit) log(t, who, `commit ${commit}`);
    if (note) log(t, who, note);
  });
}

/** Opens a claim again, only while it is still the very claim that was looked at (same taker, same time). */
export async function releaseClaim(dir: string, id: number, by: string, takenAt: string, note: string): Promise<Task> {
  return mutate(dir, id, (t) => {
    if (t.status !== 'taken' || t.taken_by !== by || (t.taken_at ?? '') !== takenAt) throw new TaskError(`task ${id} changed since it was looked at`, 'conflict');
    t.status = 'open'; delete t.taken_by; delete t.taken_at;
    log(t, 'prune', `status: open (was ${by})`);
    log(t, 'prune', note);
  });
}

export const addNote = (dir: string, id: number, by: string, note: string) => updateTask(dir, id, { by, note });

/** Saves a PNG as files/<id>-<n>.png, returning its path relative to the task folder. */
export function saveAttachment(dir: string, id: number, png: Uint8Array): string {
  if (!(png.length > 8 && png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47)) throw new TaskError('not a PNG', 'invalid');
  const files = join(dir, 'files');
  mkdirSync(files, { recursive: true });
  for (let n = 1; n < 1000; n++) {
    const name = `${id}-${n}.png`;
    try { writeFileSync(join(files, name), png, { flag: 'wx' }); return `files/${name}`; }
    catch (e: any) { if (e.code !== 'EEXIST') throw e; }
  }
  throw new TaskError('too many attachments', 'conflict');
}

export const attachmentsOf = (dir: string, id: number): string[] =>
  names(join(dir, 'files')).filter((n) => new RegExp(`^${id}-\\d+\\.png$`).test(n)).sort().map((n) => `files/${n}`);

export function taskSketch(dir: string, t: Task): Sketch | undefined {
  if (!t.sketch) return undefined;
  try {
    return cleanSketch(JSON.parse(readFileSync(join(dir, 'files', `${t.id}-sketch.json`), 'utf8')));
  } catch {
    throw new TaskError(`cannot read sketch for #${t.id}`, 'invalid');
  }
}
