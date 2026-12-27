// The model files a house needs, asked for all at once when it is opened (#787). The build reads them one after the
// other, as it comes to each piece, so on a slow line every model cost a round trip of its own before the first
// picture. Which files is worked out as the builder does it (src/geom/furniture.ts); a file missed here is read when
// the build asks for it, as before, and one that cannot be read fails there with the same words.
import { isMarker, type House } from '../core/spec.ts';
import { defaultSize, drawnFromModel, LIB } from '../geom/furniture.ts';
import { pathOf } from '../geom/furniture-library.ts';
import type { ReadFile } from '../io/contracts.ts';

/** The files the models of `house` are read from, each once, in the order the build comes to them. */
export function modelFiles(house: House): string[] {
  const out = new Set<string>();
  const things: any[] = [...house.floors.flatMap((f) => [...f.furniture, ...f.devices]), ...house.site.outdoor];
  for (const it of things) {
    if (isMarker(it)) continue;
    const type = String(it.type || 'box');
    if (type === 'import') { if (it.model) out.add(String(it.model)); continue; }
    if (!drawnFromModel(it, house.defaults?.furniture)) continue;
    let model = it.model ?? LIB[type]?.[0];
    if (typeof model === 'function') {
      const size = (it.size ?? []) as unknown[], own = defaultSize(type, it).size;
      model = model(Number(size[0] ?? own[0]), Number(size[1] ?? own[1]));
    }
    if (typeof model !== 'string' || model.startsWith('house:')) continue;      // made from the house file itself
    const at = pathOf(model);
    out.add(at.glb);
    if (at.json) out.add(at.json);
  }
  return [...out];
}

/** A reader that has already asked for `paths`. Each answer is handed out once; everything else goes to `read`. */
export function readAhead(read: ReadFile, paths: string[]): ReadFile {
  const coming = new Map(paths.map((p) => {
    const bytes = read(p);
    bytes.catch(() => {});      // said when the build asks for it, if it does
    return [p, bytes] as const;
  }));
  return (path) => {
    const bytes = coming.get(path);
    coming.delete(path);
    return bytes ?? read(path);
  };
}
