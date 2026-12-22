// SVG plan symbols in the house XY plane. Rotation is about the item's centre.
// Each glyph uses local coordinates from (0,0) at its back left to (w,d).
import type { Floor, Item, Stair } from '../core/spec.ts';
import { pyRound } from '../geom/floor.ts';
import { stairLayout } from '../geom/stair-layout.ts';
import { railLine } from '../geom/stairwell.ts';
import { CATALOGUE } from './catalogue.ts';
import { INK, WEIGHT } from './plan-style.ts';

function attr(value: string) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
const n = (v: number) => Number(v.toFixed(5));
export function planItemSymbol(type: string, w: number, d: number): string | undefined {
  const x = (u: number) => n(u*w), y = (v: number) => n(v*d);
  const rect = (u=0, v=0, a=1, b=1, fill='#faf9f5', radius=.025) =>
    `<rect x="${x(u)}" y="${y(v)}" width="${x(a)}" height="${y(b)}" rx="${radius}" fill="${fill}"/>`;
  const oval = (u=.5, v=.5, a=.5, b=.5, fill='#faf9f5') =>
    `<ellipse cx="${x(u)}" cy="${y(v)}" rx="${x(a)}" ry="${y(b)}" fill="${fill}"/>`;
  const line = (u:number,v:number,a:number,b:number) => `<path d="M${x(u)} ${y(v)}L${x(a)} ${y(b)}" fill="none"/>`;
  const wood = '#eadfcc', fabric = '#d9e3dd', porcelain = '#e5eeee';
  switch (type) {
    case 'sofa': case 'armchair': {
      const seats = Math.min(12, Math.max(1,Math.round((w-.36)/.7)));
      const arm = Math.min(.2,.18/w), step = (1-2*arm)/seats;
      return rect(0,0,1,1,fabric,.075) + rect(arm,.03,1-2*arm,.22,fabric,.055) +
        Array.from({length:seats},(_,i) => rect(arm+i*step,.25,step,.73,'#edf1ee',.06)).join('');
    }
    case 'bed':
      return rect(0,0,1,1,wood) + rect(.025,.025,.95,.95) +
        (w >= 1.2 ? rect(.08,.05,.38,.16) + rect(.54,.05,.38,.16) : rect(.15,.05,.7,.16)) +
        rect(.025,.265,.95,.71,fabric) + line(.025,.34,.975,.34);
    case 'chair': return rect(0,0,1,1,fabric,.065) + rect(0,0,1,.16,wood);
    case 'table': case 'desk': return rect(0,0,1,1,wood,.04) + rect(.035,.055,.93,.89,'none');
    case 'round_table': return oval(.5,.5,.5,.5,wood) + oval(.5,.5,.45,.45,'none');
    case 'cylinder': return oval();
    case 'toilet': return oval(.5,.62,.48,.38) + oval(.5,.62,.32,.27,porcelain) + rect(0,0,1,.27);
    case 'washbasin': return rect() + oval(.5,.56,.4,.32,porcelain) + rect(.46,.06,.08,.28);
    case 'bathtub': return rect() + rect(.045,.1,.91,.8,porcelain,.19) + oval(.16,.5,.02,.045);
    case 'shower': return rect() + line(0,0,1,1) + line(0,1,1,0) + oval(.5,.5,.05,.05);
    case 'wardrobe': case 'closet': case 'bookcase': case 'sideboard':
      return rect(0,0,1,1,wood) + line(.5,0,.5,1) + line(0,.9,1,.9);
    case 'plant': return oval(.5,.5,.5,.5,'#c9d9c2') + oval(.5,.5,.26,.26,'#aac1a5');
    case 'rug': return rect(0,0,1,1,'#eee8df') + rect(.035,.05,.93,.9,'none');
  }
}

