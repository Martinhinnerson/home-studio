// index.html's own text, titles and labels in Swedish. Once, before the editor starts (start.ts).
import { words } from '#swedish';

export function translatePage(root: Element = document.body): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.nodeValue!.trim();
    if (text && words[text]) n.nodeValue = n.nodeValue!.replace(text, words[text]!);
  }
  for (const e of [root, ...root.querySelectorAll('*')]) for (const a of ['title', 'aria-label', 'placeholder']) {
    const v = e.getAttribute(a);
    if (v && words[v]) e.setAttribute(a, words[v]!);
  }
}
