// The MCP tool list (`home-studio mcp`, #238). Every agent session pays for this text, so keep it short:
// long help (the edit operations) is fetched with dry_run {help} instead. test/mcp.test.ts limits the size.
// A new tool (proposals, #236) is one entry here and one case in job.ts.

export interface Schema {
  type: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array';
  properties?: Record<string, Schema>; required?: string[]; additionalProperties?: false;
  items?: Schema; enum?: string[]; description?: string;
}
export interface Tool { name: string; description: string; inputSchema: Schema; annotations?: { readOnlyHint: true } }

const S: Schema = { type: 'string' }, N: Schema = { type: 'number' }, I: Schema = { type: 'integer' };
const d = (schema: Schema, description: string): Schema => ({ ...schema, description });
const house = d(S, 'file in the project (default house.yaml)');
const offset = d(I, 'continue truncated output');
const object = (properties: Record<string, Schema>, required?: string[]): Schema =>
  ({ type: 'object', properties: { house, ...properties }, ...(required ? { required } : {}), additionalProperties: false });
const read = (name: string, description: string, inputSchema: Schema): Tool => ({ name, description, inputSchema, annotations: { readOnlyHint: true } });

export const QUERY_COMMANDS = ['contents', 'near', 'clearance', 'violations', 'ground', 'spans', 'adjacent', 'place', 'footprint'];

export const CHANGE: Record<'ops' | 'do', Schema> = {
  ops: d({ type: 'array', items: { type: 'object' } }, 'edit operations'),
  do: d({ type: 'object', properties: { command: { type: 'string', enum: ['centre-window', 'against', 'match-pad'] }, target: S, options: { type: 'object' } }, required: ['command'], additionalProperties: false }, 'semantic command, instead of ops'),
};

export function tools(write: boolean): Tool[] {
  return [
    read('inspect', 'Summary of a house and its revision. A filter lists elements; since=REV gives what changed. Start here.',
      object({ floor: S, kind: S, id: S, fields: d(S, 'comma list, e.g. id,type,at,ref'), bounds: d(S, 'xmin,ymin,xmax,ymax'), limit: I, cursor: S, since: S, offset })),
    read('query', 'Spatial questions in compact text (metres). target: contents/adjacent/place=room, near=id or x,y, clearance/footprint=id, spans=wall or room, ground="x,y x,y". place needs size "w,d".',
      object({ command: { type: 'string', enum: QUERY_COMMANDS }, target: S, floor: S, radius: N, limit: I, size: S, rot: S, grid: N, clear: N, width: N, depth: N, height: N, fields: S, json: { type: 'boolean' }, offset }, ['command'])),
    read('health', 'Check the house: load warnings, geometry, clearance, assets, terrain. since=REV lists only new issues.',
      object({ since: S, json: { type: 'boolean' }, offset })),
    read('preview', 'Floor plan as a PNG image. floor "site" is the garden; focus frames an element.',
      object({ floor: S, focus: S, layers: d(S, 'comma list: rooms,walls,furniture,devices,labels,ids,relief'), pixels: I,
        bounds: d(S, 'crop x0,y0,x1,y1'), marks: d({ type: 'boolean' }, 'number the objects; the text maps numbers to ids') })),
    read('dry_run', 'Try a change without writing. Call with help="ops" (or an op name, or "do") before the first use. preview=true adds a before/after plan.',
      object({ ...CHANGE, expect: d(S, 'revision; needed for derived ids like main.walls[0]'), preview: { type: 'boolean' }, floor: S, help: S, offset })),
    ...(write ? [{
      name: 'apply', description: 'Write a change to the house file. ops or do exactly as in dry_run; expect = current revision.',
      // `do` is checked against the full schema above, without paying for it twice
      inputSchema: object({ ops: { type: 'array', items: { type: 'object' } }, do: { type: 'object' }, expect: S }, ['expect']),
    }] : []),
  ];
}

/** The first way `value` does not fit `schema`, or nothing. Covers only what the schemas above use. */
export function invalid(schema: Schema, value: unknown, at = 'arguments'): string | undefined {
  const is = schema.type === 'array' ? Array.isArray(value)
    : schema.type === 'object' ? !!value && typeof value === 'object' && !Array.isArray(value)
    : schema.type === 'integer' ? Number.isInteger(value)
    : schema.type === 'number' ? Number.isFinite(value)
    : typeof value === schema.type;
  if (!is) return `${at} must be ${schema.type === 'integer' || schema.type === 'array' || schema.type === 'object' ? 'an' : 'a'} ${schema.type}`;
  if (schema.enum && !schema.enum.includes(value as string)) return `${at} must be one of: ${schema.enum.join(', ')}`;
  if (schema.items) for (const [i, v] of (value as unknown[]).entries()) { const e = invalid(schema.items, v, `${at}[${i}]`); if (e) return e; }
  if (schema.properties) {
    const o = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (o[k] === undefined) return `${at}.${k} is required`;
    for (const [k, v] of Object.entries(o)) {
      if (!Object.hasOwn(schema.properties, k)) return `${at} has no property '${k.slice(0, 40)}'. It takes: ${Object.keys(schema.properties).join(', ')}`;
      const e = invalid(schema.properties[k], v, `${at}.${k}`);
      if (e) return e;
    }
  }
}
