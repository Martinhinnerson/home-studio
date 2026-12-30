// The `paint` command's row in the command list, and where the page finds the command itself. The command (paint.ts)
// brings the list of every model's parts with it, so a page fetches it when something is painted (#paint in package.json,
// paint-later.ts); the command line and the tests have it at once.
export interface PaintCommand {
  op: 'paint'; target: string | string[]; part?: string; material: string | null; reach?: 'this' | 'room' | 'house';
  side?: string; at?: number | string; room?: string; fixed?: string[]; preview?: boolean;
}
export const PAINT_FIELDS = ['target', 'part', 'material', 'reach', 'side', 'at', 'room', 'fixed', 'preview'];
export const PAINT_COMMAND = {
  op: 'paint', fields: PAINT_FIELDS,
  summary: 'paint one part of anything (docs/agent-guide.md, Painting): target is a wall, room, piece, door, window, stair, roof, balcony ... by id, name or place (or a list of them); part as the thing calls it ("fronts", "legs", "worktop", "floor", "ceiling", "walls", "railing"; default: its main part); material an id or "#rrggbb", null: back to the original (its own colour is taken away). reach: this (default) | room (the room\'s wall faces, or the pieces like it in the room) | house (all like it). A wall face needs side, and `at` (metres from its `from`) for the part between two corners; `room` says which room when it stands between two. fixed: ids to leave alone; preview: true writes nothing. The answer lists what changed, what was left and why',
  example: '{"op":"paint","target":"chair-1","part":"fabric","material":"#7a8f6a","reach":"room"}',
};
