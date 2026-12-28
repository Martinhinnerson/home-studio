// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// The browser's graphics quality: worked out from the device, and the user's own choice.

import { readStored } from './stored.ts';

// Quality for quality: auto. iPhones/iPads and Apple GPUs get full quality; Android (also
// tablets whose browser asks for the desktop site: Linux with a touch screen) and slow or
// software GPUs get low. A device that turned out slow (see _adapt) is remembered.
export const QUALITY_KEY = 'home-studio-quality';
export function autoQuality() {
  try { if (readStored(QUALITY_KEY) === 'low') return 'low'; } catch (e) { /* no storage */ }
  const ua = navigator.userAgent, touch = navigator.maxTouchPoints || 0;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  const android = /Android/i.test(ua) || (/Linux/.test(ua) && touch > 0);
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    gpu = gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
    const lose = gl && gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
  } catch (e) { /* no WebGL info */ }
  if (ios || /Apple/i.test(gpu)) return 'high';
  if (android || /Mali|PowerVR|Vivante|VideoCore|SwiftShader|llvmpipe|Adreno \(TM\) [1-5]\d\d/i.test(gpu)) return 'low';
  return (navigator.hardwareConcurrency || 8) <= 2 ? 'low' : 'high';
}

// The viewer's own graphics choice (⚙ → Graphics), per browser: {quality: auto|high|low, res: 0 (auto) | pixel ratio}.
// It wins over the card's quality config; a poster ignores it.
export const GFX_KEY = 'home-studio-graphics';
export const GFX_RES = [0, 1, 1.5, 2];
export function gfxPrefs() {
  try { return JSON.parse(readStored(GFX_KEY) || '{}') || {}; } catch (e) { return {}; }
}
