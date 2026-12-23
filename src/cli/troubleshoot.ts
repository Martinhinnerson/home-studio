// home-studio troubleshoot <house.yaml> [--snapshot f.json] [--json]   (H8, #267)
// Locates unavailable/stale/low-battery devices and says what the snapshot shows and what is likely behind it.
// Reads a snapshot file only; it never contacts Home Assistant. The logic is core/troubleshoot.ts.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { liveSnapshot, type LiveDeps } from './troubleshoot-live.ts';
import { troubleInput, troubleshoot, troubleText } from '../core/troubleshoot.ts';

const HELP = `usage: home-studio troubleshoot <house.yaml> (--snapshot f.json | --live) [--history f.json] [--now ISO] [--stale-hours H] [--json]
Finds unavailable, stale and low-battery devices in an HA snapshot (K1's home-studio/ha-snapshot or the flat fixture format), says
where each is (floor, room, position from the house's entity bindings; else the HA area) and lists OBSERVATIONS apart from
LIKELY CAUSES (integration outage, hub/router down, battery, weak signal, single stale sensor), each with evidence and a
confidence. --history takes {history: {entity: [{state, at}]}} (GET /api/ha/history, or investigate's file) and uses it
for the real unavailable-since (the last transition into unavailable) instead of last_changed. A shared outage is one incident. Groups by room and floor. --live reads a snapshot and the history of the unavailable entities from the configured Home Assistant (HA_URL/HA_TOKEN or the
editor's settings), read-only. Otherwise files only. Exit 0 even with findings.`;

export async function runTroubleshoot(argv: string[], deps: { live?: LiveDeps } = {}): Promise<number> {
  const pos: string[] = []; let json = false, live = false, snap = '', hist = '', now = '', stale = '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--live') live = true;
    else if (a === '--snapshot') snap = argv[++i] ?? '';
    else if (a === '--history') hist = argv[++i] ?? '';
    else if (a === '--now') now = argv[++i] ?? '';
    else if (a === '--stale-hours') stale = argv[++i] ?? '';
    else if (a === '--help') { console.log(HELP); return 0; }
    else if (a.startsWith('-')) { console.error(`troubleshoot: unknown flag ${a}\n${HELP}`); return 1; }
    else pos.push(a);
  }
  if (pos.length !== 1 || (!snap && !live) || (snap && live) || (live && hist)) { console.error(HELP); return 1; }
  const nowMs = now ? Date.parse(now) : undefined, staleH = stale ? Number(stale) : undefined;
  if ((now && !Number.isFinite(nowMs)) || (stale && !(staleH! > 0))) { console.error('troubleshoot: --now is an ISO time, --stale-hours a positive number'); return 1; }
  try {
    const file = resolve(pos[0]);
    const loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true });
    if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); return 2; }
    let raw: any;
    let history: any;
    if (live) {
      try { const l = await liveSnapshot(deps.live); raw = l.snapshot; history = l.history; } catch (e) { console.error(`troubleshoot: ${e instanceof Error ? e.message : 'live read failed'}`); return 1; }
    } else try { raw = JSON.parse(await readFile(resolve(snap), 'utf8')); } catch (e) { console.error(`cannot read snapshot ${snap}: ${(e as Error).message}`); return 1; }
    if (hist) {
      try { const h = JSON.parse(await readFile(resolve(hist), 'utf8')); history = h?.history ?? h; } catch (e) { console.error(`cannot read history ${hist}: ${(e as Error).message}`); return 1; }
    }
    const report = troubleshoot(loaded.house, loaded.document.raw(), troubleInput(raw, nowMs), { staleAfterMs: staleH ? staleH * 3600e3 : undefined, history });
    console.log(json ? JSON.stringify(report) : troubleText(report));
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : e); return 1; }
}
