// What plan picking needs of the electrical points, apart from the editor (plan-pick.ts stays pure).
/** A point's symbol size on the plan, metres (the electrical drawing's 2 mm at 1:50). */
export const SYMBOL_R = 0.09;
export const isPointPath = (path: (string | number)[]) => path[path.length - 2] === 'electrical';
