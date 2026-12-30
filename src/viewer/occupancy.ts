// The occupancy layer (#970): the rooms where a motion or presence sensor sees somebody now, and for how long. Per room
// only, by the sensors the house has in it; it does not know who, and a room nobody is seen in is left as it is.
//
// A sensor that has said "somebody" for longer than a reading may be old (six hours, `stale_after`) is more often stuck
// than right: it is said to be old and the room is not coloured.

import { age, freshness } from './layers.ts';
import { since, type LiveInput, type LiveLayer, type LivePicture, type LiveTag } from './live-picture.ts';

function read(i: LiveInput): LivePicture {
  const { t, ago } = i.words, tags: LiveTag[] = [], tints: LivePicture['tints'] = [], now = i.fresh.now ?? Date.now();
  const lasted = (iso: string | null) => { const a = iso ? age(iso, now) : null; return !a ? '' : a.unit === 's' ? t('just now') : t(`for {n} ${a.unit}`, { n: a.n }); };
  for (const r of i.house.rooms) {
    const own = [...new Set(i.house.motion.filter((m) => m.room === r.key && m.floor === r.floor).map((m) => m.entity))];
    if (!own.length) continue;
    const all = own.map((e) => { const raw = i.states[e]; return { raw, on: raw?.state === 'on', f: freshness(raw, i.fresh), off: freshness(raw, { connectionStale: i.fresh.connectionStale }), at: since(raw) }; });
    const seen = all.filter((s) => s.on && s.f === 'ok'), key = `${r.floor}/${r.key}`, place = { room: r.key, floor: r.floor, title: r.label };
    const first = (list: typeof all) => list.map((s) => s.at).filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
    if (seen.length) {
      tints.push({ room: r.key, floor: r.floor, tone: 'active' });
      tags.push({ key, ...place, tone: 'active', text: t('Somebody is here'), small: lasted(first(seen)) });
      continue;
    }
    const stuck = all.filter((s) => s.on && s.f === 'stale');
    if (stuck.length) { tags.push({ key, ...place, tone: 'none', sign: '?', text: t('old reading'), small: ago(first(stuck)) }); continue; }
    // one sensor that is well and sees nobody is enough to say nothing; none of them well: not known
    if (all.some((s) => s.off === 'ok')) continue;
    const s = all.find((x) => x.off === 'unavailable') ?? all[0]!;
    tags.push({ key, ...place, tone: 'none', sign: '?', text: t(s.off === 'unavailable' ? 'unavailable' : s.off === 'stale' ? 'old reading' : 'unknown'), small: ago(s.at) });
  }
  return { tags, tints, legend: [{ tone: 'active', text: t('A sensor sees somebody in the room now') }, { tone: 'none', sign: '?', text: t('Not known') }],
    notes: [t('A room without colour: its sensor sees nobody, or it has none. Who it is is not known.')] };
}

export const occupancy: LiveLayer = {
  has: (i) => i.house.motion.some((m) => i.house.rooms.some((r) => r.key === m.room && r.floor === m.floor)),
  read,
};
