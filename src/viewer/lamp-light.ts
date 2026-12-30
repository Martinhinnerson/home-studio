// How a lamp's light is drawn (#964): its colour in the room, and the effect it runs. Pure (no three.js, no DOM), so
// tests run it; core.ts asks it when a state comes (`lampState`) and once a frame (`lampFrame`).
//
// Never a real strobe: flashing light can make people ill (WCAG 2.3.1: nothing flashes more than three times a second).
// A strobe effect is a slow pulse here, every movement below is slower than one swing a second or small, and a lamp whose own
// state flips quickly is held at a steady level until it calms down. Reduced motion: no movement at all.

import { hueToRgb, kelvinToRgb, type Rgb } from '../core/light-colour.ts';

// ---------------------------------------------------------------------------------------------- colour

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** A white as the eye sees it once used to the room: 2700 K comes out as the lamps' own warm white (core's WARM). */
const adapted = (c: Rgb): Rgb => c.map((v) => v ** 0.6) as Rgb;
/** A deep colour is dimmer than the same bulb's white, as in a real one (one kind of diode is lit, not all); at the
 *  white's strength the picture's tone curve also turned red into orange and blue into lilac. */
const deep = (c: Rgb): Rgb => { const k = 1 - 0.4 * (Math.max(...c) - Math.min(...c)); return c.map((v) => v * k) as Rgb; };
const WHITES: Rgb[] = [];
for (let k = 2500; k < 12000; k *= 1.05) WHITES.push(kelvinToRgb(k));

/** A light's colour (sRGB) as the scene's lights take it. A colour is true, a white is drawn as a white: exactly, by
 *  the same rule as a colour, 2700 K would light a room orange. Colour bulbs set to a white by hue count as white too. */
export function drawnColour(c: Rgb, kelvin?: number): Rgb {
  if (kelvin) return adapted(c);
  let d = 1;
  for (const w of WHITES) d = Math.min(d, Math.max(Math.abs(c[0] - w[0]), Math.abs(c[1] - w[1]), Math.abs(c[2] - w[2])));
  const x = Math.min(1, Math.max(0, (d - 0.03) / 0.09)), t = x * x * (3 - 2 * x), a = adapted(c), true_ = deep(c.map(linear) as Rgb);
  return a.map((v, i) => v + (true_[i]! - v) * t) as Rgb;
}

// ---------------------------------------------------------------------------------------------- effects

export type Movement = 'hue' | 'flame' | 'pulse';

/** Effect names by what they look like. From the integrations' own lists (read 2026-12-29): light const.py (colorloop,
 *  off, white), hue (aiohue EffectStatus), lifx const.py, ESPHome light effects.py, WLED FX.cpp; zigbee2mqtt has none of
 *  its own beyond these as far as was seen. Others exist and are not guessed: they are named on a tag. */
const MOVES: Record<Movement, string[]> = {
  hue: ['colorloop', 'colourloop', 'colorcycle', 'rainbow', 'addressablerainbow', 'prism'],
  flame: ['candle', 'candlemulti', 'fire', 'fireplace', 'flame', 'flicker', 'fireflicker', 'fire2012', 'firenoise'],
  pulse: ['breathe', 'breath', 'breathing', 'pulse', 'fade'],
};
const STILL = new Set(['', 'none', 'off', 'solid', 'white', 'noeffect', 'stop', 'stopeffect', 'finisheffect']);
const FLASHING = /strobe|flash|blink|lightning/;
/** May the real lamp flash with this effect? By its name, wider than what is drawn as a pulse: a warning too many does no harm. */
export const mayFlash = (effect: string): boolean => FLASHING.test(effect.toLowerCase()) || /strobo|police|alarm|alert|disco|party/i.test(effect);

/** null: no effect. 'other': one we do not know the look of. */
export function movementOf(effect: unknown): Movement | 'other' | null {
  const n = typeof effect === 'string' ? effect.toLowerCase().replace(/^effect_/, '').replace(/[^a-z0-9]/g, '') : '';
  if (STILL.has(n)) return typeof effect === 'string' && n === '' && effect.trim() ? 'other' : null;
  if (FLASHING.test(n)) return 'pulse';
  for (const m of Object.keys(MOVES) as Movement[]) if (MOVES[m].includes(n)) return m;
  return 'other';
}

/** Seconds for one round of the colours, and for one slow pulse. */
export const HUE_TURN_S = 24, PULSE_S = 4.5;
const FLAME = drawnColour(kelvinToRgb(2000), 2000);

