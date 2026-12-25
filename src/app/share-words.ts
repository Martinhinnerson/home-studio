// Every word of the shared read-only page (#631, src/share/) and what it leaves out, in English. Swedish is in
// lang/sv.ts; the page carries both and follows the browser's language. No DOM: the command reads it too.

// not i18n.ts's msg: the view page (src/share/view.ts) reads this file and must not read the editor's stored language
const msg = (english: string): string => english;

/** What never goes into a shared view, in plain words (the page, the command and the dialog all say this). */
export const SHARE_LEFT_OUT: readonly string[] = [
  msg('inventory records'),
  msg('notes'),
  msg('Home Assistant ids, names and live states'),
  msg('the location, coordinates, address and the neighbours on the map'),
  msg('private files'),
  msg('file paths and author names'),
  msg('underlay pictures'),
  msg('door and building names'),
  msg('cameras, alarms and locks'),
  msg('electrical circuits, hidden wires and pipes, and floor build-up'),
];

export const SHARE_WORDS: readonly string[] = [
  msg('View only'), msg('Floors'), msg('Outside'), msg('All floors'), msg('Saved views'), msg('Choose a view'),
  msg('Turn left'), msg('Turn right'), msg('Zoom in'), msg('Zoom out'), msg('Whole walls'), msg('Walk'), msg('Leave'), msg('Use'),
  msg('Walking pad'), msg('The round pad walks. Drag the picture to look.'),
  msg('W A S D or arrow keys walk. Drag to look. E uses a door or a lamp. Esc leaves.'),
  msg('About this view'), msg('This is a view only: nothing can be changed, and it is not connected to a home.'),
  msg('Left out of this view:'), msg('Daylight is drawn as a fixed summer noon.'), msg('Loading the house…'),
  msg('Could not show the house. This needs a browser with WebGL.'), msg('3D view of the house'),
  msg('This page needs JavaScript.'), msg('door'),
  msg('Open {name}'), msg('Close {name}'),
  ...SHARE_LEFT_OUT,
];
