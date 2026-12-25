// The wishes of a house the dev server serves (#396), for the editor's Wishes list. The owner's private text.
//   GET  /api/wishes?house=<name>   → { wishes, file, exists }
//   POST /api/wishes?house=<name>   {op:'add', el, text, at?} | {op:'reply'|'done', el, wish, text?} | {op:'undo', el, before, after}
//                                   → the same, with `undo` {el, before, after}; 409 (with the list as it is) when the
//                                     wish is no longer as the editor saw it
// The access checks of the other local routes (refuse). The file is the one `home-studio notes` uses (io/register-file.ts);
// no request names a path, a linked file is refused, and nothing here reaches a build, an export or the chat.
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { listedWishes, NotesError, swapWish, wishChange } from '../core/notes.ts';
import { registerOf, updateRegister } from '../io/register-file.ts';
import { openProject } from '../io/project.ts';
import { refuse } from './agent-api.ts';

const MAX_BODY = 64 * 1024;
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const fail = (error: string, status = 400, more: object = {}) => Response.json({ error, ...more }, { status, headers });
const isLink = (p: string) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
export type { ListedWish } from '../core/notes.ts';

export async function handleWishes(req: Request, srv: Parameters<typeof refuse>[1], houseDir: string | undefined): Promise<Response> {
  if (refuse(req, srv)) return fail('only the editor on this server, on this computer, may use the wishes', 403);
  if (!houseDir) return fail('no such house', 404);
  if (req.method !== 'GET' && req.method !== 'POST') return fail('GET or POST', 405);
  let body: any = null;
  if (req.method === 'POST') {
    if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return fail('send application/json', 415);
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return fail('the wish is too long', 413);
    const text = await req.text();
    if (text.length > MAX_BODY) return fail('the wish is too long', 413);
    try { body = JSON.parse(text); } catch { return fail('the body is not JSON'); }
  }
  let file: { path: string; name: string } | undefined;
  const state = () => {
    const exists = existsSync(file!.path);
    return { wishes: exists ? listedWishes(JSON.parse(readFileSync(file!.path, 'utf8'))) : [], file: file!.name, exists };
  };
  try {
    file = registerOf(houseDir);
    const dir = dirname(openProject(houseDir).housePath);
    if (isLink(file.path) || (dirname(file.path) !== dir && isLink(dirname(file.path)))) return fail('the register is a link', 403);
    if (!body) return Response.json(state(), { headers });
    const swap = wishChange(body);
    updateRegister(file.path, (now) => swapWish(now, swap.el, swap.before, swap.after));
    return Response.json({ ...state(), undo: swap }, { headers });
  } catch (e) {
    if (e instanceof NotesError && e.code === 'changed') return fail(e.message, 409, state());
    if (e instanceof NotesError) return fail(e.message, /^send /.test(e.message) ? 400 : 422);
    if (e instanceof SyntaxError) return fail('the register is not JSON', 422, { file: file?.name, unreadable: true });
    return fail('the wishes of this house could not be read or written', 500);      // no path, no contents
  }
}
