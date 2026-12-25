// The New house preview (#581): a plan's names are written in metres, so a whole plot shown in a small box made
// them a few pixels high. Here each text is enlarged until it is at least MIN_PX on the screen; the plans themselves
// (and every export) are unchanged. test/app-preview-labels.test.ts.
export const MIN_PX = 11;

/** `svg` with a viewBox, shown inside `width` × `height` pixels. */
export function readableLabels(svg: string, width: number, height: number): string {
  const box = /viewBox="([^"]+)"/.exec(svg)?.[1]!.split(/\s+/).map(Number);
  if (!box || !(box[2]! > 0) || !(box[3]! > 0)) return svg;
  const scale = Math.min(width / box[2]!, height / box[3]!);
  return svg.replace(/<text [\s\S]*?<\/text>/g, (text) => {
    const sizes = [...text.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
    if (!sizes.length) return text;
    const k = Math.max(1, MIN_PX / (Math.min(...sizes) * scale));
    return k === 1 ? text : text.replace(/(font-size|stroke-width|dy)="([\d.]+)"/g, (_, name, v) => `${name}="${+(Number(v) * k).toFixed(4)}"`);
  });
}
