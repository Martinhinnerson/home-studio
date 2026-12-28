// The house file changed on disk while it is open here (#473): what differs, and both sides' changes in one text. `base`
// is the file as it was last read or written here, `mine` the open house, `disk` the file now. The merge itself is
// core/combine.ts, shared with the command line (#811).
export { changesBetween as changesOnDisk, combine, readable, type Combined } from '../core/combine.ts';
