// SVG plan symbols in the house XY plane. Rotation is about the item's centre.
// Each glyph uses local coordinates from (0,0) at its back left to (w,d).
import { isMarker } from '../core/spec.ts';
import type { Floor, Item, Stair } from '../core/spec.ts';
import { pyRound } from '../geom/floor.ts';
import { stairLayout, treadPoly, walkingLine } from '../geom/stair-layout.ts';
import { wellPolys, wellRail } from '../geom/stairwell.ts';
import { kitchenPlanMarks } from '../geom/furniture-built-in.ts';
import { CATALOGUE } from './catalogue.ts';
import { placeWellLabels } from '../geom/plan-labels.ts';
import { t } from './i18n.ts';
import { INK, WEIGHT } from './plan-style.ts';
import { railingPlanSvg } from './plan-railing.ts';
import { boatSymbol } from './plan-boat.ts';
import { modelPlan, modelSymbol, PLAN_AS } from './plan-models.ts';
import { kitchenUnitPlan, worktopPlan, type RunTop } from '../geom/kitchen-unit.ts';
import { withWorktops } from '../geom/kitchen-counter.ts';

function attr(value: string) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
const n = (v: number) => Number(v.toFixed(5));
const flag = (v: unknown, d: boolean) => (v === undefined || v === null ? d : v !== false && v !== 0 && v !== 'false');

/** A kitchen run or island: worktop outline, front line, unit joints, sink bowl and hob rings in metres, as the 3D kitchen puts them. */
function kitchenSymbol(w: number, d: number, it: Partial<Item> | undefined, island: boolean): string {
  const rr = (X: number, Y: number, W: number, H: number, r = .02) => `<rect x="${n(X)}" y="${n(Y)}" width="${n(W)}" height="${n(H)}" rx="${r}" fill="none"/>`;
  const circ = (cx: number, cy: number, r: number) => `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="none"/>`;
  let out = `<rect x="0" y="0" width="${n(w)}" height="${n(d)}" rx=".02" fill="#faf9f5"/>` + rr(.03, .03, w-.06, d-.06, .015);
  const units = Math.max(1, Math.round(Number(it?.units) || w/.6));
  const marks = kitchenPlanMarks(w, d, it?.units);   // drawers, tall and corner units (#222); null: plain joints
  if (marks !== null) out += marks;
  else if (!island) for (let k = 1; k < units && k < 40; k++) out += `<path d="M${n(k*w/units)} ${n(d-.03)}V${n(d)}" fill="none"/>`;
  const sink = flag(it?.sink, !island), hob = flag(it?.hob, !island && w > 1.4);
  const cy = island ? d/2 : d*.45;
  const bw = Math.min(.5, w*.28), bh = Math.min(.4, d*.5);
  if (sink) {
    const cx = w/2;
    out += rr(cx-bw/2, cy-bh/2, bw, bh, .04) + circ(cx, cy, .025) + `<path d="M${n(cx)} ${n(cy-bh/2)}v-.05" fill="none"/>`;
  }
  if (hob) {
    const cx = Math.min(w-.35, Math.max(.35, it?.hob === 'right' ? .45 : w - .45)), hw = Math.min(.6, w*.4), hh = Math.min(.5, d*.7), r = Math.min(.07, hw*.2, hh*.2);
    out += rr(cx-hw/2, cy-hh/2, hw, hh, .02);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) out += circ(cx+sx*hw*.23, cy+sy*hh*.23, r);
  }
  return out;
}

