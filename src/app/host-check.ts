// The Host check of the whole editor server (#565). A website can point its own name at this computer (DNS rebinding)
// and then read the server as if it were that site; the browser still sends the site's name as Host, so a request for
// a name that is not ours is refused before any handler runs. The routes with stricter rules of their own (tasks,
// Home Assistant, the chat, versions, records ...) keep them.
// Listening on this computer only (the default): localhost, 127.x.x.x and [::1], with any port, so a forwarded port
// works. With HOME_STUDIO_HOST set to more than that, also any plain IP address (a site cannot rebind one), the name
// in HOME_STUDIO_HOST and this computer's own name.

import { isIP } from 'node:net';
import { hostname } from 'node:os';
import { isLoopbackHost } from './agent-api.ts';

/** Whether a request with this Host header is for this server, which listens on `listen`. */
export function isOwnHost(host: string | null, listen: string, machine = hostname()): boolean {
  if (!host || !/^[\w.:[\]-]+$/.test(host)) return false;
  let name: string;
  try { name = new URL(`http://${host}`).hostname; } catch { return false; }      // lower case, without the port
  if (isLoopbackHost(name)) return true;
  if (isLoopbackHost(listen)) return false;
  if (isIP(name.replace(/^\[|\]$/g, ''))) return true;
  const own = machine.toLowerCase(), short = own.split('.')[0]!;
  return [listen.toLowerCase(), own, short, `${short}.local`].includes(name);
}

/** The routes with the check before every handler. Bundled pages and fixed responses stay as they are: Bun serves those
 *  itself, and they hold the app's own code, never a house or a setting. */
export function checkHost<T extends Record<string, unknown>>(routes: T, listen: string): T {
  const guard = (handler: Function) => (req: Request, srv: unknown) => isOwnHost(req.headers.get('host'), listen) ? handler(req, srv)
    : new Response('This address is not served here. Open the editor at the address it printed when it started, or by IP address.\n', { status: 403, headers: { 'cache-control': 'no-store' } });
  return Object.fromEntries(Object.entries(routes).map(([path, r]) => [path, typeof r === 'function' ? guard(r) : r])) as T;
}
