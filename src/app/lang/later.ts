// What `#swedish` is in a page (package.json "imports"; the command line and the tests get lang/sv.ts itself): the
// Swedish words, empty until pack.ts has fetched them (#910). Always this one object, so whoever holds it sees them
// come. On the page itself, so that a second script of its own (a browser test's) has them too.
const page = globalThis as { homeStudioSwedish?: Record<string, string> };
export const words: Record<string, string> = page.homeStudioSwedish ??= {};
