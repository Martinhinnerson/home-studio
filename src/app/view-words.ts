// The words of the published site's view page (#645, src/share/view.ts), in English; Swedish is in lang/sv.ts.
// The page follows the browser's language and never reads the editor's stored choice, so no i18n.ts here.
const msg = (english: string): string => english;

export const VIEW_WORDS = {
  title: msg('Open a shared view'),
  intro: msg('Look at a view made with Share a view. Nothing is uploaded, and your own houses are not touched.'),
  choose: msg('A file on this device'),
  link: msg('A link to a view'),
  go: msg('Continue'),
  from: msg('This view comes from {host}.'),
  wait: msg('Nothing is fetched from there until you press Open.'),
  open: msg('Open'),
  opening: msg('Opening…'),
  fromHost: msg('From {host}'),
  fromFile: msg('From a file on this device'),
  another: msg('Open another view'),
  view: msg('3D view of the house'),
} as const;

/** What went wrong, by link.ts's reason. */
export const VIEW_ERRORS = {
  link: msg('That link cannot be opened. It has to start with https://.'),
  unreachable: msg('Could not reach {host}. Check the link and your connection.'),
  blocked: msg('{host} does not let other sites read the file. Download it there and choose it here.'),
  redirect: msg('The link leads on to another address. Use the address of the file itself, or download it and choose it here.'),
  status: msg('{host} could not give the file (error {status}).'),
  large: msg('The file is too large. The limit is {size} MB.'),
  slow: msg('It took too long to fetch. Try again, or download the file and choose it here.'),
  notshare: msg('That is not a shared view, or the file is damaged.'),
  folder: msg('This is the start page of a shared folder. Choose the house.js file next to it.'),
  viewer: msg('The viewer could not be loaded. Reload the page.'),
} as const;
