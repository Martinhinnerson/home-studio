// resvg (2.6.2) aborts with "unreachable" on a group it must draw on a layer of its own (clip-path, opacity,
// mask, filter, a nested <svg>) when the group lies wholly far outside the picture (#869): it keeps the layer
// within twice the picture around it, and an empty intersection panics. A cropped drawing of a large plot has
// many such groups. So every such group also gets an invisible dot in the middle of the picture: its box then
// always meets the picture, and not one pixel changes.

type M = [number, number, number, number, number, number];   // SVG's matrix(a b c d e f)
const ONE: M = [1, 0, 0, 1, 0, 0];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

const nums = (s: string) => (s.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`))?.slice(1).find((v) => v !== undefined);

function transformOf(text: string | undefined): M {
  let m = ONE;
  for (const [, kind, body] of (text ?? '').matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const v = nums(body), t = Math.tan(((v[0] ?? 0) * Math.PI) / 180);
    if (kind === 'matrix') m = mul(m, v as M);
    else if (kind === 'translate') m = mul(m, [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0]);
    else if (kind === 'scale') m = mul(m, [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]);
    else if (kind === 'skewX') m = mul(m, [1, 0, t, 1, 0, 0]);
    else if (kind === 'skewY') m = mul(m, [1, t, 0, 1, 0, 0]);
    else {
      const a = ((v[0] ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), [x, y] = [v[1] ?? 0, v[2] ?? 0];
      m = mul(mul(mul(m, [1, 0, 0, 1, x, y]), [c, s, -s, c, 0, 0]), [1, 0, 0, 1, -x, -y]);
    }
  }
  return m;
}

/** A nested <svg>'s own placing: its viewBox fitted into x, y, width, height. */
function viewportOf(tag: string): M {
  const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((n) => parseFloat(attr(tag, n) ?? '0') || 0);
  const box = nums(attr(tag, 'viewBox') ?? '');
  if (box.length !== 4 || !(box[2] > 0 && box[3] > 0 && w > 0 && h > 0)) return [1, 0, 0, 1, x, y];
  const none = attr(tag, 'preserveAspectRatio')?.startsWith('none'), k = Math.min(w / box[2], h / box[3]);
  const sx = none ? w / box[2] : k, sy = none ? h / box[3] : k;
  return [sx, 0, 0, sy, x + (w - box[2] * sx) / 2 - box[0] * sx, y + (h - box[3] * sy) / 2 - box[1] * sy];
}

/** The invisible dot at the picture's middle `p`, written in the coordinates `m` leads out of. */
function dot(m: M, p: [number, number]): string {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det || !Number.isFinite(det)) return '';
  const dx = p[0] - m[4], dy = p[1] - m[5];
  const x = (m[3] * dx - m[2] * dy) / det, y = (m[0] * dy - m[1] * dx) / det, r = 0.001 / Math.sqrt(Math.abs(det));
  return `<path d="M${x} ${y}h${r}v${r}z" fill="#000" fill-opacity="0" stroke="none"/>`;
}

const LAYERED = ['clip-path', 'opacity', 'mask', 'filter'];
const UNDRAWN = /^(defs|clipPath|mask|pattern|marker|symbol|filter)$/;

/** The same picture, safe for resvg however far outside it things lie. */
export function anchorLayers(svg: string): string {
  const tags = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  const stack: { m: M; undrawn: boolean; close: string }[] = [];
  let middle: [number, number] | undefined, out = '', last = 0;
  for (let t = tags.exec(svg); t; t = tags.exec(svg)) {
    let [tag] = t;
    const [, closing, name, rest] = t;
    out += svg.slice(last, t.index);
    last = tags.lastIndex;
    if (!name) { out += tag; continue; }                       // a comment
    if (closing) { out += tag + (stack.pop()?.close ?? ''); continue; }
    const empty = rest.endsWith('/'), at = stack.at(-1);
    const undrawn = !!at?.undrawn || UNDRAWN.test(name);
    let m = at?.m ?? ONE, inside = '', close = '';
    if (!middle && name === 'svg') {                           // the picture itself
      const box = nums(attr(tag, 'viewBox') ?? '');
      const [bx, by, bw, bh] = box.length === 4 ? box : [0, 0, parseFloat(attr(tag, 'width') ?? '0'), parseFloat(attr(tag, 'height') ?? '0')];
      middle = [bx + bw / 2, by + bh / 2];
    } else if (!undrawn) {
      m = mul(m, transformOf(attr(tag, 'transform')));
      if (name === 'svg') { m = mul(m, viewportOf(tag)); inside = dot(m, middle!); }
      else {
        const layered = LAYERED.map((a) => tag.match(new RegExp(`\\s${a}\\s*=\\s*(?:"[^"]*"|'[^']*')`))?.[0]).filter((a) => a !== undefined);
        if (layered.length && name === 'g') inside = dot(m, middle!);
        else if (layered.length) {
          // a single shape or text: the same attributes on a group of its own, with the dot beside it
          const moved = [...layered, tag.match(/\stransform\s*=\s*(?:"[^"]*"|'[^']*')/)?.[0] ?? ''];
          for (const a of moved) tag = tag.replace(a, '');
          out += `<g${moved.join('')}>${dot(m, middle!)}`;
          close = '</g>';
        }
      }
    }
    out += tag;
    if (empty) out += close;
    else { out += inside; stack.push({ m, undrawn, close }); }
  }
  return out + svg.slice(last);
}
