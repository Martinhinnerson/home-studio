// home-studio materials <house> (#256): the material catalogue, where a material is used, and swatches at real scale.
import { areaRaw, lenRaw } from '../core/display-units.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { catalogue, materialUsage, searchCatalogue, MATERIAL_KINDS, type CatalogueEntry } from '../core/material-catalogue.ts';
import { swatchSvg, type SwatchOptions } from '../core/material-swatch.ts';

const HELP = `usage: home-studio materials <house.yaml> [filters] [--json]
  --search "q"  --kind K  --vendor V  --code C  --color #hex [--near 0.08]  --tag T  --favourites  --used
  --usage ID                     rooms, wall and floor areas, and every place that names it
  --swatch ID -o f.png|f.svg     a real-scale swatch: [--size 1x1 (m)] [--ppm 512] [--angle deg] [--tile 0.3x0.3] [--grout 0.003,#hex] [--no-bar]
Kinds: ${MATERIAL_KINDS.join(', ')}.
Replace or star with edit ops: material.replace {from, to, scope, surfaces, preview}, material.favourite {id, on}.`;

const pair = (s: string, what: string): [number, number] => {
  const m = /^([\d.]+)x([\d.]+)$/.exec(s);
  if (!m) throw new Error(`${what} is WxH in metres, e.g. 0.3x0.3`);
  return [Number(m[1]), Number(m[2])];
};

export function entryLine(e: CatalogueEntry): string {
  const paint = e.paint ? ` ${e.paint.vendor} ${e.paint.code}${e.paint.name ? ` "${e.paint.name}"` : ''}` : '';
  return `${e.favourite ? '★' : ' '} ${e.id.padEnd(18)} ${e.kind.padEnd(9)} ${e.color}  ${e.name}${paint}${e.uses ? `  (${e.uses} use${e.uses === 1 ? '' : 's'})` : ''}`;
}

export async function runMaterials(argv: string[]): Promise<number> {
  const pos: string[] = [];
  const o: Record<string, string> = {};
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (['--json', '--favourites', '--used', '--no-bar'].includes(a)) flags.add(a);
    else if (a === '-o' || a === '--out') o.out = argv[++i] ?? '';
    else if (a.startsWith('--')) o[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (pos.length !== 1) { console.error(HELP); return 1; }
  try {
    const path = resolve(pos[0]);
    const l = loadHouse(readFileSync(path, 'utf8'), { dir: dirname(path), lenient: true });
    if (l.problems.length) throw new Error(`${pos[0]}: ${problemText(l.problems)}`);
    const raw = l.document.raw(), list = catalogue(raw);
    const json = flags.has('--json');
    if (o.usage) {
      const u = materialUsage(raw, l.house, o.usage);
      if (json) { console.log(JSON.stringify(u, null, 2)); return 0; }
      console.log(`${o.usage}: floors ${areaRaw(u.floorArea)}, walls ${areaRaw(u.wallArea)} (net of openings)${u.ceilingArea ? `, ceilings ${areaRaw(u.ceilingArea)}` : ''}, ${u.places.length} place${u.places.length === 1 ? '' : 's'} in the file`);
      for (const r of u.rooms) console.log(`  ${r.floor} / ${r.room}: floor ${areaRaw(r.floorArea)}, walls ${areaRaw(r.wallArea)}${r.ceilingArea ? `, ceiling ${areaRaw(r.ceilingArea)}` : ''}`);
      for (const p of u.places) console.log(`  ${p}`);
      return 0;
    }
    if (o.swatch) {
      const e = list.find((x) => x.id === o.swatch || x.id === o.swatch.toLowerCase());
      if (!e) throw new Error(`no material '${o.swatch}'`);
      if (!o.out) throw new Error('--swatch needs -o file.png or file.svg');
      const { patternFor } = await import('../app/patterns.ts');
      const size = o.size ? pair(o.size, '--size') : [1, 1];
      const grout = o.grout ? o.grout.split(',') : [];
      const opts: SwatchOptions = {
        color: e.color, pattern: e.pattern ? patternFor(e.pattern, e.color) : undefined, scale: e.scale,
        width: size[0], height: size[1], pxPerM: o.ppm ? Number(o.ppm) : 512, angle: o.angle ? Number(o.angle) : 0,
        ...(o.tile ? { tile: pair(o.tile, '--tile') } : {}),
        ...(grout.length ? { grout: { ...(grout[0] ? { width: Number(grout[0]) } : {}), ...(grout[1] ? { color: grout[1] } : {}) } } : {}),
        rough: e.rough, metal: e.metal, bar: !flags.has('--no-bar'),
        label: `${e.name}${e.paint ? ` · ${e.paint.vendor} ${e.paint.code}` : ''}`,
      };
      const s = swatchSvg(opts);
      if (o.out.endsWith('.svg')) writeFileSync(o.out, s.svg);
      else await svgToPng(s.svg, s.widthPx, s.heightPx, o.out);
      console.log(`wrote ${o.out} (${s.widthPx}×${s.heightPx} px, ${size[0]}×${lenRaw(size[1])}${s.tileSize ? `, tile ${s.tileSize.map((v) => +v.toFixed(3)).join('×')} m, ${s.tiles} tiles` : ''})`);
      return 0;
    }
    const found = searchCatalogue(list, {
      q: o.search, kind: o.kind, vendor: o.vendor, code: o.code, color: o.color, near: o.near ? Number(o.near) : undefined, tag: o.tag,
      favourites: flags.has('--favourites'), used: flags.has('--used'),
    });
    if (json) console.log(JSON.stringify(found, null, 2));
    else { for (const e of found) console.log(entryLine(e)); console.log(`${found.length} of ${list.length} materials`); }
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); return 2; }
}

/** The SVG as a PNG, drawn by headless Chrome (src/cli/chrome.ts). */
export async function svgToPng(svg: string, w: number, h: number, out: string): Promise<void> {
  const { launchChrome, closeChrome } = await import('./chrome.ts');
  const browser = await launchChrome();
  try {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.setContent(`<!doctype html><html><body style="margin:0">${svg}</body></html>`);
    await page.locator('svg').first().screenshot({ path: out, timeout: 30000 });
  } finally { await closeChrome(browser); }
}
