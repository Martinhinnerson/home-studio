// home-studio mesh <house.yaml> [--from map.json] [--snapshot ha.json] [--place ADDRESS=ID]... [--remove] [--json]   (#968)
// The Zigbee mesh as a saved map tells it. Reads files only: never starts a scan, never contacts Home Assistant.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { housePlaces, ieeeOf, ieeeText, keepPlaces, mapAge, MESH_LIMITS, MeshFileError, meshReport, OLD_MAP_DAYS, placeByHand, placeMesh, readMeshFile, withRegistry, type MeshMap } from '../core/mesh.ts';
import { meshPath, readMesh, writeMesh } from '../io/mesh-store.ts';

const HELP = `usage: home-studio mesh <house.yaml> [--from map.json] [--snapshot ha.json] [--place ADDRESS=ID]... [--remove] [--json]
The Zigbee mesh as the radios report it: which router each device talks through and how well, devices with a weak way in,
routers that others hang on, and where the devices are in the house.
--from reads a map you saved: the answer of Zigbee2MQTT's network map of type raw, or of Home Assistant's websocket command
zha/devices. Home Studio never starts a scan (it slows the network down for a while) and contacts nothing.
The map is kept in <house>.mesh.json (private/mesh.json in a project folder), never in the house file, and is left out
when the house is shared, exported or published: it has the devices' addresses and names. Without --from the kept one is read.
A device is placed by its address: its entities in Home Assistant (a ZHA answer names them; for Zigbee2MQTT give
--snapshot, a saved Home Assistant snapshot) and the thing in the house bound to one of them. The rest are listed, with things
it may be. --place 0x00124b0000000001=ID says where one is (ID empty: takes it back). --remove deletes the kept map.
Exit 2: bad input. JSON v1: {version, age, map: {source, taken, taken_from, imported, dropped?}, coordinator, devices, cuts, unplaced}.`;

