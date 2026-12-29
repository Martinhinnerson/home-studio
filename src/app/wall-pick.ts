// #888: how Ctrl/Cmd+K asks the Walls tool for a low wall (the "Low wall or block" option): set `want`, then
// choose the tool; its options take it and clear `want`. No imports, so the command list can use it without the tools.
export const wallPick: { want: 'block' | null } = { want: null };

/** How high a low wall is drawn unless another height is chosen, metres: a usual half wall, level with a counter. */
export const LOW_WALL = 1.1;
