// The small plan of each example on the start page (#715). Drawn from the example's own house file when its button
// comes into view, one at a time, and kept in this browser, so that the start page is not held up.
import { pictureUrl, planThumb } from './home-logic.ts';
import { h } from './panel.ts';

const key = (name: string) => `home-studio:example-picture:${name}`;
export function rememberExamplePicture(name: string, picture: string): void {
  try { localStorage.setItem(key(name), picture); } catch { /* full or blocked */ }
}

let queue: Promise<unknown> = Promise.resolve();
async function draw(name: string): Promise<string> {
  const r = await fetch(`examples/${encodeURIComponent(name)}/house.yaml`);
  if (!r.ok) return '';
  const text = await r.text();
  await new Promise((done) => setTimeout(done, 30));      // between two houses the page answers
  const picture = planThumb(text);
  if (picture) rememberExamplePicture(name, picture);
  return picture;
}

/** The place for the picture, at the button's top. `after`: when it is known whether the page opens a house at once;
 *  nothing is read or drawn for a start page that is only there until then. */
export function examplePicture(name: string, button: HTMLElement, after: Promise<unknown>): void {
  const frame = h('span', { class: 'ex-picture', 'aria-hidden': 'true' });
  button.prepend(frame);
  const show = (picture: string) => { if (picture) frame.replaceChildren(h('img', { alt: '', src: pictureUrl(picture) })); };
  let seen: string | null = null;
  try { seen = localStorage.getItem(key(name)); } catch { /* blocked */ }
  if (seen) return show(seen);
  const watch = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    watch.disconnect();
    queue = queue.then(() => draw(name)).then(show, () => {});
  });
  const look = () => watch.observe(button);
  after.then(look, look);
}
