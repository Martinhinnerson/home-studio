// What a study assumes, in the editor's language (#756). The core and the command line write these sentences in
// English with the numbers in them; here the same sentences stand with {places} for the numbers, and a sentence is
// told in the chosen language through the text it fits. test/study-words.test.ts checks that every one fits.
import { saidIn } from '../core/display-units.ts';
import { msg, t } from './i18n.ts';

const TEXTS = [
  // rain runoff (geom/runoff.ts)
  msg('No drains, gutters, downpipes or soakaways: all rain stays on the ground surface.'),
  msg('The ground is impermeable: no infiltration, soil type is not modelled.'),
  msg('Rainfall is uniform over the plot; no intensity or duration is modelled, only where water goes.'),
  msg('The ground is read every {step} and water is followed downhill from point to point, so anything smaller than about {size} is missed.'),
  msg('Water goes round buildings, garden walls and board, panel or glass fences. Picket, mesh and bar fences, gates, hedges and kerbs let it through; ramps, decks and things standing outdoors are ignored. Water leaves the plot at its edge.'),
  msg('Basins shallower than {depth} or smaller than {area} are left out; depth and volume are approximate.'),
  msg('A door is at risk when it sits in a basin, or the ground rises towards it by at least {pct}% and at least {area} drains within {radius} of it.'),
  msg('in a basin where water pools'),
  msg('ground rises {pct}% away from the door and {area} drains past it'),
  // sound (core/audio.ts)
  msg('all figures are estimates from the plan, not measurements: straight lines, free field, no reflections or room modes'),
  msg('distance is 3-D from the speaker\'s and listener\'s heights (defaults {a} m and {b} m); angles are on the plan'),
  msg('time offset = distance difference / {speed} m/s; level difference = 20·log10(far/near), inverse distance only'),
  msg('ideal stereo included angle is about {angle}°; angles are relative to the listener\'s facing, positive to the left'),
  msg('a path is blocked by a wall (a door or open passage in it is clear; a window is not) or by an item taller than {height} m that the line crosses'),
  msg('only speakers in the same room as the listening position are counted; with no facing given, a listener faces its speakers and a speaker faces its listeners (marked assumed)'),
  // heat loss (core/heatloss.ts, core/heat-spec.ts)
  msg('{kind}: U {u} W/m²K assumed (give u or layers, or heat.constructions.{key})'),
  msg('{where}: layer \'{name}\' ({material}): λ {value} W/(m·K) assumed'),
  msg('{where}: {at}: construction \'{name}\' is not in heat.constructions; U {u} assumed'),
  // radio reach (core/radio.ts)
  msg('an estimate: log-distance path loss (free space to {one}, then exponent {n}) plus a loss per wall, window, door and floor slab on the straight line; no reflections, furniture or people'),
  msg('cells of {cell} in every room, sampled {height} above the floor; the best source wins'),
  msg('wall loss from the wall\'s own radio:, else its layers or construction (the heat-loss keys), its façade or material, else 7 dB at 2.4 GHz for an outer wall and 3 dB for an inner one'),
  msg('wall loss from the wall\'s own radio:, else its layers or construction (the heat-loss keys), its façade or material, else 7 dB at 2.4 GHz for an outer wall and 3 dB for an inner one ({n} of {total} walls by default)'),
  msg('doors count as closed wooden doors (the glass beside one as a window), open passages as nothing, windows as plain glass between sill and head; slabs as a timber floor unless the build-up has concrete'),
  msg('Zigbee and Thread are 2.4 GHz; a mesh link is the weaker of its two directions; mains devices route and battery ones are end devices unless role: says otherwise (power guessed from the entity: sensors are battery)'),
  msg('defaults: Wi-Fi {wifi} dBm, Zigbee/Thread {mesh} dBm; weak under {weak} dBm (Wi-Fi) and {weakmesh} dBm (mesh); an access point hangs {ap} up, other radios {other}, unless z: is given'),
  msg('buildings apart and the garden: each end\'s own floor walls, no slabs'),
];
/** What stands in a place and is a word itself. */
const PARTS: Record<string, string> = { 'outer wall': msg('outer wall'), 'inner wall': msg('inner wall'), roof: msg('roof|part'), 'ground floor': msg('floor on the ground'), floor: msg('floor|part'), window: msg('window|part'), door: msg('door|part') };

const HOLE = /\{(\w+)\}/g;
const fits = new Map<string, { re: RegExp; names: string[] }>();
const fitOf = (text: string) => {
  let f = fits.get(text);
  if (!f) {
    const plain = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const names = [...text.matchAll(HOLE)].map((m) => m[1]!);
    fits.set(text, f = { names, re: new RegExp(`^${text.split(/\{\w+\}/).map(plain).join('(.+?)')}$`) });
  }
  return f;
};

/** The text a sentence of the core fits, with what stands in its places; null when it is none of them. */
export function fitting(sentence: string): { text: string; vars: Record<string, string> } | null {
  for (const text of TEXTS) {
    const f = fitOf(text), m = f.re.exec(sentence);
    if (m) return { text, vars: Object.fromEntries(f.names.map((n, i) => [n, m[i + 1]!])) };
  }
  return null;
}
/** A sentence of the core in the editor's language, starting with a capital; as it is when no text fits it. */
export function said(sentence: string): string {
  const f = fitting(sentence);
  let s = f ? t(f.text, { ...f.vars, ...(f.vars.kind && PARTS[f.vars.kind] ? { kind: t(PARTS[f.vars.kind]!) } : {}) }) : sentence;
  // a length the core wrote in metres whatever the units ("1.2 m"): in the units chosen
  if (f) s = saidIn(s, [...f.text.matchAll(/\{(\w+)\} m(?![\w/²³])/g)].map((m) => [f.vars[m[1]!]!, Number(f.vars[m[1]!])] as const));
  return s.charAt(0).toUpperCase() + s.slice(1);
}
