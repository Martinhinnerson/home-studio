// Line icons for the editor's buttons (24 × 24, stroked with currentColor). One SVG sprite in the page;
// `icon(name)` makes a <svg class="i"><use href="#i-name"></svg>, and index.html can use the same ids.

const PATHS: Record<string, string> = {
  select: '<path d="M5 3l14 8-6 2-3 6z"/>',
  move: '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>',
  wall: '<path d="M3 6h18v12H3zM3 12h18M9 6v6M15 12v6"/>',
  door: '<path d="M4 20h16M6 20V5h9v15M15 5l4 2v13"/><circle cx="12.5" cy="13" r=".6"/>',
  room: '<path d="M4 4h16v16H4z" stroke-dasharray="3 2"/><path d="M8 15l3-4 2 2 3-4"/>',
  sofa: '<path d="M4 11V8a2 2 0 012-2h12a2 2 0 012 2v3M3 11h4v4h10v-4h4v6H3zM5 17v2M19 17v2"/>',
  paint: '<path d="M4 5h13v5H4zM17 7h3v5h-8v3M11 15h2v6h-2z"/>',
  dimension: '<path d="M3 4v16M21 4v16M3 12h18M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  guides: '<path d="M5 3v18"/><path d="M12 3v18M19 3v18" stroke-dasharray="3 2.5"/>',
  // a wall with a wire going up to a socket (#268)
  'in-walls': '<path d="M3 4h18v16H3z"/><path d="M8 20v-6h7v-2.5"/><circle cx="15" cy="8.5" r="3"/>',
  section: '<path d="M3 13h4m2 0h1m2 0h2m2 0h1m2 0h2"/><path d="M4 13V5m16 8V5M2 8l2-3 2 3m12 0 2-3 2 3"/>',
  ruler: '<path d="M3 16L16 3l5 5L8 21zM7 12l2 2M10 9l2 2M13 6l2 2"/>',
  history: '<path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5L4 9M4 4.5V9h4.5M12 8v4.5l3 1.8"/>',
  undo: '<path d="M9 7L4 12l5 5M4 12h11a5 5 0 010 10h-2"/>',
  redo: '<path d="M15 7l5 5-5 5M20 12H9a5 5 0 000 10h2"/>',
  down: '<path d="M7 10l5 5 5-5"/>',
  pin: '<path d="M9 4h6l-1 6 3 3v2H7v-2l3-3zM12 15v6"/>',
  up: '<path d="M7 14l5-5 5 5"/>',
  right: '<path d="M10 7l5 5-5 5"/>',
  cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
  plan: '<path d="M3 4h18v16H3zM3 12h8V4M11 20v-4h10"/>',
  house: '<path d="M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M9.9 5.2A10 10 0 0112 5c6 0 10 7 10 7a18 18 0 01-3 3.8M6.2 6.6A17 17 0 002 12s4 7 10 7a9.6 9.6 0 004-.9M10 10a3 3 0 004 4M3 3l18 18"/>',
  lock: '<path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3"/>',
  unlock: '<path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 016.8-1.2"/>',
  tree: '<path d="M4 4h7M7 4v15h4M7 11h4M14 11h6M14 19h6M14 4h6"/>',
  'walls-whole': '<path d="M3 20V8l9-5 9 5v12zM3 13h18"/>',
  site: '<path d="M3 18l6-9 4 6 3-4 5 7zM15 6.5a1.5 1.5 0 11.01 0"/>',
  road: '<path d="M8 3L4 21M16 3l4 18M12 4v3M12 10v4M12 17v3"/>',
  plant: '<path d="M12 21v-9M12 12c0-4-3-6-7-6 0 4 3 6 7 6zM12 14c0-4 3-6 7-6 0 4-3 6-7 6zM6 21h12"/>',
  lawn: '<path d="M4 6h16v12H4zM8 14c0-3 2-4 2-6M12 14c0-3 2-4 2-6M16 14c0-2 1-3 1-4"/>',
  terrain: '<path d="M2 19c3-6 5-9 8-9s4 4 7 4 3-2 5-3M5 15c2-3 3-4 5-4M14 7.5a1.5 1.5 0 11.01 0"/>',
  parcel: '<path d="M4 6l11-2 5 9-4 7H5z" stroke-dasharray="5 2 1.5 2"/><circle cx="4" cy="6" r="1.6"/><circle cx="15" cy="4" r="1.6"/><circle cx="20" cy="13" r="1.6"/>',
  fence: '<path d="M4 20V8l2-2 2 2v12M10 20V8l2-2 2 2v12M16 20V8l2-2 2 2v12M3 12h18M3 16h18"/>',
  railing: '<path d="M3 7h18M5 7v13M19 7v13M12 7v13M3 18h18M8.5 7v11M15.5 7v11"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 114 2c-1 .7-1.5 1.2-1.5 2.5M12 17h.01"/>',
  file: '<path d="M4 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H6a2 2 0 01-2-2z"/>',
  open: '<path d="M14 3h7v7M21 3l-9 9M19 14v5a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h5"/>',
  save: '<path d="M5 3h11l4 4v12a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2zM8 3v5h8M8 21v-7h8v7"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  turn: '<path d="M20 12a8 8 0 11-3-6.2M20 4v5h-5"/>',
  // a hanging lamp: the Devices tool, apart from Layers (#753)
  devices: '<path d="M12 3v6M4.5 17a7.5 7.5 0 0115 0zM9.5 20a2.5 2.5 0 005 0"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5"/>',
  stairs: '<path d="M3 20h5v-5h5v-5h5V5h3"/>',
  roof: '<path d="M2 13l10-8 10 8M5 11v9h14v-9M15 7V4h3v5.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M10.3 3h3.4l.5 2.4 1.9.8 2.1-1.3 2.4 2.4-1.3 2.1.8 1.9 2.4.5v3.4l-2.4.5-.8 1.9 1.3 2.1-2.4 2.4-2.1-1.3-1.9.8-.5 2.4h-3.4l-.5-2.4-1.9-.8-2.1 1.3-2.4-2.4 1.3-2.1-.8-1.9L3 13.7v-3.4l2.4-.5.8-1.9-1.3-2.1 2.4-2.4 2.1 1.3 1.9-.8z"/>',
  grid: '<path d="M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  sparkle: '<path d="M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8zM18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
  'align-left': '<path d="M4 3v18M7 6h12v4H7zM7 14h7v4H7z"/>',
  'align-centre-x': '<path d="M12 3v3M12 10v4M12 18v3M6 6h12v4H6zM8.5 14h7v4h-7z"/>',
  'align-right': '<path d="M20 3v18M5 6h12v4H5zM10 14h7v4h-7z"/>',
  'align-top': '<path d="M3 4h18M6 7h4v12H6zM14 7h4v7h-4z"/>',
  'align-centre-y': '<path d="M3 12h3M10 12h4M18 12h3M6 6h4v12H6zM14 8.5h4v7h-4z"/>',
  'align-bottom': '<path d="M3 20h18M6 5h4v12H6zM14 10h4v7h-4z"/>',
  'space-x': '<path d="M3 3v18M21 3v18M9.5 7h5v10h-5z"/>',
  'space-y': '<path d="M3 3h18M3 21h18M7 9.5h10v5H7z"/>',
  'mirror-x': '<path d="M12 3v3M12 10v4M12 18v3M9 7l-6 10h6zM15 7l6 10h-6z"/>',
  'mirror-y': '<path d="M3 12h3M10 12h4M18 12h3M7 9l10-6v6zM7 15l10 6v-6z"/>',
  arrange: '<path d="M4 3v18M7 5h13v5H7zM7 14h8v5H7z"/>',
  pencil: '<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>',
  // Studies (#756)
  studies: '<path d="M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/>',
  speaker: '<path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11"/>',
  rain: '<path d="M7 14a4 4 0 010-8 5.5 5.5 0 0110.5 1.5A3.3 3.3 0 0117 14zM8 17l-1 3M12.5 17l-1 3M17 17l-1 3"/>',
  solar: '<path d="M7 10h12l2.5 10h-17zM13 10v10M5.8 15h14.4"/><path d="M3 7.5a3 3 0 003-3M3 3v0M8.5 3.5v0"/>',
  heat: '<path d="M10 14.5V5a2 2 0 014 0v9.5a4 4 0 11-4 0zM12 9v7M17 6h3M17 10h3"/>',
  mesh: '<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M10.8 7.2L6.2 15.8M13.2 7.2l4.6 8.6M7.5 18h2.5M14 18h2.5"/>',
  wifi: '<path d="M3 9.5a13 13 0 0118 0M6 13a8.5 8.5 0 0112 0M9 16.3a4.3 4.3 0 016 0M12 20h.01"/>',
  earth: '<path d="M3 20h18M4 16l5-5 4 3 7-8M15 6h5v5"/>',
  check: '<path d="M4 12l5 5L20 6"/>',
  camera: '<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/>',
};

export function mountIcons(): void {
  if (document.getElementById('icon-sprite')) return;
  const ns = 'http://www.w3.org/2000/svg';
  const sprite = document.createElementNS(ns, 'svg');
  sprite.id = 'icon-sprite';
  sprite.setAttribute('width', '0');
  sprite.setAttribute('height', '0');
  sprite.setAttribute('aria-hidden', 'true');
  sprite.style.position = 'absolute';
  sprite.innerHTML = Object.entries(PATHS).map(([id, d]) => `<symbol id="i-${id}" viewBox="0 0 24 24">${d}</symbol>`).join('');
  document.body.prepend(sprite);
}

export function icon(name: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'i');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
