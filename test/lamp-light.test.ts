// How a light's attributes become the light in the room (#964): made-up attributes, in Home Assistant's own names.
import { describe, expect, test } from 'bun:test';
import { kelvinToRgb, lightColour, type Rgb } from '../src/core/light-colour.ts';
import { normalise } from '../src/core/capabilities.ts';
import { SimulatedStates } from '../src/app/render-sim.ts';
import { attributeAllowList } from '../src/ha/live.ts';
import { drawnColour, lampFrame, lampLight, lampState, moved, movementOf, type LampLight, type Movement } from '../src/viewer/lamp-light.ts';

const WARM: Rgb = [1, 0.78, 0.52];
const near = (a: readonly number[] | undefined, b: readonly number[], d = 0.02) => { expect(a).toBeDefined(); a!.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(d)); };

describe('a light by its colour mode', () => {
  test('on/off, brightness and the white channel alone keep the lamp\'s own colour', () => {
    for (const color_mode of ['onoff', 'brightness', 'white']) expect(lightColour({ color_mode, brightness: 200, rgb_color: [255, 255, 255] })).toEqual({});
    expect(lightColour({})).toEqual({});
    expect(lightColour({ color_mode: 'rgbw', rgbw_color: [0, 0, 0, 255], rgb_color: [255, 255, 255] })).toEqual({});
  });
  test('color_temp follows the kelvin, not the rgb beside it', () => {
    expect(lightColour({ color_mode: 'color_temp', color_temp_kelvin: 2200, rgb_color: [1, 2, 3] })).toEqual({ color: kelvinToRgb(2200), kelvin: 2200 });
    expect(lightColour({ color_temp_kelvin: 4000, rgb_color: null })).toMatchObject({ kelvin: 4000 });
  });
  test('hs, xy and rgb take rgb_color, else their own', () => {
    for (const color_mode of ['hs', 'xy', 'rgb', undefined]) expect(lightColour({ color_mode, rgb_color: [255, 0, 51], color_temp_kelvin: null })).toEqual({ color: [1, 0, 0.2] });
    near(lightColour({ color_mode: 'hs', hs_color: [240, 100] }).color, [0, 0, 1]);
    near(lightColour({ color_mode: 'xy', xy_color: [0.64, 0.33] }).color, [1, 0, 0]);
    near(lightColour({ color_mode: 'xy', xy_color: [0.3127, 0.329] }).color, [1, 1, 1]);
  });
  test('rgbw: the white is mixed in as a warm white', () => {
    expect(lightColour({ color_mode: 'rgbw', rgbw_color: [255, 0, 0, 0] }).color).toEqual([1, 0, 0]);
    const c = lightColour({ color_mode: 'rgbw', rgbw_color: [255, 0, 0, 128] }).color!;
    expect(c[0]).toBe(1); expect(c[1]).toBeGreaterThan(c[2]); expect(c[1]).toBeLessThan(0.5);
  });
  test('rgbww: only warm white on is warm white, not grey; both are in between', () => {
    const a = { color_mode: 'rgbww', min_color_temp_kelvin: 2700, max_color_temp_kelvin: 6500 };
    expect(lightColour({ ...a, rgbww_color: [0, 0, 0, 0, 255] })).toEqual({ color: kelvinToRgb(2700), kelvin: 2700 });
    expect(lightColour({ ...a, rgbww_color: [0, 0, 0, 255, 0] }).kelvin).toBe(6500);
    const mid = lightColour({ ...a, rgbww_color: [0, 0, 0, 100, 100] }).kelvin!;
    expect(mid).toBeGreaterThan(3500); expect(mid).toBeLessThan(4200);                       // the middle in mired, as Home Assistant
    expect(lightColour({ color_mode: 'rgbww', rgbww_color: [0, 0, 0, 0, 9] }).kelvin).toBe(2000);
    expect(lightColour({ ...a, rgbww_color: [0, 0, 255, 0, 0] })).toEqual({ color: [0, 0, 1] });
  });
  test('attributes that are no colours change nothing', () => {
    expect(lightColour({ color_mode: 'hs', rgb_color: [255, 'x', 0] })).toEqual({});
    expect(lightColour({ color_mode: 'rgbw', rgbw_color: [0, 0, 0, 0] })).toEqual({});
    expect(lightColour({ color_mode: 'rgbww', rgbww_color: null, rgb_color: [0, 255, 0] })).toEqual({ color: [0, 1, 0] });
  });
  test('normalise carries kelvin and effect, and the live stream lets them through', () => {
    expect(normalise('light', { state: 'on', attributes: { color_mode: 'color_temp', color_temp_kelvin: 3000, effect: 'Candle' } })).toMatchObject({ kelvin: 3000, effect: 'Candle' });
    expect(normalise('light', { state: 'off', attributes: { effect: 'Candle' } }).effect).toBeUndefined();
    const live = attributeAllowList('light');
    for (const k of ['effect', 'rgbw_color', 'rgbww_color', 'supported_color_modes', 'min_color_temp_kelvin', 'max_color_temp_kelvin']) expect(live).toContain(k);
    expect(live).toContain('effect_list');                 // the controls offer it (#965)
  });
});

