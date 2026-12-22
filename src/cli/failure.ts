/** A command's failure as data: the exit status and the `error` object the CLI prints (and `mcp` returns). */
export class CliFailure extends Error {
  constructor(readonly status: number, readonly error: Record<string, unknown> & { code: string; message: string }) { super(error.message); }
  get body() { return { version: 1, error: this.error }; }
}