/** How a moving lamp looks at `t` seconds: a share of its level, and its colour. `seed` 0..1 keeps lamps out of step. */
export function moved(m: Movement, c: Rgb, white: boolean, t: number, seed: number): { k: number; c: Rgb } {
  if (m === 'hue') return { k: 1, c: deep(hueToRgb((t / HUE_TURN_S + seed) * 360).map(linear) as Rgb) };
  if (m === 'pulse') return { k: 0.6 + 0.4 * Math.cos((t / PULSE_S + seed) * 2 * Math.PI), c };
  const p = seed * 100;                                    // a flame: three slow waves that never line up, at most a fifth darker
  const n = 0.5 * Math.sin(t * 3.1 + p) + 0.3 * Math.sin(t * 5.3 + p * 1.7) + 0.2 * Math.sin(t * 8.7 + p * 2.3);
  return { k: 0.9 + 0.1 * n, c: white ? FLAME : c };
}

// ---------------------------------------------------------------------------------------------- one lamp in the scene

interface Light { i: number; c: Rgb }
export interface LampLight {
  /** drawn now */
  cur: Light;
  /** what its state says */
  to: Light;
  /** on its way there, before the effect's movement */
  at: Light;
  move: Movement | null;
  /** the effect's own name when its look is not known: the lamp is steady, a tag says it */
  named: string | null;
  white: boolean;
  seed: number;
  /** when its level or colour jumped lately, ms */
  jumps: number[];
  /** held steady until then, ms, at this level */
  calmUntil: number; calmAt: number;
}

export function lampLight(entity: string, warm: Rgb): LampLight {
  let h = 0;
  for (const ch of entity) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  const l = (): Light => ({ i: 0, c: [...warm] });
  return { cur: l(), to: l(), at: l(), move: null, named: null, white: true, seed: h / 9973, jumps: [], calmUntil: 0, calmAt: 0 };
}

/** More jumps than this within a second is flashing: two on-and-offs. */
const JUMPS = 4, CALM_MS = 1500;

/** A new state. `own`: the lamp's own colour in the house, for a light that tells none. `now`: ms, the frames' clock. */
export function lampState(l: LampLight, r: { level: number; color?: Rgb; kelvin?: number; effect?: string }, own: Rgb, instant: boolean, now: number): void {
  const c: Rgb = r.level <= 0 ? l.to.c : r.color ? drawnColour(r.color, r.kelvin) : own;
  const far = Math.abs(r.level - l.to.i) > 0.25 || (r.level > 0 && l.to.i > 0 && c.some((v, i) => Math.abs(v - l.to.c[i]!) > 0.4));
  if (far) {
    l.jumps = [...l.jumps.filter((t) => now - t < 1000), now];
    if (l.jumps.length > JUMPS) { l.calmAt = 0.6 * Math.max(r.level, l.to.i); l.calmUntil = now + CALM_MS; }
  }
  l.to = { i: r.level, c };
  const m = r.level > 0 ? movementOf(r.effect) : null;
  l.move = m === 'other' ? null : m;
  l.named = m === 'other' ? String(r.effect).trim().slice(0, 40) : null;
  l.white = !r.color || !!r.kelvin;
  if (instant && now >= l.calmUntil) { l.at = { i: r.level, c: [...c] }; l.cur = { i: r.level, c: [...c] }; }
}

/** One frame at `t` ms. `still`: no movement (reduced motion, a still picture). True while it needs more frames. */
export function lampFrame(l: LampLight, t: number, ease: (cur: number, to: number, rate: number) => number, still: boolean): boolean {
  const calm = t < l.calmUntil, i = calm ? l.calmAt : l.to.i, c = calm ? l.at.c : l.to.c;
  l.at.i = ease(l.at.i, i, 6);
  l.at.c = l.at.c.map((v, k) => ease(v, c[k]!, 6)) as Rgb;
  if (!l.move || still || calm || l.at.i <= 0.001) { l.cur.i = l.at.i; l.cur.c = l.at.c; return calm; }
  const m = moved(l.move, l.at.c, l.white, t / 1000, l.seed);
  l.cur.i = l.at.i * m.k;
  l.cur.c = m.c;
  return true;
}

/** A part of a strip (#966) is dark while the strip's own light says off. One that cannot say how it is keeps its own
 *  reading: only an 'off' counts. */
export function segmentReading<R extends { level: number }>(r: R, main: { state?: unknown } | null | undefined): R {
  return main && main.state === 'off' ? { ...r, level: 0 } : r;
}
/** The bar of a segment Home Assistant has no state of: grey, as a covering without one. It gives no light. */
export const SEGMENT_GREY: Rgb = [0.12, 0.12, 0.13];

let quiet: MediaQueryList | null | undefined;
/** The person asked for less movement (followed while the page is open). */
export function lessMotion(): boolean {
  if (quiet === undefined) try { quiet = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null; } catch { quiet = null; }
  return !!quiet?.matches;
}