export function planItemSymbol(type: string, w: number, d: number, it?: Partial<Item>): string | undefined {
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
    case 'kitchen': return kitchenSymbol(w, d, it, false);
    case 'island': return kitchenSymbol(w, d, it, true);
    case 'kitchen_unit': return kitchenUnitPlan(w, d, it);
    case 'fridge': case 'freezer':
      return rect(0,0,1,1,'#faf9f5',.05) + line(0,.4,1,.4) + line(.15,.5,.15,.8) + line(.15,.12,.15,.3) + line(.3,.2,.7,.2) + line(.3,.7,.7,.7);
    // a dishwasher: its door's line at the front and the racks; a tumble dryer's drum has the heat in it
    case 'dishwasher': {
      let tines = '';
      for (let i = 1; i <= 5; i++) tines += `M${x(.14+i*.12)} ${y(.2)}V${y(.64)}`;
      return rect(0,0,1,1,'#faf9f5',.05) + rect(.14,.14,.72,.56,'none',.02) + `<path d="${tines}" fill="none"/>` + line(0,.84,1,.84);
    }
    case 'dryer': {
      let heat = '';
      for (const u of [.36, .5, .64]) heat += `M${x(u)} ${y(.44)}q${x(.06)} ${y(.07)} 0 ${y(.14)}t0 ${y(.14)}`;
      return rect(0,0,1,1,'#faf9f5',.05) + rect(.1,.06,.8,.1,'none',.01) +
        `<circle cx="${x(.5)}" cy="${y(.58)}" r="${n(Math.min(w, d)*.34)}" fill="none"/><path d="${heat}" fill="none"/>`;
    }
    case 'washer': case 'washing_machine': {
      const r = Math.min(w, d)*.34;
      return rect(0,0,1,1,'#faf9f5',.05) + rect(.1,.06,.8,.1,'none',.01) +
        `<circle cx="${x(.5)}" cy="${y(.58)}" r="${n(r)}" fill="none"/><circle cx="${x(.5)}" cy="${y(.58)}" r="${n(r*.55)}" fill="none" stroke-dasharray=".03 .03"/>`;
    }
    case 'tv': return rect(0,0,1,1,'#e3e3e3',.1) + line(.06,.5,.94,.5);
    case 'radiator': {
      const fins = Math.max(3, Math.min(30, Math.round(w/.08)));
      let p = '';
      for (let i = 1; i < fins; i++) p += `M${n(i*w/fins)} ${n(d*.15)}V${n(d*.85)}`;
      return rect(0,0,1,1,'#f4f4f2',.05) + `<path d="${p}" fill="none" stroke-opacity=".6"/>`;
    }
    case 'sport_boat': case 'small_motorboat': return boatSymbol(type, w, d);
    // the fires: the firebox hatched with a flame line, a sauna heater its stones, a bench its slats
    case 'wood_stove':
      return rect(0,0,1,1,'#e3e3e3',.04) + rect(.16,.5,.68,.4,'none',.02) + oval(.5,.28,Math.min(.075/w,.4),Math.min(.075/d,.4),'#faf9f5');
    case 'fireplace':
      return rect(0,0,1,1,'#f4f4f2') + rect(.18,.16,.64,.52,'#d9d2c7',0) + line(.18,.16,.82,.68) + line(.82,.16,.18,.68) + line(0,.68,1,.68);
    case 'tiled_stove':
      return it?.shape === 'square'
        ? rect(0,0,1,1,'#faf9f5') + rect(.1,.1,.8,.8,'none') + rect(.3,.82,.4,.14,'#d9d2c7',0)
        : oval(.5,.5,.5,.5,'#faf9f5') + oval(.5,.5,.4,.4,'none') + rect(.33,.84,.34,.12,'#d9d2c7',0);
    case 'sauna_heater': {
      let stones = '';
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) stones += oval(.2+i*.3 + (j%2)*.03, .2+j*.3, .13, .13, '#d9d2c7');
      return rect(0,0,1,1,'#e3e3e3',.04) + stones;
    }
    case 'sauna_bench': {
      const two = Number(it?.levels ?? 2) >= 2, slats = Math.max(2, Math.round(d / .105));
      let p = '';
      for (let i = 1; i < slats; i++) p += `M0 ${n(i*d/slats)}H${n(w)}`;
      return rect(0,0,1,1,wood) + `<path d="${p}" fill="none" stroke-opacity=".45"/>` + (two ? line(0,.5,1,.5) : '');
    }
    case 'water_heater': return oval(.5,.5,.5,.5,'#f4f4f2') + oval(.35,.5,.07,.07,'none') + oval(.65,.5,.07,.07,'none');
    case 'wall_heat_pump': return rect(0,0,1,1,'#f4f4f2',.05) + line(.06,.72,.94,.72);
    case 'oven': return rect(0,0,1,1,'#faf9f5',.03) + rect(.12,.14,.76,.62,'none',.02) + line(.2,.88,.8,.88);
    case 'rug': return rect(0,0,1,1,'#eee8df') + rect(.035,.05,.93,.9,'none');
  }
}

