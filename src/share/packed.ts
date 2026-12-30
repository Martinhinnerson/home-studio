// The shared page's code on its way to the browser (#989): gzip, unpacked when a view is made or opened, so that the
// site's offline copy, which keeps files as they are, holds a third of it. No DOM, no node.

/** Not `api/share-runtime`, where it lay unpacked before: a tab from then would take the packed bytes for the code and
 *  save a broken page. It now gets "not found", and says so. No `.gz` in the name: some hosts unpack those on the way,
 *  and the service worker would refuse the file for its hash. */
export const PACKED_RUNTIME = 'api/share-page';

/** The code in the site's answer; throws for anything that is not it (a host's own page, a file cut short). */
export async function unpackRuntime(r: Response): Promise<string> {
  if (!r.ok) throw new Error(String(r.status));
  return new Response((await r.blob()).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
