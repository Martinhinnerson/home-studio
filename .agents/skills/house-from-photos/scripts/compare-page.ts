#!/usr/bin/env bun
// A page that shows each photo beside the model's picture from the same place, for the owner and for your own check.
// Nothing is sent anywhere: the pictures are copied into the folder and the page is a plain local file.
//
//   bun compare-page.ts --out DIR [--title TEXT] [--note TEXT] PHOTO=PICTURE[=CAPTION] ...
//
// PHOTO may be empty ("=north.png=From the north") for a picture that has no photo to stand beside.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';

const usage = 'usage: bun compare-page.ts --out DIR [--title TEXT] [--note TEXT] PHOTO=PICTURE[=CAPTION] ...';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const args = process.argv.slice(2);
let out = '', title = 'Photo and model', note = '';
const pairs: { photo: string; picture: string; caption: string }[] = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  if (a === '--help' || a === '-h') { console.log(usage); process.exit(0); }
  if (a === '--out' || a === '--title' || a === '--note') {
    const v = args[++i];
    if (v === undefined) { console.error(`${a} needs a value\n${usage}`); process.exit(2); }
    if (a === '--out') out = v; else if (a === '--title') title = v; else note = v;
    continue;
  }
  const [photo = '', picture = '', ...rest] = a.split('=');
  if (!picture) { console.error(`not PHOTO=PICTURE: ${a}\n${usage}`); process.exit(2); }
  pairs.push({ photo, picture, caption: rest.join('=') });
}
if (!out || !pairs.length) { console.error(usage); process.exit(2); }
for (const p of pairs) for (const f of [p.photo, p.picture]) {
  if (f && !existsSync(f)) { console.error(`no such file: ${f}`); process.exit(2); }
}

const dir = resolve(out);
mkdirSync(join(dir, 'img'), { recursive: true });
const keep = (file: string, n: number, kind: string) => {
  const name = `${String(n + 1).padStart(2, '0')}-${kind}${extname(file).toLowerCase() || '.png'}`;
  copyFileSync(file, join(dir, 'img', name));
  return `img/${name}`;
};
const rows = pairs.map((p, n) => {
  const photo = p.photo ? `<figure><img src="${keep(p.photo, n, 'photo')}" alt=""><figcaption>Photo</figcaption></figure>` : '';
  const model = `<figure><img src="${keep(p.picture, n, 'model')}" alt=""><figcaption>Model</figcaption></figure>`;
  return `<section><h2>${esc(p.caption || basename(p.picture, extname(p.picture)))}</h2><div class="pair${p.photo ? '' : ' one'}">${photo}${model}</div></section>`;
});
writeFileSync(join(dir, 'index.html'), `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 0 auto; max-width: 1500px; padding: 16px; background: #f4f4f1; color: #222; }
  h1 { font-size: 1.5rem; } h2 { font-size: 1.05rem; margin: 28px 0 8px; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; } .pair.one { grid-template-columns: 1fr; }
  figure { margin: 0; } img { width: 100%; height: auto; display: block; border-radius: 4px; background: #ddd; }
  figcaption { font-size: .8rem; color: #666; } p.note { background: #fff; padding: 10px 14px; border-radius: 4px; }
  @media (max-width: 700px) { .pair { grid-template-columns: 1fr; } }
  @media (prefers-color-scheme: dark) { body { background: #1c1c1a; color: #e8e8e4; } p.note { background: #2a2a27; } figcaption { color: #aaa; } }
</style>
<h1>${esc(title)}</h1>
${note ? `<p class="note">${esc(note)}</p>` : ''}
${rows.join('\n')}
</html>
`);
console.log(JSON.stringify({ page: join(dir, 'index.html'), pairs: pairs.length }));
