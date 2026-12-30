// The parts of an LED strip that are lights of their own in Home Assistant (#966): a lamp of kind strip with
//   segments: [light.a, light.b]                          equal parts, from the first point
//   segments: [{entity: light.a, from: 0, to: 0.4}, ...]  shares of the strip's length, 0 to 1
// `entity` stays the whole strip's light: when it is off, every part is dark. Pure, no imports.

export interface Segment { entity: string; from: number; to: number }
/** WLED allows 32 segments (its MAX_NUM_SEGMENTS on an ESP32; not confirmed for every build). */
export const MAX_SEGMENTS = 32;
const LIGHT = /^light\.[a-z0-9_]+$/;
const share = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** Why `segments` cannot be used, or null. */
export function segmentsProblem(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || !v.length || v.length > MAX_SEGMENTS) return `segments is a list of 1 to ${MAX_SEGMENTS} lights along the strip`;
  const plain = v.every((s) => typeof s === 'string'), seen = new Set<string>(), parts: Segment[] = [];
  for (const s of v) {
    if (!plain && (!s || typeof s !== 'object' || Array.isArray(s))) return 'segments are all light entities (equal parts) or all {entity, from, to}';
    const e = plain ? s : s.entity;
    if (typeof e !== 'string' || !LIGHT.test(e)) return `a segment is a light entity such as light.strip_segment_1, not ${JSON.stringify(e)}`;
    if (seen.has(e)) return `${e} is in segments twice`;
    seen.add(e);
    if (plain) continue;
    if (!share(s.from) || !share(s.to) || s.to - s.from < 0.001) return `the segment ${e} needs from and to, shares of the strip from 0 to 1 with from before to`;
    parts.push(s);
  }
  parts.sort((a, b) => a.from - b.from);
  for (let i = 1; i < parts.length; i++) if (parts[i]!.from < parts[i - 1]!.to - 1e-6) return `the segments ${parts[i - 1]!.entity} and ${parts[i]!.entity} lie over each other`;
  return null;
}

/** The parts in order along the strip; [] without usable ones. */
export function segmentsOf(v: unknown): Segment[] {
  if (v === undefined || v === null || segmentsProblem(v)) return [];
  const list = v as (string | Segment)[], n = list.length;
  return list.map((s, i) => (typeof s === 'string' ? { entity: s, from: i / n, to: (i + 1) / n } : { entity: s.entity, from: s.from, to: s.to })).sort((a, b) => a.from - b.from);
}

/** The lights of one device that are a strip and its parts: WLED ("Main", the first part named as the device, "Segment
 *  1" ...) and Hue gradient lights (the light, "Segment 1" ..., hidden by default). Names from their strings.json, read
 *  2026-12-29; another integration that names its lights so is taken the same way. null: no such set. */
export function segmentLights(lights: readonly { entity_id: string; name: string }[]): { main: string | null; segments: string[] } | null {
  const number = (l: { entity_id: string; name: string }) => /\bsegment[ _]?(\d+)$/i.exec(l.name.trim())?.[1] ?? /_segment_(\d+)$/.exec(l.entity_id)?.[1];
  const parts = lights.flatMap((l) => { const n = number(l); return n === undefined ? [] : [{ l, n: Number(n) }]; }).sort((a, b) => a.n - b.n);
  if (!parts.length || new Set(parts.map((p) => p.n)).size !== parts.length) return null;
  const rest = lights.filter((l) => number(l) === undefined);
  const named = rest.filter((l) => /\bmain$/i.test(l.name.trim()) || /_main$/.test(l.entity_id));
  const main = named.length === 1 ? named[0]! : null, others = rest.filter((l) => l !== main);
  let segments = parts.map((p) => p.l.entity_id), whole = main?.entity_id ?? null;
  if (others.length === 1) { if (main) segments = [others[0]!.entity_id, ...segments]; else whole = others[0]!.entity_id; }
  else if (others.length > 1) return null;
  return segments.length > 1 && segments.length <= MAX_SEGMENTS ? { main: whole, segments } : null;
}
