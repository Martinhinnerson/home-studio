// Live, simulated (#964): the light of the made-up lamps. One lamp or all of them: its own light, a white from warm to
// cold, or a colour; and an effect. Made-up states only, as everything in this panel.
import { h } from './panel.ts';
import { SIM_EFFECTS, type SimLight, type SimulatedStates } from './render-sim.ts';
import { t } from './i18n.ts';

const ALL = '*';
const KELVINS = [2200, 2700, 4000, 6500];
const hex = (rgb: readonly number[]) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');

/** `changed`: the lamps' boxes follow (choosing a light turns the lamp on). */
export function lightRow(src: SimulatedStates, changed: () => void): HTMLElement {
  const lamps = src.entities.lamps;
  const which = h('select', { 'data-sim': 'light-lamp', 'aria-label': t('Lamp to colour') }) as HTMLSelectElement;
  which.add(new Option(t('All lamps'), ALL));
  for (const l of lamps) which.add(new Option(l.label, l.entity));
  const light = h('select', { 'data-sim': 'light-colour', 'aria-label': t('Light|lamp') }) as HTMLSelectElement;
  light.add(new Option(t('The lamp\'s own light'), 'own'));
  const whites: Record<number, string> = { 2200: t('Candle white'), 2700: t('Warm white'), 4000: t('Neutral white'), 6500: t('Daylight white') };
  for (const k of KELVINS) light.add(new Option(`${whites[k]} (${k} K)`, String(k)));
  light.add(new Option(t('Colour…|light'), 'colour'));
  const colour = h('input', { type: 'color', 'data-sim': 'light-rgb', 'aria-label': t('Colour of the light') }) as HTMLInputElement;
  const effect = h('select', { 'data-sim': 'light-effect', 'aria-label': t('Effect') }) as HTMLSelectElement;
  const names = { '': t('No effect'), colorloop: t('Colour loop'), candle: t('Candle'), breathe: t('Slow pulse') };
  for (const e of SIM_EFFECTS) effect.add(new Option(names[e], e));

  const row = (label: string, el: HTMLElement) => h('label', { class: 'auto-field' }, h('span', {}, label), el);
  const own = row(t('Colour'), colour);
  const chosen = () => (which.value === ALL ? lamps.map((l) => l.entity) : [which.value]);
  const show = () => {
    const l = src.light(chosen()[0]!);
    light.value = l.light === 'white' ? String(l.kelvin) : l.light;
    if (light.selectedIndex < 0) light.value = 'own';
    colour.value = hex(l.rgb); own.hidden = l.light !== 'colour'; effect.value = l.effect;
  };
  const set = () => {
    const v = light.value, kelvin = Number(v), n = parseInt(colour.value.slice(1), 16);
    const l: SimLight = { light: v === 'own' || v === 'colour' ? v : 'white', kelvin: Number.isFinite(kelvin) ? kelvin : 2700,
      rgb: [n >> 16, (n >> 8) & 255, n & 255], effect: effect.value };
    for (const e of chosen()) src.setLight(e, l);
    own.hidden = v !== 'colour';
    changed();
  };
  which.onchange = show;
  light.onchange = effect.onchange = set;
  colour.oninput = set;
  show();
  return h('div', { class: 'render-light' }, row(t('Lamp'), which), row(t('Light|lamp'), light), own, row(t('Effect'), effect));
}
