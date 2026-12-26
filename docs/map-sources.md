# The ground under the house in Render (#406, #692)

Render ▸ Surroundings ▸ **Map** draws map tiles on the ground round the plot, fading out towards its edge (the last
third of the radius). It is off until switched on, and a note first says which service is asked and what it learns:
roughly where the house is (the tile coordinates) and, for services the browser asks itself, your IP address. The
choices are kept in this browser (localStorage), never in the house file.

| Ground | Asked by | Credit |
| --- | --- | --- |
| Street map: OpenStreetMap, `tile.openstreetmap.org` | the browser | © OpenStreetMap contributors (linked) |
| Aerial photo: Esri World Imagery, `server.arcgisonline.com` | the browser | Powered by Esri · Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community. The note links Esri's [terms of use](https://www.esri.com/en-us/legal/terms/full-master-agreement). |
| Orthophoto: Lantmäteriet (Sweden) | the dev server, with the owner's account | © Lantmäteriet |
| An own tile address (Advanced) | the browser | Map: the host |

## Lantmäteriet

Shown only when the dev server has an account. Enter it under Render ▸ Surroundings ▸ Advanced ▸ Lantmäteriet; the dev
server keeps it in `<config>/lantmateriet.json` (`HOME_STUDIO_CONFIG`, else `~/.config/home-studio`; mode 0600), the
way it keeps Home Assistant's `ha.json`:

```json
{ "url": "<service address, optional>", "username": "…", "password": "…" }
```

The browser asks `GET /api/map/lm/{z}/{x}/{y}` of the dev server (localhost only, same origin, development only). The
server fills in the service address, adds the credentials (HTTP Basic, or `{key}` in the address), and passes on only
the picture: never the upstream's error text, and the password is never sent back to the page
(`GET /api/map/lm/status` says only whether one is saved). Code: `src/app/map-lm-api.ts`.

**Unverified.** Lantmäteriet's technical description could not be read when this was written. The default address is
their Ortofoto Visning WMS as published for version 1.6 (`https://maps.lantmateriet.se/ortofoto/wms/v1.3`, layer
`Ortofoto_0.16`), asked with `GetMap` in EPSG:3857 so that one picture is one Web Mercator tile. If your account's
service is another (a WMTS, another layer, another version), put its address in the settings with these placeholders:

| Placeholder | Filled with |
| --- | --- |
| `{z}` `{x}` `{y}` | the Web Mercator tile |
| `{bbox3857}` | the tile in Web Mercator metres, `minx,miny,maxx,maxy` |
| `{bbox3006}` | the box round the tile in SWEREF 99 TM, easting first (WMS 1.1.1 `SRS=EPSG:3006`) |
| `{bbox3006ne}` | the same, northing first (WMS 1.3.0 `CRS=EPSG:3006`) |
| `{bbox4326}` | `minlon,minlat,maxlon,maxlat` |
| `{key}` | the password or API key, for services that take it in the address |

The same services can be the plan's underlay: [Underlay ▸ From map](#underlay-from-a-map).

SWEREF 99 TM's grid is turned a degree or three from Web Mercator's in Sweden, so pictures asked in EPSG:3006 meet less
neatly at the tile edges than ones asked in EPSG:3857. Lantmäteriet's own terms apply to what the account may show.

## Underlay from a map (#693)

Plan view ▸ Underlay image ▸ **From map…**, on a building's ground floor, puts the plot and 10 m round it under the
plan as a traced-over picture, already scaled, turned and placed, and locked. It needs House ▸ Place on map (`site.geo`).

- The zoom is the finest whose pixels are at least 0.1 m on the ground (at most zoom 19; about 0.15 m in southern
  Sweden), coarser when more than 64 tiles would be needed. The tiles are fetched by the browser (Lantmäteriet's through
  the dev server, as above), four at a time, and stitched in a canvas.
- Metres a pixel come from the zoom and the latitude. The picture is stretched a fraction of a percent vertically so
  that it matches the plan's local frame (core/geo.ts, metres per degree of the ellipsoid) and one `width` places every
  pixel; north on the picture is turned to north on the plan (`rot` = `north_deg`, counter-clockwise like every
  underlay turn), and `site.geo`'s anchor lies on its latitude and longitude.
- The note per service is the same one Render's map shows, and is remembered the same way (in this browser).
- The credit is kept with the underlay (`credit`) and drawn in the picture's bottom right corner.

| Ground | Stored | Credit |
| --- | --- | --- |
| OpenStreetMap | beside the house, `references/map-openstreetmap.png` (`assets/references/` in a project folder) | © OpenStreetMap contributors |
| Esri World Imagery | **never**: Esri's terms do not allow a stored copy of its imagery, so the underlay keeps only the address `map:esri/<z>/<x0>/<y0>/<x1>/<y1>` and fetches the tiles again when the house is shown (after the note, in a browser that has not answered it). Not copied by Save As or project archives. | Powered by Esri · Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community |
| Lantmäteriet orthophoto | beside the house, `references/map-lantmateriet.jpg`; your account's terms apply | © Lantmäteriet |

Code: `src/app/underlay-map.ts` (fetching, stitching, the entry) and `src/app/underlay-map-logic.ts` (the maths).
