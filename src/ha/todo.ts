// Home Assistant to-do lists over REST (#396), for `home-studio notes --todo` and the editor's Wishes list. Two
// services and no others: todo.get_items (read) and todo.update_item, which only the command line calls; the dev
// server imports the read. Errors carry no token. A redirect is not followed, so the token goes nowhere else.
import type { TodoItem } from '../core/notes.ts';
import type { HaConfig } from './config.ts';

export class TodoError extends Error {
  constructor(message: string, readonly code: 'unreachable' | 'auth' | 'failed') { super(message); }
}

export interface TodoOptions { fetch?: typeof fetch; timeoutMs?: number }

async function service(ha: HaConfig, name: 'get_items' | 'update_item', data: unknown, o: TodoOptions): Promise<any> {
  const url = `${ha.url}/api/services/todo/${name}${name === 'get_items' ? '?return_response' : ''}`;
  let r: Response, body: string;
  try {
    r = await (o.fetch ?? fetch)(url, { method: 'POST', body: JSON.stringify(data), redirect: 'error', signal: AbortSignal.timeout(o.timeoutMs ?? 30000),
      headers: { authorization: `Bearer ${ha.token}`, 'content-type': 'application/json' } });
    body = await r.text();
  } catch (e) { throw new TodoError(`can't reach Home Assistant at ${ha.url} (${e instanceof Error ? e.message : 'failed'})`, 'unreachable'); }
  if (!r.ok) throw new TodoError(`Home Assistant said ${r.status}: ${body.slice(0, 300)}`, r.status === 401 ? 'auth' : 'failed');
  try { return body ? JSON.parse(body) : {}; } catch { throw new TodoError('Home Assistant answered something that is not JSON', 'failed'); }
}

/** The open items of one to-do list. */
export async function getTodoItems(ha: HaConfig, entity: string, o: TodoOptions = {}): Promise<TodoItem[]> {
  const r = await service(ha, 'get_items', { entity_id: entity, status: ['needs_action'] }, o);
  const items = r?.service_response?.[entity]?.items;
  return Array.isArray(items) ? items : [];
}

export async function updateTodoItem(ha: HaConfig, data: unknown, o: TodoOptions = {}): Promise<void> {
  await service(ha, 'update_item', data, o);
}
