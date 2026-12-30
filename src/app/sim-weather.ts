// The sky of the simulated states (render-sim.ts), by itself: the sun's section and the pictures need these names and
// nothing else of Live, which is fetched when it is opened (render-open.ts).
export type Weather = 'clear' | 'cloudy' | 'rain' | 'snow';
export const WEATHERS: Weather[] = ['clear', 'cloudy', 'rain', 'snow'];
export const SUN = 'sun.sun';
