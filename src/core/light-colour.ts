// The colour a Home Assistant light shows (#964), from its attributes. Pure: no DOM, no three.js, no imports.
// Attribute names and which colour mode fills which of them: Home Assistant's light component, const.py
// (LightEntityStateAttribute, LightEntityCapabilityAttribute) and entity.py (state_attributes), and util/color.py for
// how white channels mix (github.com/home-assistant/core, read 2026-12-29).

export type Rgb = [number, number, number];

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** `n` numbers, or undefined (Home Assistant gives null while a colour does not apply). */
function numbers(v: unknown, n: number): number[] | undefined {
  if (!Array.isArray(v) || v.length !== n) return undefined;
  const out = v.map(num);
  return out.every((x) => x !== undefined) ? out as number[] : undefined;
}

/** Colour temperature to rgb 0..1 (Tanner Helland's approximation, the one Home Assistant uses). */
export function kelvinToRgb(k: number): Rgb {
  const t = Math.min(40000, Math.max(1000, k)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [r, g, b].map((v) => clamp01(v / 255)) as Rgb;
}

/** Hue 0..360 and saturation 0..1 at full value. */
export function hueToRgb(hue: number, sat = 1): Rgb {
  const f = (n: number) => { const k = (n + (((hue % 360) + 360) % 360) / 60) % 6; return 1 - sat * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}

/** A hue (0 to 360) and a saturation (0 to 1) as the three whole numbers Home Assistant takes. */
export const rgbOf = (hue: number, sat: number): Rgb => hueToRgb(hue, Math.min(1, Math.max(0, sat))).map((v) => Math.round(v * 255)) as Rgb;
/** The hue and saturation of a colour. */
export function hueSat([r, g, b]: readonly number[]): { hue: number; sat: number } {
  const max = Math.max(r!, g!, b!), d = max - Math.min(r!, g!, b!);
  if (!(d > 0)) return { hue: 0, sat: 0 };
  const x = max === r ? (g! - b!) / d : max === g ? 2 + (b! - r!) / d : 4 + (r! - g!) / d;
  return { hue: (x * 60 + 360) % 360, sat: d / max };
}

/** CIE 1931 xy to sRGB at full value (the usual D65 matrix; only used when a light gives no rgb_color). */
function xyToRgb(x: number, y: number): Rgb | undefined {
  if (!(y > 0)) return undefined;
  const X = x / y, Z = (1 - x - y) / y;
  const lin = [3.2406 * X - 1.5372 - 0.4986 * Z, -0.9689 * X + 1.8758 + 0.0415 * Z, 0.0557 * X - 0.204 + 1.057 * Z].map((v) => Math.max(0, v));
  const m = Math.max(...lin);
  return m > 0 ? lin.map((v) => { const c = v / m; return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; }) as Rgb : undefined;
}

export interface LightColour {
  /** As on a screen (sRGB), 0..1. */
  color?: Rgb;
  /** Set when the light is a white of this temperature, not a colour. */
  kelvin?: number;
}

/** Home Assistant's defaults (light/const.py) for a light that does not say how warm and cold its whites are. */
const MIN_KELVIN = 2000, MAX_KELVIN = 6535;
/** An rgbw light does not say how warm its white channel is: taken as an ordinary warm white bulb. Not confirmed for any light. */
const WHITE_CHANNEL_KELVIN = 2700;

/** The colour channels with a white added, as bright as the brightest channel (color_rgbw_to_rgb, color_rgbww_to_rgb). */
function withWhite(rgb: number[], white: Rgb, level: number): Rgb | undefined {
  const sum = rgb.map((v, i) => v / 255 + white[i]! * level), m = Math.max(...sum);
  return m > 0 ? sum.map((v) => clamp01(v / m)) as Rgb : undefined;
}

/** What colour a light that is on shows. Nothing for one with no colour of its own to tell (on/off, brightness only,
 *  its white channel alone): the lamp's own colour in the house is right then. */
export function lightColour(a: Record<string, any>): LightColour {
  const k = num(a.color_temp_kelvin), white = (kelvin: number): LightColour => ({ color: kelvinToRgb(kelvin), kelvin });
  const rgb255 = numbers(a.rgb_color, 3), hs = numbers(a.hs_color, 2), xy = numbers(a.xy_color, 2);
  const rgb = rgb255 ? rgb255.map((v) => clamp01(v / 255)) as Rgb : hs ? hueToRgb(hs[0]!, clamp01(hs[1]! / 100)) : xy ? xyToRgb(xy[0]!, xy[1]!) : undefined;
  const plain = (): LightColour => (rgb ? { color: rgb } : k ? white(k) : {});
  switch (a.color_mode) {
    case 'onoff': case 'brightness': case 'white': return {};
    case 'color_temp': return k ? white(k) : plain();
    case 'rgbw': {
      const c = numbers(a.rgbw_color, 4);
      if (!c) return plain();
      if (c[3]! > 0 && Math.max(c[0]!, c[1]!, c[2]!) <= 0) return {};
      const color = withWhite(c.slice(0, 3), kelvinToRgb(WHITE_CHANNEL_KELVIN), c[3]! / 255);
      return color ? { color } : {};
    }
    case 'rgbww': {
      const c = numbers(a.rgbww_color, 5);                 // red, green, blue, cold white, warm white
      if (!c) return plain();
      const cold = c[3]!, warm = c[4]!;
      if (cold + warm <= 0) { const color = withWhite(c.slice(0, 3), [0, 0, 0], 0); return color ? { color } : {}; }
      const lo = 1e6 / (num(a.max_color_temp_kelvin) || MAX_KELVIN), hi = 1e6 / (num(a.min_color_temp_kelvin) || MIN_KELVIN);
      const kelvin = Math.round(1e6 / (lo + (hi - lo) * warm / (cold + warm)));
      if (Math.max(c[0]!, c[1]!, c[2]!) <= 0) return white(kelvin);
      return { color: withWhite(c.slice(0, 3), kelvinToRgb(kelvin), Math.max(cold, warm) / 255) };
    }
    default: return plain();                               // hs, xy, rgb; also a light that gives no color_mode
  }
}
