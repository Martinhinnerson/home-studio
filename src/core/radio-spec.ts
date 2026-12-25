// What the radio coverage estimate (#589) reads from the house file: the `radio:` keys on devices, walls and
// floors, the top-level `radio:` settings, and the built-in attenuation table. Pure; no geometry here.
//
// A device's radio: `radio: {tech, tx_dbm?, role?, power?}` or a list of them. A wall's or a floor slab's
// `radio:` is a material class name from the table, a number (dB at 2.4 GHz, scaled for 5 and 6 GHz) or
// {wifi24, wifi5, wifi6e} in dB. The top-level `radio:` overrides the table, the defaults and the thresholds.

type Fail = (m: string) => never;
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export type Tech = 'wifi24' | 'wifi5' | 'wifi6e' | 'zigbee' | 'thread';
export const TECHS: readonly Tech[] = ['wifi24', 'wifi5', 'wifi6e', 'zigbee', 'thread'];
export type Band = 'wifi24' | 'wifi5' | 'wifi6e';
export const BANDS: readonly Band[] = ['wifi24', 'wifi5', 'wifi6e'];
/** The band a technology's signal travels on: Zigbee and Thread are 2.4 GHz radios. */
export const bandOf = (t: Tech): Band => (t === 'zigbee' || t === 'thread' ? 'wifi24' : t);
/** Centre frequency, MHz, for the free-space loss at 1 m. */
export const FREQ_MHZ: Record<Band, number> = { wifi24: 2437, wifi5: 5500, wifi6e: 6500 };

export type Role = 'ap' | 'client' | 'coordinator' | 'border_router' | 'router' | 'end_device';
export const ROLES: readonly Role[] = ['ap', 'client', 'coordinator', 'border_router', 'router', 'end_device'];
export const isMesh = (t: Tech) => t === 'zigbee' || t === 'thread';

/** Attenuation, dB, of one wall or slab of a material class, per band. `ref`: the thickness (m) the figures are
 *  for; a thicker or thinner wall scales them (masonry only; 0.5 to 2 times). Rough figures from published
 *  indoor-propagation measurements (ITU-R P.2040, vendor planning guides); overridable in `radio.materials`. */
export interface Attenuation { wifi24: number; wifi5: number; wifi6e: number; ref?: number }
export const ATTENUATION: Record<string, Attenuation> = {
  drywall: { wifi24: 3, wifi5: 4, wifi6e: 5 },                   // a stud wall with plasterboard
  wood: { wifi24: 4, wifi5: 6, wifi6e: 7 },                      // solid timber, log, a wooden door
  exterior: { wifi24: 7, wifi5: 11, wifi6e: 13 },                // an insulated timber-frame outer wall with a façade
  aerated_concrete: { wifi24: 6, wifi5: 9, wifi6e: 11, ref: 0.2 },
  brick: { wifi24: 8, wifi5: 12, wifi6e: 14, ref: 0.25 },
  concrete: { wifi24: 13, wifi5: 20, wifi6e: 24, ref: 0.2 },
  stone: { wifi24: 15, wifi5: 22, wifi6e: 26, ref: 0.3 },
  glass: { wifi24: 2, wifi5: 3, wifi6e: 4 },                     // a plain window
  low_e_glass: { wifi24: 12, wifi5: 18, wifi6e: 22 },            // coated (energy) glass
  metal: { wifi24: 25, wifi5: 32, wifi6e: 35 },                  // steel, foil-backed insulation, a lift shaft
  door: { wifi24: 3, wifi5: 4, wifi6e: 5 },                      // a wooden door, taken as closed
  open: { wifi24: 0, wifi5: 0, wifi6e: 0 },                      // an open passage
  timber_floor: { wifi24: 10, wifi5: 14, wifi6e: 17 },           // a joist floor with boards and a ceiling
  concrete_floor: { wifi24: 20, wifi5: 28, wifi6e: 32, ref: 0.2 },
};

