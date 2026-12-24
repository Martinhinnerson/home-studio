// home-studio records <house.yaml> list | show <id> | set <id> key=value... | orphans [--json]   (H4, #263)
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { instanceIds, orphans, parseRecords, setField, writeRecords, RecordsError, type ObjectRecord } from '../core/records.ts';
import { sidecarPath } from '../io/records-path.ts';

const HELP = `usage:
  home-studio records <house.yaml> list [--json]
  home-studio records <house.yaml> show <id> [--json]
  home-studio records <house.yaml> set <id> key=value... [--force]     (key+=value appends to manuals, spares, service)
  home-studio records <house.yaml> orphans [--json]
Private records live in <house>.records.yaml beside the house file, never in it, keyed by the instance id.
Keys: model maker serial size=WxDxH(m) purchase.date|shop|price|currency warranty_until manuals spares service+="2026-01-02: note"
ha.entity_id ha.device_id notes service_every=12m installed=DATE
private=true|false (whole record) private.serial=false (one field; model maker size manuals installed are public by kind, the rest private)`;

export async function runRecords(argv: string[]): Promise<number> {
  const json = argv.includes('--json'), force = argv.includes('--force');
  const pos = argv.filter((a) => a !== '--json' && a !== '--force');
  if (pos.includes('--help') || pos.length < 2) { console.log(HELP); return pos.includes('--help') ? 0 : 1; }
  const [house, sub, ...rest] = pos;
  try {
    const raw = parse(await readFile(resolve(house), 'utf8')) ?? {};
    const side = sidecarPath(resolve(house));
    const file = parseRecords(existsSync(side) ? await readFile(side, 'utf8') : '');
    const recs = file.records;
    const out = (v: unknown, text: string) => console.log(json ? JSON.stringify(v, null, 2) : text);
    if (sub === 'list') {
      const gone = new Set(orphans(recs, raw));
      out(Object.entries(recs).map(([id, r]) => ({ id, ...r, orphan: gone.has(id) })), Object.entries(recs).map(([id, r]) =>
        `${id}${gone.has(id) ? ' (orphan)' : ''}  ${[r.maker, r.model].filter(Boolean).join(' ')}${r.private ? '  [private]' : ''}`).join('\n') || 'no records');
    } else if (sub === 'show') {
      const r = recs[rest[0]];
      if (!r) { console.error(`no record for '${rest[0]}'`); return 1; }
      out({ id: rest[0], ...r }, `${rest[0]}\n${JSON.stringify(r, null, 2)}`);
    } else if (sub === 'orphans') {
      const o = orphans(recs, raw);
      out(o, o.length ? o.join('\n') : 'no orphans');
      return o.length ? 3 : 0;
    } else if (sub === 'set') {
      const [id, ...assigns] = rest;
      if (!id || !assigns.length) { console.error(HELP); return 1; }
      if (!force && !instanceIds(raw).has(id)) { console.error(`'${id}' is not an instance of the house (use --force to record it anyway)`); return 1; }
      let r: ObjectRecord = { ...(recs[id] ?? {}) };
      for (const a of assigns) r = setField(r, a);
      await mkdir(dirname(side), { recursive: true });
      await writeFile(side, writeRecords(file, { ...recs, [id]: r }));
      console.log(`${id}: saved to ${side} (keep it out of version control and shared folders)`);
    } else { console.error(`records: unknown command ${sub}\n${HELP}`); return 1; }
    return 0;
  } catch (e) { console.error(`records: ${e instanceof Error ? e.message : e}`); return e instanceof RecordsError ? 1 : 2; }
}
