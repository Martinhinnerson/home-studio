// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// Text for innerHTML: names from the house, Home Assistant or the host are escaped before they go in.

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// a picture's address from Home Assistant as a src attribute's value: http(s) (or relative to the page), blob and data:image only, else ''
export const picSrc = (u) => {
  try { const p = new URL(u, document.baseURI); return /^(https?|blob):$/.test(p.protocol) || /^data:image\//i.test(p.href) ? esc(u) : ''; } catch { return ''; }
};
