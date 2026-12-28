// The MCP tool list (`home-studio mcp`, #238). Every agent session pays for this text, so keep it short:
// long help (the edit operations) is fetched with dry_run {help} instead. test/mcp.test.ts limits the size.
// A new tool is one entry here and one case in job.ts.

export interface Schema {
  type: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array';
  properties?: Record<string, Schema>; required?: string[]; additionalProperties?: false;
  items?: Schema; enum?: string[]; description?: string;
}
export interface Tool { name: string; description: string; inputSchema: Schema; annotations: { readOnlyHint: boolean; destructiveHint?: boolean } }

const S: Schema = { type: 'string' }, N: Schema = { type: 'number' }, I: Schema = { type: 'integer' };
const d = (schema: Schema, description: string): Schema => ({ ...schema, description });
// `house` and `offset` are not described in every tool: inspect and the server's instructions say what `house` is, and
// a truncated result says how to use `offset`.
const object = (properties: Record<string, Schema>, required?: string[]): Schema =>
  ({ type: 'object', properties: { house: S, ...properties }, ...(required ? { required } : {}), additionalProperties: false });
const read = (name: string, description: string, inputSchema: Schema): Tool => ({ name, description, inputSchema, annotations: { readOnlyHint: true } });

export const QUERY_COMMANDS = ['contents', 'near', 'clearance', 'violations', 'ground', 'spans', 'adjacent', 'place', 'footprint', 'uses'];

export const CHANGE: Record<'ops' | 'do', Schema> = {
  ops: d({ type: 'array', items: { type: 'object' } }, 'edit operations'),
  do: d({ type: 'object', properties: { command: { type: 'string', enum: ['centre-window', 'against', 'match-pad'] }, target: S, options: { type: 'object' } }, required: ['command'], additionalProperties: false }, 'instead of ops'),
};

const B: Schema = { type: 'boolean' };
const SNAPSHOTS: Schema = { type: 'array', items: S };
/** `proposal` actions; the second list changes the house (or decides a proposal) and needs --write. */
export const PROPOSAL_ACTIONS = ['create', 'list', 'show', 'check'], PROPOSAL_WRITES = ['accept', 'reject', 'undo'];

/** `recipe` actions; 'apply' needs --write. */
export const RECIPE_ACTIONS = ['list', 'show', 'dry_run', 'propose'];
const recipe = (write: boolean): Tool => ({
  name: 'recipe',
  description: `Modelling recipes: list, show (params), dry_run, propose (for review)${write ? ', apply' : ''}. propose${write ? '/apply' : ''}: expect.`,
  inputSchema: object({ action: { type: 'string', enum: write ? [...RECIPE_ACTIONS, 'apply'] : RECIPE_ACTIONS }, name: S, params: { type: 'object' }, expect: S, offset: I }, ['action']),
  annotations: { readOnlyHint: false, destructiveHint: write },
});

/** `trial` actions (design trials, cli/trial.ts); the second list changes the house or removes layouts and needs --write. */
export const TRIAL_ACTIONS = ['run', 'compare', 'list', 'propose'], TRIAL_WRITES = ['adopt', 'discard'];
// `run` and `propose` store files beside the house even without --write, so it is never readOnlyHint.
const trial = (write: boolean): Tool => ({
  name: 'trial',
  description: `Try layouts: run (set, expect, layouts={name:[ops]}), compare, list, propose${write ? ', adopt, discard' : ''}.`,
  inputSchema: object({ action: { type: 'string', enum: write ? [...TRIAL_ACTIONS, ...TRIAL_WRITES] : TRIAL_ACTIONS }, set: S, layout: S, expect: S, layouts: { type: 'object' }, title: S, reason: S, json: B, offset: I }, ['action']),
  annotations: { readOnlyHint: false, destructiveHint: write },
});

/** Numbered references (#313): "#7" as an op's target, read from these marks legends. */
const REFS: Record<string, Schema> = { legends: { type: 'array', items: S }, image: S };

/** Read-only questions about the model joined to Home Assistant snapshot files (core/home-knowledge.ts). */
const knowledge = read('knowledge', 'Ask the model + HA snapshot files. windows: contact sensors; find: text or filter. answer: present|absent|unknown.',
  object({ ask: { type: 'string', enum: ['windows', 'batteries', 'links', 'entities', 'completeness', 'find'] }, snapshot: SNAPSHOTS, links: S, entity: S,
    floor: S, room: S, rel: S, answer: S, fresh: S, fields: S, limit: I, cursor: S, text: S, filter: { type: 'object' } }, ['ask']));

/** The HA placement guide (#367, cli/place-guide.ts); skip/unskip keep a private file, place (--write) edits the house. */
export const GUIDE_ACTIONS = ['list', 'next', 'skip', 'unskip'];
const guide = (write: boolean): Tool => ({
  name: 'place_guide',
  description: `HA devices to place, room by room${write ? '. place: id, at "x,y", expect' : ''}.`,
  inputSchema: object({ action: { type: 'string', enum: write ? [...GUIDE_ACTIONS, 'place'] : GUIDE_ACTIONS }, snapshot: S, id: S, only: S, ...(write ? { at: S, floor: S, expect: S } : {}), offset: I }, ['action', 'snapshot']),
  annotations: { readOnlyHint: false, destructiveHint: write },
});

