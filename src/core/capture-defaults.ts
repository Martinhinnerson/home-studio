// Defaults and library types capture suggestions need, re-exported so capture-suggest.ts stays pure.
export { DEFAULTS } from './normalize.ts';
import { ITEM_TYPES } from './ops/item.ts';
export const ITEM_TYPES_FALLBACK: string[] = ITEM_TYPES;