/** An item's plan footprint: centre, width, depth and rotation (degrees, counter-clockwise). */
export function itemFootprint(it: Item): { x: number; y: number; w: number; d: number; rot: number } | null {
  const entry = CATALOGUE.find(e => e.type === it.type);
  const r = !it.at && it.rect;
  if (!r && !it.at) return null;
  const [x,y] = r ? [(r[0]+r[2])/2,(r[1]+r[3])/2] : it.at!;
  let w = r ? Math.abs(r[2]-r[0]) : Number(it.size?.[0] ?? entry?.size[0]);
  let d = r ? Math.abs(r[3]-r[1]) : Number(it.size?.[1] ?? entry?.size[1]);
  if (it.type === 'cylinder') w = d = Number(it.r ?? .3)*2;
  if (it.type === 'plant' && !it.size) w = d = Number(it.r ?? .16)*2.4;
  if (it.type === 'round_table') d = w;
  const rot = Number(it.rot ?? 0);
  if (![w,d,x,y,rot].every(Number.isFinite) || w <= 0 || d <= 0) return null;
  return { x, y, w, d, rot };
}

function furniture(it: Item) {
  const entry = CATALOGUE.find(e => e.type === it.type);
  const f = itemFootprint(it);
  if (!f) return '';
  const { x, y, w, d, rot } = f;
  const proxy = it.model || !entry ? ' data-proxy="true" stroke-dasharray=".055 .035"' : '';
  return `<g data-uid="${attr(it.uid)}" transform="translate(${x} ${y}) rotate(${rot})"${proxy}>` +
    `<g transform="translate(${-w/2} ${-d/2})">${planItemSymbol(it.type,w,d) ?? `<rect x="0" y="0" width="${n(w)}" height="${n(d)}" rx=".025" fill="#faf9f5"/>`}</g></g>`;
}

/** A stair that turns or has a landing (#120): each tread and landing outlined, and a walking line
 *  through the flights' middles with an arrow at the top. */
export function stairTreadsSvg(s: Stair, height: number, src = s.src) {
  const L = stairLayout(s, height);
  let cells = '', walk: [number, number][] = [];
  for (const p of L.parts) for (const t of p.treads) {
    const [x0,y0,x1,y1] = t.rect;
    cells += `<rect x="${n(x0)}" y="${n(y0)}" width="${n(x1-x0)}" height="${n(y1-y0)}" fill="${p.flight ? '#f3ede3' : '#ece4d6'}"/>`;
    walk.push([(x0+x1)/2, (y0+y1)/2]);
  }
  if (walk.length < 2) return '';
  const [px,py] = walk.at(-2)!, [qx,qy] = walk.at(-1)!, len = Math.hypot(qx-px,qy-py) || 1;
  const ux = (qx-px)/len, uy = (qy-py)/len, wing = .09;
  const head = `M${n(qx-ux*wing-uy*wing)} ${n(qy-uy*wing+ux*wing)}L${n(qx)} ${n(qy)}L${n(qx-ux*wing+uy*wing)} ${n(qy-uy*wing-ux*wing)}`;
  return `<g data-src="${attr(src)}" stroke-opacity=".55">${cells}
    <path d="M${walk.map(([x,y]) => `${n(x)} ${n(y)}`).join('L')}${head}" fill="none" stroke="${INK}" stroke-opacity="1" stroke-width=".03"/>
  </g>`;
}

function stair(s: Stair, height: number) {
  if ((s.shape && s.shape !== 'straight') || s.landing !== undefined) return stairTreadsSvg(s, height);
  const [a,b,c,d] = s.rect;
  const rot = { n:0, e:-90, s:180, w:90 }[s.up] ?? 0;
  const [width,run] = Math.abs(rot) === 90 ? [d-b,c-a] : [c-a,d-b];
  if (![a,b,c,d].every(Number.isFinite) || width <= 0 || run <= 0) return '';
  const steps = Math.min(500,Math.trunc(s.steps ?? Math.max(3,pyRound((s.rise ?? height+.2)/.18))));
  const left = -width/2, bottom = -run/2, tip = run*.37, wing = Math.min(width*.16,run*.1);
  let lines = '';
  for (let i=1;i<steps;i++) lines += `M${left} ${n(bottom+i*run/steps)}h${width}`;
  return `<g data-src="${attr(s.src)}" transform="translate(${(a+c)/2} ${(b+d)/2}) rotate(${rot})">
    <rect x="${left}" y="${bottom}" width="${width}" height="${run}" fill="#f3ede3"/>
    <path d="${lines}" stroke="${INK}" stroke-opacity=".55" stroke-width=".012"/>
    <path d="M0 ${-tip}V${tip}m${-wing} ${-wing}l${wing} ${wing}l${wing} ${-wing}" fill="none" stroke="${INK}" stroke-width=".035"/>
  </g>`;
}

