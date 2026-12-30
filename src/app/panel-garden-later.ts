// The garden's fields in Properties and House settings (which plant, what grows in a bed, growing conditions; #1014,
// #1015) come when they are first shown: a first visit does not fetch them (test/offline-site.test.ts). Until the file is
// here the rows' place is an empty box; after that they are made at once, so a field keeps its focus when the panel is
// drawn again.
type Garden = typeof import('./panel-garden.ts');
let got: Garden | undefined;

/** A box that holds the rows `make` gives, at once when the fields are loaded and as soon as they are otherwise. */
export function gardenRows(make: (m: Garden) => (HTMLElement | null)[]): HTMLElement {
  const box = document.createElement('div');
  box.className = 'rows-later';
  box.style.display = 'contents';
  const fill = (m: Garden) => box.append(...make(m).filter((e): e is HTMLElement => !!e));
  if (got) fill(got);
  else void import('./panel-garden.ts').then((m) => { got = m; if (!box.childElementCount) fill(m); });
  return box;
}
