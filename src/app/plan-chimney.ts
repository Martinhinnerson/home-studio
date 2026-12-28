// The chimneys through the floors (#859) on the roof plan: drawn where they come out, and found under a point. Pure.
import { CHIMNEY_SRC, chimneyRect, chimneysOf } from '../core/chimneys.ts';
import { betweenFrames, frameKey, type SiteFrame } from '../core/frame.ts';
import type { House } from '../core/spec.ts';

const shown = (house: House) => chimneysOf(house).filter((c) => c.through).map((c) => ({ src: c.src, rect: chimneyRect(c), frame: house.floors.find((f) => f.id === c.floors[0])?.frame }));
const n = (v: number) => Math.round(v * 1000) / 1000;

export function chimneyRoofSvg(house: House, frame?: SiteFrame): string {
  return shown(house).map((c) => {
    const turn = betweenFrames(c.frame, frame), [x0, y0, x1, y1] = c.rect;
    return `<path data-roof-part="chimney" data-src="${c.src.replace(/[&"<>]/g, '')}"${turn && ` transform="${turn}"`} d="M${n(x0)} ${n(y0)}L${n(x1)} ${n(y0)}L${n(x1)} ${n(y1)}L${n(x0)} ${n(y1)}Z" fill="#8a6f63" stroke="#4a4e52" stroke-width=".035"/>`;
  }).join('');
}

/** The chimney under a point of the roof plan (in `frame`'s coordinates), or null. */
export function chimneyRoofPick(house: House, p: readonly [number, number], frame?: SiteFrame): string | null {
  return shown(house).find((c) => frameKey(c) === frameKey({ frame }) && p[0] >= c.rect[0] && p[0] <= c.rect[2] && p[1] >= c.rect[1] && p[1] <= c.rect[3])?.src ?? null;
}
export const isChimneySrc = (src: unknown): boolean => CHIMNEY_SRC.test(String(src ?? ''));