/** Words in a material id, layer name or construction name that say which class it is (English and Swedish). */
export const CLASS_WORDS: [RegExp, string][] = [
  [/(^|_)(steel|stål|metal|aluminium|alu|plåt|foil|folie)(_|$)/, 'metal'],
  [/(^|_)(low_?e|energy_?glass|energiglas)(_|$)/, 'low_e_glass'],
  [/(lättbetong|aerated|ytong|siporex|leca|gasbetong)/, 'aerated_concrete'],
  [/(concrete|betong)/, 'concrete'],
  [/(brick|tegel|block|kalksand)/, 'brick'],
  [/(^|_)(stone|granite|sten|granit)(_|$)/, 'stone'],
  [/(glass|glas)/, 'glass'],
  [/(^|_)(log|timmer|solid_wood|massivträ)(_|$)/, 'wood'],
  [/(gypsum|gips|plasterboard|drywall|stud|regel)/, 'drywall'],
];
/** A class by the words of a material id or name, or undefined. */
export function classOfWord(s: string | undefined | null): string | undefined {
  if (!s) return undefined;
  const k = s.toLowerCase().replace(/[^a-z0-9åäö]+/g, '_');
  return CLASS_WORDS.find(([re]) => re.test(k))?.[1];
}

/** How strong a class is, for choosing the strongest of a wall's layers. */
export const strength = (a: Attenuation) => a.wifi24;

/** A wall's or slab's own `radio:`: a class, dB at 2.4 GHz, or dB per band. */
export type RadioMaterial = string | number | Partial<Record<Band, number>>;

export interface DeviceRadio { tech: Tech; tx_dbm?: number; role?: Role; power?: 'mains' | 'battery' }

export interface RadioSettings {
  materials?: Record<string, Attenuation>;          // over the table (a new class, or new figures for one)
  exponent?: number;                                // the path-loss exponent beyond 1 m (default 2.2: walls are counted separately)
  height?: number;                                  // m above the floor where the grid is sampled (default 1.0)
  tx?: Partial<Record<Tech, number>>;               // default transmit power, dBm, per technology
  weak?: Partial<Record<Tech | 'wifi' | 'mesh', number>>;   // dBm below which a cell or link is weak
  offset?: Partial<Record<Tech, number>>;           // a calibration added to every modelled level (from measurements)
}

export const RADIO_DEFAULTS = {
  exponent: 2.2, height: 1.0, deviceHeight: 1.0, apHeight: 2.2,
  tx: { wifi24: 20, wifi5: 20, wifi6e: 20, zigbee: 8, thread: 8 } as Record<Tech, number>,
  /** Wi-Fi: under -67 dBm is weak (video calls suffer), under -80 dBm next to unusable. Mesh: a link under -85 dBm is unreliable. */
  weak: { wifi24: -67, wifi5: -67, wifi6e: -67, zigbee: -85, thread: -85 } as Record<Tech, number>,
  floor: -90,                                        // cells and links under this are "no signal"
};

const RADIO_KEYS = ['materials', 'exponent', 'height', 'tx', 'weak', 'offset'];

