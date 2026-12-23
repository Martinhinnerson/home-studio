// Adapters that turn an investigation into the evidence E5 playback and E6 exploration consume, without changing either.
//   E5: markers on the timeline (a change, the label to show, whether it has a recorded cause); playback itself only needs
//       History (toPlaybackHistory in investigate.ts).
//   E6: per automation, the runs and the state changes the context chain PROVES they caused ('trace' provenance in
//       automation-trace.ts), kept apart from timing-only candidates ('inferred').
import type { Investigation } from './investigate.ts';

export interface PlaybackMarker { at: string; ms: number; entity?: string; label: string; basis: 'recorded' | 'inferred' | 'unexplained'; confidence?: number; unknown?: string[] }
export function playbackMarkers(inv: Investigation): PlaybackMarker[] {
  return inv.entries.map((e) => {
    const best = e.inferred[0];
    return { at: e.at, ms: Date.parse(e.at), entity: e.entity, label: e.recorded.length ? `${e.label} (${e.recorded.map((l) => l.from.label).join(' <- ')})` : e.label,
      basis: e.recorded.length ? 'recorded' : best ? 'inferred' : 'unexplained', ...(!e.recorded.length && best ? { confidence: best.confidence } : {}),
      ...(e.unknown.length ? { unknown: e.unknown } : {}) } as PlaybackMarker;
  });
}

export interface AutomationEvidence { automation: string; runs: { at: string; caused: { entity: string; at: string }[]; possiblyCaused: { entity: string; at: string; confidence: number }[] }[] }
export function explorerEvidence(inv: Investigation): AutomationEvidence[] {
  const by = new Map<string, AutomationEvidence>();
  const run = (id: string, at: string) => { const a = by.get(id) ?? { automation: id, runs: [] }; by.set(id, a); let r = a.runs.find((x) => x.at === at); if (!r) { r = { at, caused: [], possiblyCaused: [] }; a.runs.push(r); } return r; };
  for (const e of inv.entries) {
    if (e.type === 'automation') run(e.automation!, e.at);
    for (const l of e.recorded) if (l.from.type === 'automation' && l.to.type === 'state') run(l.from.automation!, l.from.at!).caused.push({ entity: l.to.entity!, at: l.to.at! });
    for (const l of e.inferred) if (l.from.type === 'automation' && l.to.type === 'state') run(l.from.automation!, l.from.at!).possiblyCaused.push({ entity: l.to.entity!, at: l.to.at!, confidence: l.confidence! });
  }
  return [...by.values()].sort((a, b) => (a.automation < b.automation ? -1 : 1));
}
