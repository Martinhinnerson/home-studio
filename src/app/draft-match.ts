// Which autosaved draft belongs to the house just opened (#398). The project id or the file name only finds
// candidates: a draft is offered when it started from exactly the text that was opened.

/** A short fingerprint of a house text (cyrb53 and the length): tells versions apart, not a security hash. */
export function baseHash(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}.${text.length}`;
}

interface Candidate { id: string; text: string; name: string; time: number; base?: string; projectId?: string; house?: string; kept?: string }
export interface Opened { text: string; name: string; project?: { id: string; house: string }; kept?: string }

/** The newest draft of this house that started from the opened text and differs from it, or null. */
export function draftFor<T extends Candidate>(drafts: readonly T[], opened: Opened): T | null {
  const base = baseHash(opened.text), p = opened.project;
  // a house kept in this browser (#714) has its own drafts, and no other has them
  const same = drafts.filter((d) => d.base === base && d.text !== opened.text
    && (opened.kept || d.kept ? d.kept === opened.kept : p ? d.projectId === p.id && d.house === p.house : !d.projectId && d.name === opened.name));
  return same.sort((x, y) => y.time - x.time)[0] ?? null;
}