/** The top-level `radio:` settings, checked. */
export function radioSettingsOf(v: unknown, fail: Fail): RadioSettings {
  if (!isObj(v)) fail('radio: a mapping {materials, exponent, height, tx, weak, offset}');
  const r = v as Record<string, any>, out: RadioSettings = {};
  for (const k of Object.keys(r)) if (!RADIO_KEYS.includes(k)) fail(`radio.${k}: unknown key (${RADIO_KEYS.join(', ')})`);
  if (r.exponent != null) { if (!isNum(r.exponent) || r.exponent < 1 || r.exponent > 6) fail('radio.exponent: a number from 1 to 6'); out.exponent = r.exponent; }
  if (r.height != null) { if (!isNum(r.height) || r.height < 0 || r.height > 10) fail('radio.height: metres above the floor, 0 to 10'); out.height = r.height; }
  if (r.materials != null) {
    if (!isObj(r.materials)) fail('radio.materials: a mapping {class: {wifi24, wifi5, wifi6e, ref}}');
    out.materials = {};
    for (const [k, m] of Object.entries(r.materials as Record<string, any>)) {
      if (isNum(m)) { out.materials[k] = scaled(m); continue; }
      if (!isObj(m)) fail(`radio.materials.${k}: dB at 2.4 GHz, or {wifi24, wifi5, wifi6e, ref}`);
      for (const kk of Object.keys(m)) if (![...BANDS, 'ref'].includes(kk)) fail(`radio.materials.${k}.${kk}: unknown key (wifi24, wifi5, wifi6e, ref)`);
      for (const kk of Object.keys(m)) if (!isNum(m[kk]) || m[kk] < 0) fail(`radio.materials.${k}.${kk}: a number, 0 or more`);
      const base = ATTENUATION[k] ?? (isNum(m.wifi24) ? scaled(m.wifi24) : undefined);
      if (!base && !BANDS.every(b => isNum(m[b]))) fail(`radio.materials.${k}: a new class needs wifi24 (the others scale from it)`);
      out.materials[k] = { ...base!, ...m };
    }
  }
  const perTech = (key: 'tx' | 'weak' | 'offset', lo: number, hi: number, extra: string[] = []) => {
    if (r[key] == null) return;
    if (!isObj(r[key])) fail(`radio.${key}: a mapping by technology (${TECHS.join(', ')})`);
    const o: Record<string, number> = {};
    for (const [k, n] of Object.entries(r[key] as Record<string, unknown>)) {
      if (![...TECHS, ...extra].includes(k)) fail(`radio.${key}.${k}: one of ${[...TECHS, ...extra].join(', ')}`);
      if (!isNum(n) || n < lo || n > hi) fail(`radio.${key}.${k}: a number from ${lo} to ${hi}`);
      o[k] = n as number;
    }
    (out as any)[key] = o;
  };
  perTech('tx', -20, 36); perTech('weak', -110, -20, ['wifi', 'mesh']); perTech('offset', -40, 40);
  return out;
}

/** A class from a 2.4 GHz figure alone: 5 GHz about 1.5 times, 6 GHz about 1.75 times. */
export const scaled = (db24: number): Attenuation => ({ wifi24: db24, wifi5: Math.round(db24 * 15) / 10, wifi6e: Math.round(db24 * 17.5) / 10 });

/** A wall's or floor's `radio:` value, checked (undefined when absent). */
export function radioMaterialOf(v: unknown, where: string, fail: Fail): RadioMaterial | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (isNum(v) && v >= 0 && v <= 80) return v;
  if (isObj(v) && Object.keys(v).length && Object.entries(v).every(([k, n]) => (BANDS as readonly string[]).includes(k) && isNum(n) && n >= 0)) return v as Partial<Record<Band, number>>;
  return fail(`${where}: radio is a material class (${Object.keys(ATTENUATION).join(', ')}), dB at 2.4 GHz, or {wifi24, wifi5, wifi6e} in dB`);
}

/** What is wrong with a device's `radio:`, or undefined. */
export function deviceRadioProblem(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const list = Array.isArray(v) ? v : [v];
  if (!list.length) return 'radio: give {tech: wifi24|wifi5|wifi6e|zigbee|thread} or a list of them';
  for (const r of list) {
    if (!isObj(r)) return 'radio: a mapping {tech, tx_dbm, role, power} or a list of them';
    for (const k of Object.keys(r)) if (!['tech', 'tx_dbm', 'role', 'power'].includes(k)) return `radio.${k}: unknown key (tech, tx_dbm, role, power)`;
    if (!(TECHS as readonly string[]).includes(r.tech)) return `radio.tech: one of ${TECHS.join(', ')}`;
    if (r.tx_dbm != null && (!isNum(r.tx_dbm) || r.tx_dbm < -20 || r.tx_dbm > 36)) return 'radio.tx_dbm: dBm from -20 to 36';
    if (r.role != null && !(ROLES as readonly string[]).includes(r.role)) return `radio.role: one of ${ROLES.join(', ')}`;
    if (r.role != null) {
      const wifi = !isMesh(r.tech), ok = wifi ? ['ap', 'client'] : r.tech === 'zigbee' ? ['coordinator', 'router', 'end_device'] : ['border_router', 'router', 'end_device'];
      if (!ok.includes(r.role)) return `radio.role: a ${r.tech} radio is ${ok.join(', ')}`;
    }
    if (r.power != null && r.power !== 'mains' && r.power !== 'battery') return 'radio.power: mains or battery';
  }
  return undefined;
}
