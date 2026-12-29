// Which kind of stair the Stair tool begins with when Search picked it (#875, #876), as piece-pick.ts.
export type StairKind = 'straight' | 'landing' | 'l' | 'u' | 'lw' | 'uw' | 'spiral';
export const stairPick: { want: StairKind | null } = { want: null };
