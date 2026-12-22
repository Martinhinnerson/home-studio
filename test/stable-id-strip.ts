// Test helper (D5): ops stamp durable ids ("w-", "o-", "r-" and six base-36 characters) on what they
// edit. Tests about other behaviour compare the file without them; test/stable-ids.test.ts covers ids.
const GEN = /^[wor]-[0-9a-z]{6}$/;
export function stripIds<T>(v: T): T {
  if (Array.isArray(v)) return v.map(stripIds) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k, x]) => !(k === 'id' && typeof x === 'string' && GEN.test(x))).map(([k, x]) => [k, stripIds(x)])) as T;
  return v;
}
export const stripIdText = (s: string) => s.replace(/,? ?id: [wor]-[0-9a-z]{6}\b/g, '').replace(/\n\s*id: [wor]-[0-9a-z]{6}\b/g, '');