/** The openings stairs below leave in this floor (#132): the opening in a light fill with a dashed
 *  edge and a cross, and the balustrade round it as a heavy line (data-src names the stair). */
export function wellSvg(f: Floor): string {
  return (f.wells ?? []).map((w) => {
    const rects = w.rects.map(([x0,y0,x1,y1]) => `M${n(x0)} ${n(y0)}H${n(x1)}V${n(y1)}H${n(x0)}Z`).join('');
    const cross = w.rects.map(([x0,y0,x1,y1]) => `M${n(x0)} ${n(y0)}L${n(x1)} ${n(y1)}M${n(x0)} ${n(y1)}L${n(x1)} ${n(y0)}`).join('');
    const rail = w.rail.map((p) => railLine(p, w.rects)).map(([x0,y0,x1,y1]) => `M${n(x0)} ${n(y0)}L${n(x1)} ${n(y1)}`).join('');
    return `<g data-src="${attr(w.src)}" data-well="1"><path d="${rects}" fill="#e6eaee" stroke="none"/>` +
      `<path d="${cross}" fill="none" stroke="${INK}" stroke-opacity=".28" stroke-width=".01"/>` +
      `<path d="${rects}" fill="none" stroke="${INK}" stroke-opacity=".6" stroke-width=".012" stroke-dasharray=".07 .05"/>` +
      (rail ? `<path d="${rail}" fill="none" stroke="${INK}" stroke-opacity=".9" stroke-width=".035" stroke-linecap="round"/>` : '') + '</g>';
  }).join('');
}

/** Balconies (#123): the slab in a light fill and the railing as a heavy line on its three free sides. */
export function balconySvg(f: Floor): string {
  return (f.balconies ?? []).map((b) => {
    const [x0,y0,x1,y1] = b.rect;
    const side: Record<string,string> = { n: `M${n(x0)} ${n(y1)}H${n(x1)}`, s: `M${n(x0)} ${n(y0)}H${n(x1)}`, e: `M${n(x1)} ${n(y0)}V${n(y1)}`, w: `M${n(x0)} ${n(y0)}V${n(y1)}` };
    const run = b.railing ? (['n','s','e','w'] as const).filter((sd) => sd !== b.against).map((sd) => side[sd]).join('') : '';
    return `<g data-src="${attr(b.src)}"><path d="M${n(x0)} ${n(y0)}H${n(x1)}V${n(y1)}H${n(x0)}Z" fill="#ece9e2" stroke="${INK}" stroke-opacity=".5" stroke-width=".015"/>` +
      (run ? `<path d="${run}" fill="none" stroke="${INK}" stroke-opacity=".9" stroke-width=".03" stroke-linecap="round"/>` : '') + '</g>';
  }).join('');
}

export function itemSvg(f: Floor): string {
  const sort = (items: Item[]) => [...items].sort((a,b) =>
    Number(a.z ?? 0)-Number(b.z ?? 0) || Number(b.type==='rug')-Number(a.type==='rug'));
  return wellSvg(f) + balconySvg(f) + `<g stroke="${INK}" stroke-opacity=".78" stroke-width="${WEIGHT.symbol}" stroke-linejoin="round" fill="none">` +
    f.stairs.map(s => stair(s,f.height)).join('') + '<g class="plan-furniture">' + sort(f.furniture).map(furniture).join('') + '</g><g class="plan-devices">' + sort(f.devices).map(furniture).join('') + '</g></g>';
}
