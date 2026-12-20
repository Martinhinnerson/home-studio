// Checks a house file (as plain data) against schema/house.schema.json with a small JSON Schema
// validator of our own: the keywords the schema uses (type, enum, const, properties,
// additionalProperties, required, items, minItems, maxItems, minLength, minimum, maximum, pattern,
// anyOf, oneOf, propertyNames, $ref to #/...). Annotations (title, description, examples) are skipped.

import schemaJson from '../../schema/house.schema.json';

export type Schema = Record<string, any> | boolean;

export interface Problem {
  path: string;                    // "floors[1].walls[3].openings[0]"; "(top)" for the file itself
  at: (string | number)[];         // the same as a path for HouseDocument.get
  message: string;
}

export const HOUSE_SCHEMA: Record<string, any> = schemaJson as Record<string, any>;

export function pathString(at: (string | number)[]): string {
  if (!at.length) return '(top)';
  return at.map((p, i) => (typeof p === 'number' ? `[${p}]` : i ? `.${p}` : p)).join('');
}

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;                 // string, boolean, object, undefined
}

function typeOk(v: unknown, t: string): boolean {
  const k = typeOf(v);
  return k === t || (t === 'number' && k === 'integer');
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => equal((a as any)[k], (b as any)[k]));
}

const show = (v: unknown) => {
  const s = JSON.stringify(v);
  return s === undefined ? String(v) : s.length > 60 ? s.slice(0, 57) + '...' : s;
};

function resolve(root: Record<string, any>, ref: string): Schema {
  if (!ref.startsWith('#')) throw new Error(`schema: only local $ref are supported (${ref})`);
  let node: any = root;
  for (const part of ref.slice(1).split('/').filter(Boolean)) {
    node = node?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  if (node === undefined) throw new Error(`schema: $ref ${ref} not found`);
  return node;
}

const patterns = new Map<string, RegExp>();
const regex = (p: string) => {
  let r = patterns.get(p);
  if (!r) patterns.set(p, (r = new RegExp(p, 'u')));
  return r;
};

/** Every problem with `value` against `schema` (root: where $ref resolve). */
export function check(value: unknown, schema: Schema, root: Record<string, any> = schema as Record<string, any>, at: (string | number)[] = []): Problem[] {
  const out: Problem[] = [];
  const fail = (message: string, where = at) => out.push({ path: pathString(where), at: where, message });
  if (schema === true) return out;
  if (schema === false) {
    fail('is not allowed here');
    return out;
  }
  const s = schema;
  if (s.$ref) out.push(...check(value, resolve(root, s.$ref), root, at));
  if (s.type !== undefined) {
    const types: string[] = Array.isArray(s.type) ? s.type : [s.type];
    if (!types.some((t) => typeOk(value, t))) {
      fail(`${show(value)} is not of type ${types.map((t) => `'${t}'`).join(', ')}`);
      return out;                  // the rest would only repeat it
    }
  }
  if (s.const !== undefined && !equal(value, s.const)) fail(`${show(s.const)} was expected`);
  if (s.enum && !s.enum.some((e: unknown) => equal(value, e))) fail(`${show(value)} is not one of ${show(s.enum)}`);
  if (typeof value === 'string') {
    if (s.minLength !== undefined && [...value].length < s.minLength) fail(`${show(value)} is too short`);
    if (s.maxLength !== undefined && [...value].length > s.maxLength) fail(`${show(value)} is too long`);
    if (s.pattern !== undefined && !regex(s.pattern).test(value)) fail(`${show(value)} does not match '${s.pattern}'`);
  }
  if (typeof value === 'number') {
    if (s.minimum !== undefined && value < s.minimum) fail(`${value} is less than the minimum of ${s.minimum}`);
    if (s.maximum !== undefined && value > s.maximum) fail(`${value} is greater than the maximum of ${s.maximum}`);
  }
  if (Array.isArray(value)) {
    if (s.minItems !== undefined && value.length < s.minItems) fail(`${show(value)} should have at least ${s.minItems} item${s.minItems === 1 ? '' : 's'}`);
    if (s.maxItems !== undefined && value.length > s.maxItems) fail(`${show(value)} has more than ${s.maxItems} item${s.maxItems === 1 ? '' : 's'}`);
    if (s.items !== undefined) value.forEach((v, i) => out.push(...check(v, s.items, root, [...at, i])));
  }
  if (typeOf(value) === 'object') {
    const o = value as Record<string, unknown>;
    for (const k of s.required ?? []) if (!(k in o)) fail(`'${k}' is a required property`);
    const props: Record<string, Schema> = s.properties ?? {};
    for (const [k, v] of Object.entries(o)) {
      if (s.propertyNames !== undefined) {
        for (const p of check(k, s.propertyNames, root, [...at, k])) fail(`key ${p.message}`, [...at, k]);
      }
      if (k in props) out.push(...check(v, props[k], root, [...at, k]));
      else if (s.additionalProperties === false) fail(`'${k}' is not a known key here`, [...at, k]);
      else if (s.additionalProperties !== undefined && s.additionalProperties !== true) out.push(...check(v, s.additionalProperties, root, [...at, k]));
    }
  }
  if (s.anyOf && !s.anyOf.some((sub: Schema) => check(value, sub, root, at).length === 0)) {
    fail(`${show(value)} is not valid under any of the given schemas`);
  }
  if (s.oneOf) {
    const results = s.oneOf.map((sub: Schema) => check(value, sub, root, at));
    const ok = results.filter((r: Problem[]) => r.length === 0).length;
    if (ok === 0) {
      // the closest alternative's problems say more than "none matched"
      const deeper = results.filter((r: Problem[]) => r.every((p) => p.at.length > at.length));
      if (deeper.length) out.push(...deeper.reduce((m: Problem[], r: Problem[]) => (r.length < m.length ? r : m)));
      else fail(`${show(value)} is not valid under any of the given schemas`);
    } else if (ok > 1) fail(`${show(value)} is valid under more than one of the given schemas`);
  }
  if (s.allOf) for (const sub of s.allOf) out.push(...check(value, sub, root, at));
  if (s.not !== undefined && check(value, s.not, root, at).length === 0) fail(`${show(value)} should not be valid under ${show(s.not)}`);
  return out;
}

/** The house file's problems against the house schema, sorted by where they are; [] when there are none. */
export function validate(raw: unknown): Problem[] {
  const data = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith('_')))
    : raw;
  const out = check(data, HOUSE_SCHEMA, HOUSE_SCHEMA);
  const key = (p: Problem) => p.at.map((x) => (typeof x === 'number' ? String(x).padStart(6, '0') : x)).join('\u0000');
  return out.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}
