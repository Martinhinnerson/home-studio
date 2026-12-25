// The weather's numbers, shared by the card's renderer (core.ts) and the editor's Realistic view
// (app/realistic-light.ts, #415). Numbers only: nothing here draws.

// Weather: condition -> [clouds, rain, snow, fog] (0-1) and thunder
export const WX: Record<string, readonly number[]> = {
  'sunny': [0.05, 0, 0, 0], 'clear-night': [0.05, 0, 0, 0], 'partlycloudy': [0.45, 0, 0, 0], 'cloudy': [0.9, 0, 0, 0],
  'fog': [0.8, 0, 0, 1], 'rainy': [0.9, 0.5, 0, 0.2], 'pouring': [1, 1, 0, 0.35], 'snowy': [0.9, 0, 0.6, 0.25],
  'snowy-rainy': [0.95, 0.35, 0.35, 0.25], 'hail': [0.95, 0.6, 0.25, 0.2], 'lightning': [0.95, 0, 0, 0.1, 1],
  'lightning-rainy': [1, 0.8, 0, 0.3, 1], 'windy': [0.3, 0, 0, 0], 'windy-variant': [0.6, 0, 0, 0], 'exceptional': [0.9, 0.5, 0, 0.2],
};

/** The sky of an overcast day, top and bottom. */
export const SKY_GREY = { top: 0x8d969e, bottom: 0xc4c9cd };

/** What a cloud cover of `c` (0-1) does to the light: factors for the sun, the fill and the sky light, and how
 *  far the sky light's colour goes to grey. */
export const cloudLight = (c: number) => ({ sun: 1 - 0.8 * c, fill: 1 - 0.4 * c, hemi: 1 + 0.35 * c, grey: 0.7 * c });