/** Automation drafts by place (#286, cli/automation.ts). `draft` stores a file in the project's private automations
 *  folder, never the house and never Home Assistant, so it is allowed read-only and is never readOnlyHint. */
export const AUTOMATION_ACTIONS = ['help', 'list', 'show', 'draft', 'explain', 'resolve', 'simulate', 'scenario'];
const automation: Tool = {
  name: 'automation',
  description: 'HA automation drafts by place, never live: help (format first), draft (name, draft), list, show, explain, resolve (HA YAML), simulate (events), scenario.',
  inputSchema: object({ action: { type: 'string', enum: AUTOMATION_ACTIONS }, name: S, draft: { type: 'object' }, force: B, events: { type: 'object' }, date: S, offset: I }, ['action']),
  annotations: { readOnlyHint: false, destructiveHint: false },
};

/** Whether a call starts Chrome (the 3D preview): such a process is asked to stop, so that it can close Chrome. */
export const browses = (tool: string, args: Record<string, unknown>) => tool === 'preview' && args.view === 'iso';

/** Whether a call writes any file: such a call is never killed halfway. */
export const writes = (tool: string, args: Record<string, unknown>) => tool === 'apply'
  || (tool === 'recipe' && (args.action === 'propose' || args.action === 'apply'))
  || (tool === 'trial' && args.action !== 'compare' && args.action !== 'list')
  || (tool === 'place_guide' && args.action !== 'list' && args.action !== 'next')
  || (tool === 'automation' && args.action === 'draft')
  || (tool === 'proposal' && !(args.action === 'list' || args.action === 'show' || (args.action === 'check' && !args.rebase)));

// It stores files of its own even without --write, so it is never readOnlyHint.
const proposal = (write: boolean): Tool => ({
  name: 'proposal',
  description: `Edits for owner review: create (expect, proposal={title,reason,groups:[{id,ops,requires}]}), list, show, check${write ? '. accept (expect) and undo change the house' : ', never the house'}.`,
  inputSchema: object({ action: { type: 'string', enum: write ? [...PROPOSAL_ACTIONS, ...PROPOSAL_WRITES] : PROPOSAL_ACTIONS }, id: S, proposal: { type: 'object' }, expect: S,
    groups: d(S, 'a,b'), all: B, ops: B, preview: B, floor: S, rebase: B, ...(write ? { drop_refs: B, note: S } : {}), offset: I }, ['action']),
  annotations: { readOnlyHint: false, destructiveHint: write },
});

export function tools(write: boolean, hideHa = false): Tool[] {
  return [
    read('inspect', 'House summary and revision. A filter lists elements; since=REV gives changes. Start here.',
      object({ house: d(S, 'file in the project (default house.yaml)'), floor: S, kind: S, id: S, fields: d(S, 'e.g. id,type,at,ref'), bounds: d(S, 'xmin,ymin,xmax,ymax'), limit: I, cursor: S, since: S, offset: I })),
    read('query', 'Spatial questions, compact text (metres). target: contents/adjacent/place=room, near=id or x,y, clearance/footprint=id, spans=wall or room, ground="x,y x,y", uses=component or door/window style id. place needs size "w,d".',
      object({ command: { type: 'string', enum: QUERY_COMMANDS }, target: S, floor: S, radius: N, limit: I, size: S, rot: S, grid: N, clear: N, width: N, depth: N, height: N, fields: S, json: { type: 'boolean' }, offset: I }, ['command'])),
    read('health', 'Load warnings, geometry, clearance, assets, terrain, HA (snapshot). since=REV: only new.',
      object({ since: S, snapshot: SNAPSHOTS, json: B, offset: I })),
    read('preview', 'Plan PNG; view "iso" is 3D; floor "site": garden; focus frames.',
      object({ view: { type: 'string', enum: ['plan', 'iso'] }, floor: S, focus: S, layers: d(S, 'rooms,walls,furniture,devices,labels,ids,relief'), pixels: I,
        bounds: d(S, 'crop x0,y0,x1,y1'), marks: d({ type: 'boolean' }, 'numbers for "#7" ops'), collisions: B, xray: B })),
    read('dry_run', 'Try a change, not written. First call help="ops" (op families), then help="ops wall" (a family or op: fields), or "do". preview=true: before/after plan.',
      object({ ...CHANGE, ...REFS, expect: d(S, 'for ids like main.walls[0]'), preview: B, floor: S, help: S, offset: I })),
    proposal(write),
    recipe(write),
    trial(write),
    knowledge,
    ...(hideHa ? [] : [guide(write)]),       // it lists Home Assistant's devices by name
    automation,
    ...(write ? [{
      name: 'apply', description: 'Write a change, as in dry_run; expect = current revision.',
      // `do` is checked against the full schema above, without paying for it twice
      inputSchema: object({ ops: { type: 'array', items: { type: 'object' } }, do: { type: 'object' }, ...REFS, expect: S }, ['expect']),
      annotations: { readOnlyHint: false, destructiveHint: true },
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