describe('the light in the room', () => {
  test('2700 K is the lamps\' own warm white; warmer is warmer, never orange', () => {
    near(drawnColour(kelvinToRgb(2700), 2700), WARM, 0.02);
    const c = drawnColour(kelvinToRgb(2200), 2200);
    expect(c[1]).toBeGreaterThan(0.65); expect(c[2]).toBeGreaterThan(0.25); expect(c[2]).toBeLessThan(WARM[2]);
    near(drawnColour(kelvinToRgb(6500), 6500), [1, 1, 1], 0.03);
  });
  test('a colour bulb set to a white by hue is drawn as that white; a colour is the colour', () => {
    near(drawnColour([1, 167 / 255, 87 / 255]), WARM, 0.03);
    for (const [c, i] of [[[1, 0, 0], 0], [[0, 1, 0], 1], [[0, 0, 1], 2]] as const) {
      const d = drawnColour([...c] as Rgb);
      d.forEach((v, k) => (k === i ? expect(v).toBeCloseTo(0.6, 5) : expect(v).toBe(0)));
    }
    const orange = drawnColour([1, 0.5, 0]);
    expect(orange[1] / orange[0]).toBeLessThan(0.3);
  });
});

describe('effects', () => {
  test('names of the integrations', () => {
    for (const e of [null, undefined, '', 'off', 'None', 'Solid', 'no_effect', 'effect_stop']) expect(movementOf(e)).toBeNull();
    for (const e of ['colorloop', 'effect_colorloop', 'Rainbow', 'Colorloop', 'prism']) expect(movementOf(e)).toBe('hue');
    for (const e of ['candle', 'fire', 'effect_flame', 'Fire Flicker', 'Flicker']) expect(movementOf(e)).toBe('flame');
    for (const e of ['breathe', 'Pulse', 'Strobe', 'Strobe Mega', 'Strobe Rainbow', 'Blink', 'Chase Flash', 'Lightning']) expect(movementOf(e)).toBe('pulse');
    for (const e of ['Aurora', 'Pacifica', 'enchant', '极光']) expect(movementOf(e)).toBe('other');
  });
  test('no movement comes near flashing', () => {
    for (const m of ['hue', 'flame', 'pulse'] as Movement[]) {
      let last = moved(m, WARM, true, 0, 0.3), turns = 0, dir = 0, lo = 1;
      for (let i = 1; i <= 60 * 50; i++) {                            // a minute at 50 frames a second
        const now = moved(m, WARM, true, i / 50, 0.3), d = Math.sign(now.k - last.k);
        if (d && dir && d !== dir) turns++;
        if (d) dir = d;
        lo = Math.min(lo, now.k);
        now.c.forEach((v, k) => expect(Math.abs(v - last.c[k]!)).toBeLessThan(0.05));
        last = now;
      }
      if (m === 'flame') expect(lo).toBeGreaterThan(0.79);              // small enough not to count as a flash (WCAG: 10 %-steps of a bright white)
      else expect(turns / 2 / 60).toBeLessThan(0.5);                    // swings a second
    }
  });
});