export async function runMesh(argv: string[], now = Date.now()): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {}, hand: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--help') { console.log(HELP); return 0; }
    else if (a === '--json' || a === '--remove') opt[a.slice(2)] = '1';
    else if (a === '--from' || a === '--snapshot') { if (!argv[i + 1]) { console.error(`${a} needs a file`); return 2; } opt[a.slice(2)] = argv[++i]!; }
    else if (a === '--place') hand.push(argv[++i] ?? '');
    else if (a.startsWith('--')) { console.error(`mesh: unknown flag ${a}\n${HELP}`); return 2; }
    else pos.push(a);
  }
  if (pos.length !== 1) { console.error(HELP); return 2; }
  const fail = (text: string) => { console.error(text); return 2; };
  const file = resolve(pos[0]!);
  let loaded;
  try { loaded = loadHouse(readFileSync(file, 'utf8'), { dir: dirname(file), lenient: true }); } catch (e) { return fail(`${file}: ${e instanceof Error ? e.message : e}`); }
  if (loaded.problems.length) return fail(`${file}: ${problemText(loaded.problems)}`);
  if (opt.remove) {
    if (opt.from || hand.length) return fail('--remove goes alone');
    const had = existsSync(meshPath(file));
    writeMesh(file, null);
    console.log(had ? `removed ${meshPath(file)}` : 'there is no kept map');
    return 0;
  }
  let map: MeshMap | null = readMesh(file), changed = false;
  if (opt.from) {
    const from = resolve(opt.from);
    try {
      const s = statSync(from);
      if (s.size > MESH_LIMITS.bytes) throw new MeshFileError('size', 'the file is too large to be a radio map');
      map = keepPlaces(readMeshFile(readFileSync(from, 'utf8'), { now, fileTime: s.mtimeMs }), map);
      changed = true;
    } catch (e) { return fail(`${opt.from}: ${e instanceof Error ? e.message : e}`); }
  }
  if (!map) return fail(existsSync(meshPath(file)) ? `${meshPath(file)} is not a radio map: bring one in again with --from` : 'no radio map yet: save one from Zigbee2MQTT (network map, type raw) or ZHA (zha/devices) and give it with --from');
  if (opt.snapshot) {
    let ha: any;
    try { ha = JSON.parse(readFileSync(resolve(opt.snapshot), 'utf8')); } catch (e) { return fail(`${opt.snapshot}: ${e instanceof Error ? e.message : e}`); }
    map = withRegistry(map, ha);
    changed = true;
  }
  const where = housePlaces(loaded.house, loaded.document.raw());
  for (const h of hand) {
    const i = h.indexOf('='), ieee = ieeeOf(h.slice(0, i)), id = h.slice(i + 1);
    if (i < 0 || !ieee || !map.nodes.some((n) => n.ieee === ieee)) return fail(`--place ${h}: give ADDRESS=ID, the address of a device in the map`);
    if (id && !where.things.some((x) => x.id === id)) return fail(`--place ${h}: nothing with the id '${id}' that has a place and an entity (or is a coordinator)`);
    map = placeByHand(map, ieee, id || null);
    changed = true;
  }
  if (changed) writeMesh(file, map);

  const rep = meshReport(map), { placed, unplaced } = placeMesh(map, where), name = new Map(map.nodes.map((n) => [n.ieee, n.name]));
  const age = mapAge(map, now), dropped = map.dropped;
  if (opt.json) {
    console.log(JSON.stringify({ version: 1, age, map: { source: map.source, taken: map.taken, taken_from: map.taken_from, imported: map.imported, ...(dropped ? { dropped } : {}) },
      coordinator: rep.coordinator && ieeeText(rep.coordinator),
      devices: map.nodes.map((n) => {
        const w = rep.ways.find((x) => x.ieee === n.ieee)!, p = placed.get(n.ieee);
        return { address: ieeeText(n.ieee), name: n.name, role: n.role, ...(n.failed ? { failed: true } : {}), via: w.via && ieeeText(w.via), lqi: w.link?.lqi ?? null, quality: w.link?.quality ?? null, hops: w.hops, weakest: w.weakest, path: w.path.map(ieeeText),
          ...(w.weak ? { weak: w.weak } : {}), told: !!w.told, place: p ? { id: p.id, name: p.name, floor: p.floor, at: p.at, by: p.by } : null };
      }),
      cuts: rep.cuts.map((c) => ({ address: ieeeText(c.ieee), name: name.get(c.ieee), routers: c.routers.map(ieeeText), devices: c.devices.map(ieeeText) })),
      unplaced: unplaced.map((u) => ({ ...u, ieee: undefined, address: ieeeText(u.ieee) })) }, null, 1));
    return 0;
  }
  console.log(`map from ${age.n} ${age.unit}${age.n === 1 ? '' : 's'} ago (${map.source === 'zha' ? 'ZHA' : 'Zigbee2MQTT'}; ${{ devices: 'by when its devices were last heard', file: "by the file's date", import: 'by when it was brought in' }[map.taken_from]})${age.unit === 'day' && age.n > OLD_MAP_DAYS ? '  OLD: devices may talk through others now' : ''}`);
  if (dropped) console.log(`left out: ${dropped.nodes} device row(s) and ${dropped.links} link(s) that were broken or name a device that is not in the list`);
  console.log(`${map.nodes.length} device(s), ${rep.links.length} link(s), ${placed.size} placed in the house`);
  for (const w of [...rep.ways].sort((a, b) => (a.hops ?? 99) - (b.hops ?? 99) || (a.ieee < b.ieee ? -1 : 1))) {
    const n = map.nodes.find((x) => x.ieee === w.ieee)!;
    console.log(`  ${n.name.padEnd(28)} ${n.role.padEnd(11)} ${w.ieee === rep.coordinator ? 'the coordinator' : w.via ? `${w.hops} hop(s) through ${name.get(w.via)}  link ${w.link!.lqi} ${w.link!.quality}${w.weak === 'own' ? '  WEAK' : w.weak ? `  weak further on (${w.weakest})` : ''}` : 'no way in is in the map'}${n.failed ? '  (did not answer)' : ''}`);
  }
  for (const c of rep.cuts) console.log(`  ! without ${name.get(c.ieee)}: ${[...c.routers, ...c.devices].map((x) => name.get(x)).join(', ')} ${c.routers.length ? 'cut off' : 'must find another router'}`);
  if (unplaced.length) console.log('not placed in the house:');
  for (const u of unplaced) console.log(`  ${u.name.padEnd(28)} ${ieeeText(u.ieee)}  ${{ unknown: 'its entities in Home Assistant are not known (--snapshot)', unbound: 'nothing in the house has one of its entities', room: `only known to be in ${u.room}`, several: 'its entities are at things in different places' }[u.why]}${u.offers.length ? `; may be ${u.offers.map((o) => `${o.name} (${o.id})`).join(' or ')}: --place` : ''}`);
  if (changed) console.log(`kept in ${meshPath(file)}`);
  return 0;
}
