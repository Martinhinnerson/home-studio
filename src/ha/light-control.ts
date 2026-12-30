// What a lamp may be told (#965): its brightness, colour, warmth and effect. Pure. The checks every way to Home Assistant
// shares (HaConnection.callService, control.ts, the panel's serviceAllowed) and what a lamp's own attributes offer.
// Data is built anew from checked values: nothing of what came in is passed on. Names from Home Assistant's
// developer docs (light entity: supported_color_modes, min/max_color_temp_kelvin, effect_list) and light/services.yaml.

import type { Action } from '../viewer/contract.ts';

export interface ServiceData { entity_id: string; brightness?: number; rgb_color?: [number, number, number]; color_temp_kelvin?: number; effect?: string; transition?: number }
/** One of these at a time: Home Assistant takes one colour, and an effect has its own. */
const LOOKS = ['rgb_color', 'color_temp_kelvin', 'effect'] as const;
/** What light.turn_on may carry besides entity_id. */
export const LIGHT_DATA: readonly string[] = ['brightness', ...LOOKS, 'transition'];
export const MAX_TRANSITION_S = 10;

const whole = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
/** An effect's name as text: no templates, no control characters. */
const effectName = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= 100 && !/\{[{%#]|[\u0000-\u001f\u007f]/.test(v);

/** The data of a call besides its entity, checked and built anew; or why not. `name`: domain.service, `fields`: what it takes. */
export function checkedData(name: string, fields: readonly string[], given: Record<string, unknown>): Omit<ServiceData, 'entity_id'> | string {
  const out: Omit<ServiceData, 'entity_id'> = {};
  for (const [k, v] of Object.entries(given)) {
    if (v === undefined) continue;
    if (!fields.includes(k)) return `${name} takes no ${k.slice(0, 40)}`;
    if (k === 'brightness') {
      if (!whole(v, 0, 255)) return 'brightness must be a whole number from 0 to 255';
      out.brightness = v;
    } else if (k === 'rgb_color') {
      if (!Array.isArray(v) || v.length !== 3 || ![0, 1, 2].every((i) => whole(v[i], 0, 255))) return 'rgb_color must be three whole numbers from 0 to 255';
      out.rgb_color = [v[0], v[1], v[2]];
    } else if (k === 'color_temp_kelvin') {
      if (!whole(v, 1000, 20000)) return 'color_temp_kelvin must be a whole number of kelvin';
      out.color_temp_kelvin = v;
    } else if (k === 'effect') {
      if (!effectName(v)) return 'effect must be the name of one of the lamp\'s effects';
      out.effect = v;
    } else if (k === 'transition') {
      if (typeof v !== 'number' || !(v >= 0 && v <= MAX_TRANSITION_S)) return `transition must be 0 to ${MAX_TRANSITION_S} seconds`;
      out.transition = v;
    } else return `${name} takes no ${k.slice(0, 40)}`;
  }
  if (LOOKS.filter((k) => out[k] !== undefined).length > 1) return 'one of rgb_color, color_temp_kelvin and effect at a time';
  return out;
}

export interface LightOffers { colour: boolean; kelvin: [number, number] | null; effects: string[] }
const COLOUR_MODES = ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'];

/** What a lamp's own attributes say it can do. */
export function lightOffers(a: Record<string, unknown> | undefined): LightOffers {
  const modes = Array.isArray(a?.supported_color_modes) ? a.supported_color_modes : [];
  const lo = Math.ceil(Number(a?.min_color_temp_kelvin ?? NaN)), hi = Math.floor(Number(a?.max_color_temp_kelvin ?? NaN));
  return {
    colour: modes.some((m) => COLOUR_MODES.includes(m as string)),
    kelvin: modes.includes('color_temp') && lo >= 1000 && hi <= 20000 && lo < hi ? [lo, hi] : null,
    effects: Array.isArray(a?.effect_list) ? [...new Set(a.effect_list.filter(effectName))] : [],
  };
}

/** Why this lamp, as Home Assistant reports it now, cannot be told this; null: it can. Never names what was asked for. */
export function lightRefusal(d: Omit<ServiceData, 'entity_id'>, lamp: { state?: unknown; attributes?: Record<string, unknown> } | undefined): string | null {
  if (LOOKS.every((k) => d[k] === undefined)) return null;
  if (!lamp || lamp.state === 'unavailable' || lamp.state === 'unknown') return 'Home Assistant has no state for this lamp, so nothing is sent';
  const o = lightOffers(lamp.attributes);
  if (d.rgb_color && !o.colour) return 'this lamp has no colours';
  if (d.color_temp_kelvin !== undefined) {
    if (!o.kelvin) return 'this lamp has no warm and cold white';
    if (d.color_temp_kelvin < o.kelvin[0] || d.color_temp_kelvin > o.kelvin[1]) return `this lamp takes ${o.kelvin[0]} to ${o.kelvin[1]} K`;
  }
  if (d.effect !== undefined && !o.effects.includes(d.effect)) return 'this lamp has no such effect';
  return null;
}

/** An action as POST /api/ha/control/perform takes it. Everything in its data goes along, so that what is not allowed is
 *  refused there, not quietly left out. */
export const actionOf = (a: Action): Record<string, unknown> => ({ ...a.data, kind: `${a.domain}.${a.service}`, entity_id: a.data?.entity_id });
