// The colours of the dark drawing area (#582), in one table. The plan's generators are shared with the
// exports and keep writing the light colours; the screen alone repaints them: canvasCss() turns the table
// into a stylesheet that canvas-theme.ts adds while the option is on. Pure, no DOM.

/** `text` needs 4.5:1 on the dark drawing area and `line` 3:1 (test/canvas-colours.test.ts); `fill` is a
 *  surface other things are drawn on; `halo` turns into the paper behind a text or a dot. */
export type Role = 'text' | 'line' | 'fill' | 'halo';

export const DARK_PAPER = '#171a1d', DARK_ROOM = '#23282d', DARK_OUTSIDE = '#1c2024';

/** [light colour as drawn, dark colour, role] */
export const PLAN_COLOURS: readonly (readonly [string, string, Role])[] = [
  // surfaces
  ['#f1efe9', DARK_PAPER, 'fill'], ['#faf8f3', DARK_ROOM, 'fill'], ['#eceae3', DARK_OUTSIDE, 'fill'],
  ['#fffdf8', DARK_ROOM, 'fill'], ['#eef0ec', '#262b28', 'fill'],
  // furniture and stair symbols
  ['#faf9f5', '#30363c', 'fill'], ['#d9d5cc', '#3a4046', 'fill'], ['#eadfcc', '#453c30', 'fill'], ['#d9e3dd', '#33403a', 'fill'],
  ['#edf1ee', '#3a4540', 'fill'], ['#e5eeee', '#35474a', 'fill'], ['#c9d9c2', '#36482f', 'fill'], ['#aac1a5', '#4a6244', 'fill'],
  ['#e3e3e3', '#44494e', 'fill'], ['#f4f4f2', '#33383d', 'fill'], ['#eee8df', '#37322b', 'fill'], ['#f3ede3', '#322d26', 'fill'],
  ['#ece4d6', '#3b352c', 'fill'], ['#e6eaee', '#202a33', 'fill'], ['#ece9e2', '#2c2f30', 'fill'],
  ['#cfe3ee', '#2d4b5e', 'fill'], ['#e9e2d8', '#3b352d', 'fill'],
  // walls, openings, symbols; names
  ['#30353d', '#d8dde2', 'line'], ['#2b3038', '#eef1f4', 'text'],
  ['#365268', '#9cc3e4', 'text'],                                              // devices
  ['#243d35', '#d6eadf', 'text'], ['#2f3b33', '#dde7df', 'text'], ['#3a3a3a', '#e4e4e4', 'text'], ['#7a2a1e', '#ffab9c', 'text'],   // site names
  ['#5a3d1e', '#e0bd93', 'text'], ['#8f3a14', '#ffaa80', 'text'],              // terrain heights
  // garden and site lines
  ['#6f9450', '#8fbd6c', 'line'], ['#7a8a70', '#8a9b80', 'line'], ['#2f5d72', '#7bb4cc', 'line'], ['#5b5f63', '#a7adb3', 'line'],
  ['#3b3e41', '#c2c7cc', 'line'], ['#555', '#a9afb5', 'line'], ['#666', '#a9afb5', 'line'], ['#4a4540', '#bdb4aa', 'line'],
  ['#3f6a3a', '#6da866', 'line'], ['#3f6b4a', '#9fd3a8', 'line'], ['#777', '#a9afb5', 'line'], ['#7a4b22', '#d09a68', 'line'],
  ['#9c6b3a', '#c8925a', 'line'], ['#7a4a1c', '#d8a06a', 'line'], ['#b5532a', '#ff8d5c', 'line'],
  // roofs, outbuildings, ramps
  ['#4a4e52', '#b9c0c6', 'line'], ['#6b6f73', '#9ea4aa', 'line'], ['#2f3336', '#d3d7db', 'line'],
  // electrical and audio layers
  ['#1d2321', '#e7ebe6', 'text'], ['#8a8f94', '#a9afb5', 'line'], ['#0b63c4', '#5aa7ff', 'text'], ['#c4420b', '#ff8a55', 'text'],
  ['#178a3c', '#4fcf74', 'text'], ['#8e3bb8', '#cf88f5', 'text'], ['#b8860b', '#e3b341', 'text'], ['#0f8b8d', '#3fd0d2', 'text'],
  ['#c0306b', '#ff6fa8', 'text'], ['#5a5f9e', '#a3a8f0', 'text'], ['#6b8e23', '#a6cc4f', 'text'], ['#a0522d', '#e08a60', 'text'],
  ['#1b4f9c', '#7fb0ff', 'text'], ['#d4231c', '#ff7b72', 'text'], ['#5b7fb0', '#8fb1e0', 'line'],
  // section lines, sketched marks, an underlay's placeholder
  ['#24332d', '#cfdcd5', 'text'], ['#2457c5', '#7fa6ff', 'line'], ['#b3541e', '#ff9a62', 'text'],
  // halos behind text
  ['white', DARK_PAPER, 'halo'],
];

