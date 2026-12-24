// How a described piece is checked (#418): the same two checks the house file and the drawing use.
import { parseModelSpec } from '../../core/model-spec-parse.ts';
import { modelProblems } from '../../geom/model-build.ts';

export interface SpecCheck { parseModelSpec: typeof parseModelSpec; modelProblems: typeof modelProblems }
export const specCheck: SpecCheck = { parseModelSpec, modelProblems };