test('Simulated: a lamp\'s light in Home Assistant\'s own attributes, read back as chosen (#964)', () => {
  const sim = new SimulatedStates({ lamps: [{ entity: 'light.a', floor: 'g' }] } as never, { latitude: 55, longitude: 13, timeZone: 'UTC' });
  const own = sim.light('light.a');
  expect(own).toMatchObject({ light: 'own', effect: '' });
  sim.setLight('light.a', { ...own, light: 'colour', rgb: [255, 0, 0], effect: 'candle' });
  expect(sim.state('light.a')).toMatchObject({ state: 'on', attributes: { color_mode: 'rgb', rgb_color: [255, 0, 0], effect: 'candle' } });
  sim.setLight('light.a', { ...own, light: 'white', kelvin: 2200 });
  expect(sim.light('light.a')).toMatchObject({ light: 'white', kelvin: 2200, effect: '' });
  sim.setLight('light.a', own);
  expect(Object.keys(sim.state('light.a')!.attributes)).toEqual(['friendly_name']);
});

const ease = (cur: number, to: number, rate: number) => { const n = cur + (to - cur) * Math.min(1, 0.016 * rate); return Math.abs(to - n) < 0.002 ? to : n; };
const run = (l: LampLight, from: number, ms: number, still = false) => { let more = false; for (let t = from; t < from + ms; t += 16) more = lampFrame(l, t, ease, still); return more; };

describe('a lamp', () => {
  test('a plain lamp eases to its own colour and then rests', () => {
    const l = lampLight('light.a', WARM);
    lampState(l, { level: 1 }, WARM, false, 0);
    expect(run(l, 0, 2000)).toBe(false);
    expect(l.cur).toEqual({ i: 1, c: WARM });
  });
  test('an effect moves; reduced motion gives a steady lamp in its colour', () => {
    const l = lampLight('light.a', WARM);
    lampState(l, { level: 1, color: [1, 0, 0], effect: 'colorloop' }, WARM, true, 0);
    expect(run(l, 0, 500)).toBe(true);
    const a = [...l.cur.c]; run(l, 500, 6000);
    expect(l.cur.c).not.toEqual(a as Rgb);
    expect(run(l, 7000, 2000, true)).toBe(false);
    expect(l.cur).toEqual({ i: 1, c: drawnColour([1, 0, 0]) });
  });
  test('an unknown effect: steady, its name for the tag, gone with the effect or the light', () => {
    const l = lampLight('light.a', WARM);
    lampState(l, { level: 1, effect: ' Aurora ' }, WARM, true, 0);
    expect(l.named).toBe('Aurora'); expect(l.move).toBeNull(); expect(run(l, 0, 100)).toBe(false);
    lampState(l, { level: 1, effect: 'Solid' }, WARM, true, 0); expect(l.named).toBeNull();
    lampState(l, { level: 1, effect: 'Aurora' }, WARM, true, 0); lampState(l, { level: 0 }, WARM, true, 0); expect(l.named).toBeNull();
  });
  test('a lamp whose state flips fast is held steady, and then follows again', () => {
    for (const instant of [false, true]) {
      const l = lampLight('light.a', WARM), seen: number[] = [];
      for (let i = 0; i < 40; i++) { lampState(l, { level: i % 2 ? 0 : 1 }, WARM, instant, i * 100); run(l, i * 100, 100); if (i > 20) seen.push(l.cur.i); }
      expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(0.05);
      expect(run(l, 4000, 500)).toBe(true);                             // more frames, until it lets go
      expect(run(l, 4500, 3000)).toBe(false);
      expect(l.cur.i).toBe(0);
    }
  });
  test('switching by hand is followed', () => {
    const l = lampLight('light.a', WARM);
    for (let i = 0; i < 8; i++) lampState(l, { level: i % 2 ? 0 : 1 }, WARM, false, i * 300);
    expect(l.calmUntil).toBe(0);
  });
});
