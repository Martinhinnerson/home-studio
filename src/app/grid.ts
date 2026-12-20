/** Coordinate indices keep the origin stable under zoom and negative panning. */
export function gridLayout(cx: number, cy: number, width: number, height: number, metresPerPixel: number) {
  const minimum = Math.max(0.001, metresPerPixel * Math.max(16, width / 180, height / 180));
  const decade = 10 ** Math.floor(Math.log10(minimum));
  const step = Number(([1, 2, 5, 10].find(n => n * decade >= minimum)! * decade).toPrecision(8));
  // Overscan in blocks to avoid reallocating buffers for every pixel of a pan.
  const extent = (c: number, pixels: number) => {
    const radius = pixels * metresPerPixel / 2;
    return [Math.floor((c - radius) / step / 10) * 10 - 10, Math.ceil((c + radius) / step / 10) * 10 + 10];
  };
  const [left, right] = extent(cx, width);
  const [bottom, top] = extent(cy, height);
  return { step, left, right, bottom, top };
}

export function spacingLabel(step: number): string {
  return step >= 1 ? step + ' m' : step >= 0.01 ? Math.round(step * 100) + ' cm' : Math.round(step * 1000) + ' mm';
}
