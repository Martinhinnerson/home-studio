// How Properties and Ctrl/⌘+K ask the Roof tool to place solar panels (#878): `open` (main.ts) goes to the roof level, then
// sets `want` and chooses the tool, which takes it (last, as a change of level starts the tool in hand anew). No imports.
export const solarPick: { want: boolean; open: () => void } = { want: false, open: () => {} };
