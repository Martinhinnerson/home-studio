// The house as it is drawn while building designs are shown (#688) starts with this line. It is not the house, so the
// places that keep a house file (save, download, the draft in the browser, a new alternative) refuse a text with it.
export const SHOWN_MARK = '# home-studio: building designs shown on the house. Not the house file: never save it.\n';
export const isShownText = (text: string): boolean => text.startsWith(SHOWN_MARK);
export function refuseShownText(text: string): void {
  if (isShownText(text)) throw new Error('refused: this is the house with designs shown on it, not the house itself');
}
