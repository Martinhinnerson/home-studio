// "Why did this change?" as Render shows it (K7, #284): one entity's last few changes, each with what is recorded, what is
// only probable and what is not known. Pure: it reads an Investigation (investigate.ts) and returns plain data without
// sentences; src/app/why-words.ts puts it in words. Names are given by the caller; no id of a person is ever in an answer.
import { why, type ChainEnd, type Investigation, type Link } from './investigate.ts';

/** One recorded step back from the change, nearest first. */
export interface WhyStep {
  what: 'person' | 'automation' | 'script' | 'change' | 'trigger' | 'started' | 'service' | 'other';
  /** A person's, automation's or thing's name; for 'started', 'service' and 'other' Home Assistant's own words. Absent: a person with no known name. */
  name?: string;
  entity?: string; at?: string; from?: string; to?: string; deviceClass?: string;
}
/** A guess: this thing changed `before` ms earlier in the same room. Never a cause. */
export interface WhyGuess { entity: string; name: string; at: string; from?: string; to?: string; before: number; room?: string; deviceClass?: string }
export interface WhyChange {
  at: string; from?: string; to: string;
  /** recorded: Home Assistant's records name the cause. probable: only guesses. unknown: neither; `end`, `gap` and the sources say why. */
  kind: 'recorded' | 'probable' | 'unknown';
  causes: WhyStep[]; guesses: WhyGuess[];
  end: ChainEnd;
  gap?: { start: string; end: string };
}
export type SourceState = 'read' | 'denied' | 'unsupported' | 'unavailable' | 'not-read';
export interface WhyAnswer {
  entity: string; name: string; deviceClass?: string; unit?: string; timeZone: string;
  /** The period looked through; `to` is the moment asked about. */
  from: string; to: string;
  /** Newest first. */
  changes: WhyChange[];
  /** There were earlier changes that are not listed. */
  more: boolean;
  /** Without changes: the state it had all along, or null when nothing is recorded. */
  steady: string | null;
  gaps: { start: string; end: string }[];
  sources: { history: SourceState; logbook: SourceState; traces: SourceState; rooms: SourceState };
}

export interface AnswerNames {
  name(entity: string): string;
  deviceClass(entity: string): string | undefined;
  person(userId: string): string | undefined;
  /** What Home Assistant says started a run ("time pattern"), when that is no entity. */
  startedBy(runEntity: string, at: string): string | undefined;
}

export function answerChange(inv: Investigation, entity: string, at: string, names: AnswerNames): WhyChange | null {
  const w = why(inv, entity, at);
  if (!w.found || !w.change) return null;
  const states = new Map(inv.entries.map((e) => [e.id, e]));
  const about = (id: string) => { const c = names.deviceClass(id); return { entity: id, name: names.name(id), ...(c ? { deviceClass: c } : {}) }; };
  const change = (l: Link) => { const e = states.get(l.from.id); return { ...about(l.from.entity!), at: l.from.at!, ...(e?.from !== undefined ? { from: e.from } : {}), ...(e?.to !== undefined ? { to: e.to } : {}) }; };
  const causes = w.recorded.map((l): WhyStep => {
    const f = l.from;
    switch (f.type) {
      case 'user': { const n = names.person(f.id.slice('user:'.length)); return { what: 'person', ...(n ? { name: n } : {}) }; }
      case 'automation': { const id = f.automation ?? f.entity ?? ''; return { what: id.startsWith('script.') ? 'script' : 'automation', name: id ? names.name(id) : f.label, ...(f.at ? { at: f.at } : {}) }; }
      case 'state': return { what: 'change', ...change(l) };
      case 'entity': return { what: 'trigger', ...about(f.entity!) };
      case 'service': return { what: 'service', name: f.label };
      default: return { what: 'other', name: f.label };
    }
  });
  const last = w.recorded.at(-1);
  if (last?.from.type === 'automation' && last.from.automation && last.from.at) {
    const text = names.startedBy(last.from.automation, last.from.at);
    if (text) causes.push({ what: 'started', name: text });
  }
  // after a start everything reports at once: near in time then says nothing
  const guesses = causes.length || w.gap ? [] : w.inferred.filter((l) => l.via === 'proximity').slice(0, 2).map((l): WhyGuess => ({
    ...change(l), before: Date.parse(w.change!.at) - Date.parse(l.from.at!), ...(w.change!.place.roomName ? { room: w.change!.place.roomName } : {}),
  }));
  return { at: w.change.at, ...(w.change.from !== undefined ? { from: w.change.from } : {}), to: w.change.to!,
    kind: causes.length ? 'recorded' : guesses.length ? 'probable' : 'unknown', causes, guesses, end: w.end ?? 'no-cause', ...(w.gap && !causes.length ? { gap: w.gap } : {}) };
}
