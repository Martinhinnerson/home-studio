// Render (#79): which viewer module Render mounts: the shared viewer (src/viewer/index.ts, #78). The
// temporary stub with the same signature (render-stub.ts) is used only with ?viewer=stub, for comparison.

import { VIEWER_API, ViewerError, type ViewerModule } from '../viewer/contract.ts';
import * as shared from '../viewer/index.ts';
import { stubViewer } from './render-stub.ts';

const useStub = typeof location !== 'undefined' && new URLSearchParams(location.search).get('viewer') === 'stub';
const module: ViewerModule = useStub ? stubViewer : shared;
export const viewerKind: 'shared' | 'stub' = useStub ? 'stub' : 'shared';

/** The viewer module, checked against the contract's major version. */
export function viewerModule(): ViewerModule {
  if (module.apiVersion !== VIEWER_API) throw new ViewerError('api', `The viewer speaks API ${module.apiVersion}; Render needs ${VIEWER_API}.`);
  return module;
}
