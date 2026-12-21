// The plan's look, from the house3d card (house-3d-plan.js: INK, PAPER): one place for the colours and
// line weights, so the editor's plan, the exported SVG and the CLI plan renderer draw the same.
export const INK = '#30353d';          // walls, openings, symbols
export const PAPER = '#f1efe9';        // the background, and the gaps cut in walls
export const ROOM = '#faf8f3';         // a room's floor on the paper (a pattern replaces it)
export const OUTSIDE = '#eceae3';      // floor: null, outdoors
export const SYMBOL = '#d9d5cc';       // furniture fills are lighter than the ink so the ink reads
export const LABEL = '#2b3038';        // room names
export const WEIGHT = { jamb: .02, glass: .012, leaf: .03, swing: .014, symbol: .014 };