/** An item's plan footprint: centre, width, depth and rotation (degrees, counter-clockwise). */
export function itemFootprint(it: Item): { x: number; y: number; w: number; d: number; rot: number } | null {
  if (isMarker(it)) return null;     // a listening place has no body: the plan has only its symbol (plan-devices.ts)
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

/** The symbol with every filled part tinted in the item's colour (#723), half see-through so its lines still read on the
 *  light and the dark plan. rgb(), so the dark plan's repainting of known fills leaves it alone. */
function tinted(symbol: string, color: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return symbol.replace(/<(?:rect|ellipse|circle|path)\b[^>]*? fill="#[0-9a-f]{6}"[^>]*\/>/gi, (shape) =>
    shape.replace('/>', ' stroke="none"/>') + shape.replace(/ fill="#[0-9a-f]{6}"/i, ` fill="rgb(${r},${g},${b})" fill-opacity=".5" data-tint=""`));
}

function furniture(it: Item, color?: string) {
  if (it.run_top && it.run_top !== 'shared') return `<g data-worktop="${attr(String(it.run))}" data-over="${attr(JSON.stringify((it.run_top as RunTop).over))}" transform="translate(${it.at![0]} ${it.at![1]}) rotate(${Number(it.rot ?? 0)})">${worktopPlan(it.run_top as RunTop)}</g>`;   // #944
  const entry = CATALOGUE.find(e => e.type === it.type);
  const f = itemFootprint(it);
  if (!f) return '';
  const { x, y, w, d, rot } = f;
  const kind = modelPlan(it.model), above = Number(it.z ?? 0) >= 1.2;    // a library piece's own symbol; dashed when it hangs overhead
  const proxy = kind ? (above ? ' stroke-dasharray=".055 .035"' : '') : it.model || !entry ? ' data-proxy="true" stroke-dasharray=".055 .035"' : '';
  const symbol = (kind ? modelSymbol(kind, String(it.model), w, d) ?? planItemSymbol(PLAN_AS[kind] ?? it.type, w, d) : planItemSymbol(it.type,w,d,it)) ?? `<rect x="0" y="0" width="${n(w)}" height="${n(d)}" rx=".025" fill="#faf9f5"/>`;
  return `<g data-uid="${attr(it.uid)}" transform="translate(${x} ${y}) rotate(${rot})"${proxy}>` +
    `<g transform="translate(${-w/2} ${-d/2})">${color && /^#[0-9a-f]{6}$/i.test(color) ? tinted(symbol, color) : symbol}</g></g>`;
}

/** A stair that turns or has a landing (#120): each tread and landing outlined, and a walking line
 *  through the flights' middles with an arrow at the top. */
export function stairTreadsSvg(s: Stair, height: number, src = s.src) {
  const L = stairLayout(s, height);
  if (L.parts.some((p) => p.wedges)) return wedgeTreadsSvg(L, src);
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

/** A stair with wedge steps: each step's outline, the pole of a spiral, and the walking line from the foot to where one
 *  steps off, with an arrow there. */
function wedgeTreadsSvg(L: ReturnType<typeof stairLayout>, src: string) {
  const path = (p: [number, number][]) => p.map(([x,y]) => `${n(x)} ${n(y)}`).join('L');
  const cells = L.parts.flatMap((p) => p.treads).map((t) => `<path d="M${path(treadPoly(t))}Z" fill="#f3ede3"/>`).join('');
  const S = L.spiral, line = walkingLine(L);
  return `<g data-src="${attr(src)}" stroke-opacity=".55">${cells}` +
    (S ? `<circle cx="${n(S.centre[0])}" cy="${n(S.centre[1])}" r="${n(S.pole)}" fill="${INK}" fill-opacity=".55"/>` : '') +
    `<path d="M${path(line.points)}M${path(line.head)}" fill="none" stroke="${INK}" stroke-opacity="1" stroke-width=".03"/></g>`;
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

/** The openings in this floor, those the stairs below leave (#132) and those without a stair (#475): each in a
 *  light fill with a dashed edge and a cross, and the balustrade round it as a heavy line (data-src names the stair
 *  or the void). One without a stair says which it is, void or hatch. */
/** What an opening without a stair is called on the plan; a drawing sheet passes its own language's (#718). */
export type WellWords = Record<'void' | 'hatch', string>;
export function wellSvg(f: Floor, called: WellWords = { void: t('void|plan'), hatch: t('hatch|plan') }): string {
  const words = placeWellLabels(f, called);
  return (f.wells ?? []).map((w) => {
    const box = ([x0,y0,x1,y1]: number[]) => `M${n(x0)} ${n(y0)}H${n(x1)}V${n(y1)}H${n(x0)}Z`;
    const outline = (p: number[][]) => 'M' + p.map((q) => `${n(q[0])} ${n(q[1])}`).join('L') + 'Z';
    const rects = w.polys ? (w.outline ? outline(w.outline) : wellPolys(w).map(outline).join('')) : w.rects.map(box).join('');
    // a void drawn by its corners is one outline with one cross, not the rects it is cut as
    const points = f.voids?.find((v) => v.src === w.src)?.points;
    const edge = points ? 'M' + points.map((p) => `${n(p[0])} ${n(p[1])}`).join('L') + 'Z' : rects;
    const crossed = points ? [...w.rects].sort((a,b) => (b[2]-b[0])*(b[3]-b[1]) - (a[2]-a[0])*(a[3]-a[1])).slice(0, 1) : w.rects;
    // over a round opening an arrow says where one comes up and which way one steps off, in place of the cross
    const e = w.exit, up = (a: number, b: number): string => `${n(e!.at[0] + e!.dir[0]*a - e!.dir[1]*b)} ${n(e!.at[1] + e!.dir[1]*a + e!.dir[0]*b)}`;
    const cross = w.polys ? (e ? `M${up(-.15,0)}L${up(.35,0)}M${up(.26,.09)}L${up(.35,0)}L${up(.26,-.09)}` : '') : crossed.map(([x0,y0,x1,y1]) => `M${n(x0)} ${n(y0)}L${n(x1)} ${n(y1)}M${n(x0)} ${n(y1)}L${n(x1)} ${n(y0)}`).join('');
    const rail = w.rail.map((p) => wellRail(w, p)).map(([x0,y0,x1,y1]) => `M${n(x0)} ${n(y0)}L${n(x1)} ${n(y1)}`).join('');
    return `<g data-src="${attr(w.src)}" data-well="1"><path d="${rects}" fill="#e6eaee" stroke="none"/>` +
      `<path d="${cross}" fill="none" stroke="${INK}" stroke-opacity="${w.polys ? '.8' : '.28'}" stroke-width="${w.polys ? '.02' : '.01'}"/>` +
      `<path d="${edge}" fill="none" stroke="${INK}" stroke-opacity=".6" stroke-width=".012" stroke-dasharray=".07 .05"/>` +
      (rail ? `<path d="${rail}" fill="none" stroke="${INK}" stroke-opacity=".9" stroke-width=".035" stroke-linecap="round"/>` : '') + '</g>';
  }).join('') + words.map((l) => `<text class="well-label" data-src="${attr(l.src)}" transform="translate(${n(l.x)} ${n(l.y - l.size * .34)}) scale(1 -1)" text-anchor="middle" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="${l.size}" fill="${INK}" fill-opacity=".62" stroke="#e6eaee" stroke-width=".05" paint-order="stroke">${attr(l.text)}</text>`).join('');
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

/** `tint` gives a piece of furniture its own colour: the editor's plan only, never a print or an export. */
export function itemSvg(f: Floor, called?: WellWords, tint?: (it: Item) => string | undefined): string {
  const sort = (items: Item[]) => [...items].sort((a,b) =>
    Number(a.z ?? 0)-Number(b.z ?? 0) || Number(b.type==='rug')-Number(a.type==='rug'));
  return wellSvg(f, called) + balconySvg(f) + (f.railings ?? []).map((r) => railingPlanSvg(r, `data-uid="${attr(r.uid)}"`, INK)).join('') + `<g stroke="${INK}" stroke-opacity=".78" stroke-width="${WEIGHT.symbol}" stroke-linejoin="round" fill="none">` +
    f.stairs.map(s => stair(s,f.height)).join('') + '<g class="plan-furniture">' + sort(withWorktops(f.furniture) as Item[]).map((it) => furniture(it, tint?.(it))).join('') + '</g><g class="plan-devices">' + sort(f.devices).map((it) => furniture(it)).join('') + '</g></g>';
}
