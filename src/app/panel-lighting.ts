// The Properties panel's Light section for a lamp (G2, #386): output, colour temperature, beam or profile (a
// strip: lumens per metre and direction), and the switch for the plan's light levels. Written through lamp.set.
import { numberField } from './controls.ts';
import { BUILTIN_PROFILES, STRIP_DIRS } from '../geom/photometry.ts';
import { lightingView } from './lighting-overlay.ts';
import type { Editor } from './editor.ts';
import { segmentsOf } from '../core/strip-segments.ts';
import { t } from './i18n.ts';

const DIR_WORDS: Record<string, string> = { down: t('Down'), up: t('Up (cove)'), out: t('Out to one side') };

export function lampLightSection(ed: Editor, v: any, update: (fields: Record<string, unknown>) => void,
  /** the field with where its value comes from (#346), when it has something to fall back to */
  inherit?: (key: string, label: string, unit: string, min: number, max: number) => HTMLElement | null): HTMLElement {
  const strip = v.kind === 'strip';
  const sec = document.createElement('div');
  sec.className = 'sec lamp-light';
  const title = document.createElement('h4');
  title.textContent = t('Light|lamp');
  sec.append(title);
  const row = (label: string, id: string, nodes: HTMLElement[]) => {
    const line = document.createElement('div'), name = document.createElement('label'), vals = document.createElement('div');
    line.className = 'f';
    vals.className = 'vals';
    name.htmlFor = id;
    name.textContent = label;
    vals.append(...nodes);
    line.append(name, vals);
    sec.append(line);
  };
  const number = (key: 'lumens' | 'lm_m' | 'kelvin' | 'beam', label: string, unit: string, placeholder: string, min: number, max: number) => {
    const own = inherit?.(key, label, unit, min, max);
    if (own) { sec.append(own); return; }
    const id = `lamp-${key}`;
    const field = numberField({ id, label, unit, placeholder, min, max, value: typeof v[key] === 'number' ? v[key] : undefined,
      commit: (value) => update({ [key]: value }) });
    const box = document.createElement('span'), i = document.createElement('i');
    box.className = 'unit';
    i.textContent = unit;
    box.append(field.input, i);
    row(label, id, [box, ...field.nodes.slice(2)]);
  };
  const select = (id: string, label: string, options: [string, string][], value: string, onChange: (v: string) => void) => {
    const input = document.createElement('select');
    input.id = id;
    for (const [val, text] of options) input.append(new Option(text, val));
    input.value = value;
    input.onchange = () => onChange(input.value);
    row(label, id, [input]);
  };
  if (strip) number('lm_m', t('Output per metre'), 'lm/m', t('not set'), 1, 100000);
  else number('lumens', Array.isArray(v.points) ? t('Output, each') : t('Output'), 'lm', v.watts !== undefined ? `${Math.round(Number(v.watts) * 90)}` : t('not set'), 1, 1000000);
  number('kelvin', t('Colour|light'), 'K', t('warm|light'), 1000, 20000);
  if (strip) {
    select('lamp-dir', t('Shines'), STRIP_DIRS.map((d) => [d, DIR_WORDS[d]!]), v.dir ?? 'down', (dir) => update({ dir: dir === 'down' ? null : dir, ...(dir === 'out' ? {} : { out: null }) }));
    if (v.dir === 'out') select('lamp-out', t('Faces'), [['n', t('North')], ['e', t('East')], ['s', t('South')], ['w', t('West')]], v.out ?? 's', (out) => update({ out }));
    // the lights of its parts (#966), in order; the shares written in the file stay while their number does
    const now = segmentsOf(v.segments), own = Array.isArray(v.segments) && typeof v.segments[0] === 'object';
    const input = document.createElement('input');
    input.id = 'lamp-segments';
    input.type = 'text'; input.spellcheck = false;
    input.placeholder = 'light.strip_segment_1, light.strip_segment_2';
    input.title = t('For a strip in segments (WLED, Hue gradient): the light of each part, from its first point, with commas between. The strip\'s own light above turns all of them off.');
    input.value = now.map((s) => s.entity).join(', ');
    input.onchange = () => {
      const ids = input.value.split(/[\s,;]+/).filter(Boolean);
      update({ segments: !ids.length ? null : own && ids.length === now.length ? now.map((s, i) => ({ entity: ids[i]!, from: s.from, to: s.to })) : ids, drop_refs: true });
    };
    row(t('Lights of its parts'), input.id, [input]);
  } else {
    number('beam', t('Beam angle'), '°', v.kind === 'spots' && v.profile === undefined ? '60' : t('all round'), 1, 180);
    const table = Array.isArray(v.profile);
    select('lamp-profile', t('Profile'), [['', t('From the beam angle')], ...Object.keys(BUILTIN_PROFILES).map((p): [string, string] => [p, p]), ...(table ? [['table', t('Table in the file')] as [string, string]] : [])],
      table ? 'table' : v.profile ?? '', (p) => { if (p !== 'table') update({ profile: p || null }); });
  }
  const hint = document.createElement('small');
  hint.textContent = strip ? t('Without an output per metre the strip is not counted in light levels. Upward light is not counted on the plan yet.')
    : t('A profile replaces the beam angle. Without an output (or watts) the lamp is not counted in light levels.');
  sec.append(hint, lightingView(ed).toggle(t('Show light levels on the plan')));
  return sec;
}
