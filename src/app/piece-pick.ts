// #797: how Ctrl/Cmd+K asks a tool for a ready-made piece: set `want`, then choose the tool (Doors & windows for a
// balcony or porch roof, Building for a carport); its options take the piece and clear `want`. No imports, so the
// command list can use it without the tools.
export type Piece = 'balcony' | 'porch' | 'carport';

export const piecePick: { want: Piece | null } = { want: null };
