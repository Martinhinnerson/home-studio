// Loading a house.glb + twin.json pair (#664): fetched by the viewer itself, so a failure says why (no network, an HTTP
// status, a file that is no house model, a pair from two builds) in ViewerError.detail. Used by the core at start and by
// HouseViewer.reload() (#663), which loads the new pair before it lets go of the house on show.
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { LoaderUtils } from 'three';
import { checkPair, ViewerError, type LoadDetail, type ModelSource, type PairCheck, type Twin } from './contract.ts';

/** The URL with the cache-buster `v` (blob: and data: URLs as they are). */
export function bust(url: string, v: string): string {
  return /^(blob|data):/.test(url) ? url : url + (url.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(v);
}

const msgOf = (e: unknown) => String((e && (e as Error).message) || e);

async function get(url: string, file: LoadDetail['file'], json: boolean): Promise<unknown> {
  let res: Response;
  try { res = await fetch(url); } catch (e) {
    throw new ViewerError('load', `${file}: no connection (${msgOf(e)})`, { reason: 'network', file });
  }
  if (!res.ok) throw new ViewerError('load', `${file}: HTTP ${res.status}`, { reason: 'http', status: res.status, file });
  let body: ArrayBuffer;
  try { body = await res.arrayBuffer(); } catch (e) {
    throw new ViewerError('load', `${file}: the download broke off (${msgOf(e)})`, { reason: 'network', file });
  }
  if (!json) return body;
  try { return JSON.parse(new TextDecoder().decode(body)); } catch (e) {
    throw new ViewerError('load', `${file} is not JSON (${msgOf(e)})`, { reason: 'file', file });
  }
}

export interface LoadedPair { gltf: any; twin: Twin; pair: PairCheck }

/** Fetch, parse and check a pair. Rejects with ViewerError 'load' or 'pair', its detail saying why. */
export async function loadPair(m: ModelSource, version: string, strict: boolean): Promise<LoadedPair> {
  const glbUrl = bust(m.glbUrl, version);
  const [buf, twin] = await Promise.all([
    get(glbUrl, 'house.glb', false) as Promise<ArrayBuffer>,
    m.twin ? Promise.resolve(m.twin) : get(bust(m.twinUrl!, version), 'twin.json', true) as Promise<Twin>,
  ]);
  let gltf: any;
  try { gltf = await new GLTFLoader().parseAsync(buf, LoaderUtils.extractUrlBase(glbUrl)); } catch (e) {
    throw new ViewerError('load', `house.glb is not a house model (${msgOf(e)})`, { reason: 'file', file: 'house.glb' });
  }
  const pc = checkPair(gltf.parser.json, twin, { expect: m.buildId, strict });
  if (!pc.ok) {
    // no floors or no nodes: a file that is no house at all, not two builds
    const bad = !twin || typeof twin !== 'object' || !twin.floors ? 'twin.json' : !Array.isArray(gltf.parser.json?.nodes) ? 'house.glb' : null;
    throw new ViewerError('pair', pc.error!, bad ? { reason: 'file', file: bad } : { reason: 'pair' });
  }
  return { gltf, twin, pair: pc };
}
