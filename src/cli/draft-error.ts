/** `code`, for the editor, which says it in its own words: `changed` since it was shown; `version`, none could be kept first;
 *  `denied` or `full`, this computer would not take a file; `bytes`, a file came with other contents than its fingerprint;
 *  `path`, a file that may not be written here. `cause`: what Home Assistant's side threw. */
export type DraftCode = 'changed' | 'version' | 'denied' | 'full' | 'bytes' | 'path';
export class DraftError extends Error {
  readonly code?: DraftCode;
  constructor(message: string, readonly status: 1 | 2, more: { code?: DraftCode; cause?: unknown } = {}) {
    super(message, more.cause === undefined ? undefined : { cause: more.cause });
    if (more.code) this.code = more.code;
  }
}