/** The lines the tools draw over the plan in 3D objects (dimensions, guides, sketches): light -> dark. */
export const TOOL_LINES: Readonly<Record<string, string>> = {
  '#1769e0': '#5aa2ff', '#1868bb': '#5aa2ff', '#216377': '#6cc4da', '#2c6f80': '#6cc4da', '#4f5f59': '#9db3aa',
  '#a0561a': '#f0a868', '#5f6b73': '#a9b4bc', '#7a7f87': '#a9afb5', '#8a6d3b': '#d3b06f', '#c62828': '#ff8a80',
  '#c0392b': '#ff8a80', '#a02cc0': '#d684ee', '#2e8b57': '#4fc98a', '#24332d': '#cfdcd5',
};

/** The metric grid and the 3D view's sky. */
export const CANVAS_GRID = { plan: '#8fa3b5', model: '#7d8fa0' };
export const DARK_SKY = { top: '#12171d', bottom: '#27313b' };

/** The colours of the things drawn over the plan by the stylesheet, not by a generator. */
export const DARK_UI = {
  dim: '#93a69d', dimText: '#dbe6e0', linked: '#6cc4da', broken: '#ff8a80', change: '#ff9d4d', changeText: '#ffb066',
  tag: '#eef1f4', scale: '#cfdcd5',
  added: '#4fc46a', removed: '#ff6b9a', moved: '#6ea8ff', changed: '#ffab4a', garden: '#8a949c',
};

/** The plan's colour rules for the markup inside `svg` (a selector). */
export function planCss(svg: string): string[] {
  // a garden feature or thing shows its own material's colour: never repainted
  const own = ':not([data-feature],[data-item])';
  return PLAN_COLOURS.flatMap(([light, dark, role]) => role === 'halo'
    ? [`${svg} [stroke="white"], ${svg} [stroke="#fff" i]{stroke:${dark}}`, `${svg} circle[fill="#fff" i]{fill:${dark}}`]
    : [`${svg} [fill="${light}" i]${own}{fill:${dark}}`, `${svg} [stroke="${light}" i]${own}{stroke:${dark}}`]);
}

/** The stylesheet of the dark drawing area, for the page. */
export function canvasCss(): string {
  const root = ':root[data-canvas=dark]';
  const rules = planCss(`${root} :is(#viewport, .version-plan .vp-stage, .version-plan .vp-legend)`);
  const u = DARK_UI, v = `${root} .version-plan`;
  return [...rules,
    `${root} #plan-paper{background:${DARK_PAPER}}`,
    `${root} #plan-paper g[opacity=".3"]{opacity:.6}`,   // the floor under the roof plan
    // a scanned drawing is mostly white paper: dimmed, so the light walls read over it
    `${root} #plan-paper .underlay-image{filter:brightness(.45)}`,
    `${root} .room-tag{color:${u.tag};text-shadow:0 0 2px ${DARK_PAPER},0 0 3px ${DARK_PAPER},0 0 6px ${DARK_PAPER}}`,
    `${root} .scale-bar{color:${u.scale}}`, `${root} .scale-bar .bar{border-color:${u.scale}}`,
    `${root} #other-floors path{stroke:#7ea6ef}`, `${root} #other-floors [data-which=above] path{stroke:#cf97e6}`,
    `${root} .autodim path{stroke:${u.dim}}`, `${root} .autodim text{fill:${u.dimText};stroke:${DARK_PAPER}}`,
    `${root} .autodim.linked path{stroke:${u.linked}}`, `${root} .autodim.broken path{stroke:${u.broken}}`,
    `${root} .autodim.broken text{fill:${u.broken}}`,
    `${root} .autodim.would-change path, ${root} .autodim:is(.over,.selected) path{stroke:${u.change}}`,
    `${root} .autodim.would-change text, ${root} .autodim:is(.over,.selected) text{fill:${u.changeText}}`,
    `${v}{--vp-added:${u.added};--vp-removed:${u.removed};--vp-moved:${u.moved};--vp-changed:${u.changed}}`,
    `${v} .vp-stage, ${v} .vp-legend svg{background:${DARK_PAPER}}`,
    `${v} .vp-garden path{stroke:${u.garden}}`, `${v} .vp-hatch{stroke:${u.removed}}`,
    `${v} .vp-dot{stroke:${DARK_PAPER}}`, `${v} .vp-badge text, ${v} .vp-side span.vp-sym{fill:${DARK_PAPER};color:${DARK_PAPER}}`,
    `${v} .vp-badge.vp-current .vp-dot{stroke:#fff}`,
  ].join('\n');
}
