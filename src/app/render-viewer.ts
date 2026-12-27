// Render (#79): which viewer module Render mounts: the shared viewer (src/viewer/index.ts, #78). The
// temporary stub with the same signature (render-stub.ts) is used only with ?viewer=stub, for comparison.
// The viewer is a file of its own, fetched when Render is first opened: the editor starts without it (#788).

import { VIEWER_API, ViewerError, type ViewerModule } from '../viewer/contract.ts';
// what the viewer changes in three.js's own shaders holds for the editor's 3D view too, and must be there before
// anything is drawn: not left to when Render is opened
import '../viewer/light-chunks.ts';

const useStub = typeof location !== 'undefined' && new URLSearchParams(location.search).get('viewer') === 'stub';
export const viewerKind: 'shared' | 'stub' = useStub ? 'stub' : 'shared';

/** The viewer module, checked against the contract's major version. */
export async function viewerModule(): Promise<ViewerModule> {
  const module: ViewerModule = useStub ? (await import('./render-stub.ts')).stubViewer : await import('../viewer/index.ts');
  if (module.apiVersion !== VIEWER_API) throw new ViewerError('api', `The viewer speaks API ${module.apiVersion}; Render needs ${VIEWER_API}.`);
  return module;
}
