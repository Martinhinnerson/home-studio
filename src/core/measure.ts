// The measurement session on disk (#262): `<house>.measure.yaml`, an append-only log. The house file never holds it.
// Every append rewrites the file through a temp file and a rename, and loading skips a line that is cut off (a crash
// mid-write), so a session resumes offline from whatever reached the disk. The session itself: measure-session.ts.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { openProject } from '../io/project.ts';
import { appendedLog, parseLog, type Entry, type Session } from './measure-session.ts';

export * from './measure-session.ts';

/** `<house>.measure.yaml` beside a loose house; private/measure.yaml in a project folder (#398). */
export const sidecarPath = (house: string) => openProject(house).paths.measure;

export function loadSession(house: string): Session {
  const p = sidecarPath(house);
  return parseLog(existsSync(p) ? readFileSync(p, 'utf8') : '');
}

/** Appends entries atomically: the lines already on disk plus the new ones, written to a temp file and renamed. */
export function appendEntries(house: string, add: Entry[]): Session {
  const p = sidecarPath(house);
  const text = appendedLog(existsSync(p) ? readFileSync(p, 'utf8') : '', add);
  const tmp = `${p}.${process.pid}.tmp`;
  mkdirSync(dirname(p), { recursive: true });   // a project folder's private/ may not exist yet
  writeFileSync(tmp, text);
  renameSync(tmp, p);
  return parseLog(text);
}
