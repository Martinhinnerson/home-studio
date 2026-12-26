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

## Neighbouring buildings and the property line from Lantmäteriet (#694)

Two commands use the same account file (`<config>/lantmateriet.json`, its `username` and `password`; the `url` there
is only the orthophoto's). They go on the network only when run, send the username and password only as HTTP Basic
authentication to Lantmäteriet, and never print them or pass on Lantmäteriet's error texts. Code:
`src/io/lantmateriet.ts` (what is asked and how the answers are read), `src/cli/geo-lm.ts` (asking),
`src/cli/geo.ts`. Tests run against a fake service on this computer (`test/geo-lm.test.ts`).

| Command | Product | Access point | Licence |
| --- | --- | --- | --- |
| `geo <house> fetch-context --source lantmateriet [--radius 150] [--write]` | Byggnad Direkt v3 (REST) | `https://api.lantmateriet.se/distribution/produkter/byggnad/v3` | CC BY 4.0, © Lantmäteriet |
| `geo <house> fetch-boundary [--collection ID] [--write]` | Fastighetsindelning Direkt (OGC API Features) | `https://api.lantmateriet.se/ogc-features/v1/fastighetsindelning` | CC BY 4.0, © Lantmäteriet |

**Getting access.** Both products are high-value datasets (EU Open Data Directive): free of charge, CC BY 4.0, with
Lantmäteriet's extra terms for free products that hold personal data. They are not open without an account: make a user
on [Geotorget](https://geotorget.lantmateriet.se), order *Byggnad Direkt* (and *Fastighetsindelning Direkt* for the
property line), and wait for Lantmäteriet's review of the order (*juridisk prövning*: the property register act and
GDPR). Then enter the Geotorget username and password under Render ▸ Surroundings ▸ Advanced ▸ Lantmäteriet, or in the
file. Without them the commands say this and ask nothing. A 403 means the account has no access to that product yet.

**Buildings.** `POST /referens/geometri` with a GeoJSON Point at the anchor in SWEREF 99 TM
(`urn:ogc:def:crs:EPSG::3006`, easting first) and `buffer` = the radius gives the building ids; `POST
/?includeData=basinformation,geometri&srid=3006` with up to 250 ids gives a FeatureCollection whose outlines are in
`properties.byggnadsdel[].byggnadsyta.yta`. They are converted to longitude and latitude with `src/io/crs.ts` and written
in the same GeoJSON shape as the OpenStreetMap path (`<house>.context.geojson`, with `attribution: "© Lantmäteriet"` and
`licence`), each with its purpose (`building: "Bostad: Småhus friliggande"`) and `lm_id`. Buildings whose middle lies on
the plot (the house itself, its sheds) are left out, as are deregistered ones. The service takes no area over
1 000 000 m², so the radius is at most 500 m. Byggnad Direkt has **no height or storeys**: the neighbours get the
viewer's 6 m default (a `height` or storey count in a later version would be read).

**Property line.** `GET /collections` names the service's collections; the one of property areas
(*registerenhetsområden*) is chosen by its id or title (not samfälligheter, fishing areas, boundary points), or given with
`--collection`. `GET /collections/{id}/items?bbox=…` asks a box of a few metres round the anchor in CRS84 (OGC API
Features' default); answers in SWEREF 99 TM metres are read too. The area that holds `site.geo`'s anchor is written as
`site.parcel` through the same steps as `import-parcel` (`importParcel`, `writeImportedParcel`, the certainty check):
through `site.registration` when its survey points name their system, else on `site.geo`'s plane; setbacks and
hand-moved corners stay unless `--replace`. A property in several parts gives the part under the anchor; holes are left
out with a warning. It is refused for a house file with building designs shown on it (`shown-mark.ts`). The lines are
not legally binding (Lantmäteriet says so of the product); a surveyed boundary is still the truth.

### What is verified (December 2026)

Verified from Lantmäteriet's public documentation, without asking their API:

- The two access points, their kind (REST; OAPIF), that both are free, CC BY 4.0, need an ordered and reviewed product
  on Geotorget, and the products' descriptions: Geotorget's product cards (*Byggnad Direkt*, product 540307;
  *Fastighetsindelning Direkt*, product 50700103).
- Byggnad Direkt v3 in full: paths, request bodies, `includeData`, `srid`, the 250-id and area limits, HTTP Basic or
  OAuth 2.0, the GeoJSON answer and that it has no height: the OpenAPI description `byggnad-3.0.3.yaml` and schema
  `byggnad-3.0.3.json` under `https://namespace.lantmateriet.se/distribution/produkter/byggnad/v3/`.
- That Lantmäteriet's HVD APIs take HTTP Basic (Geotorget username and password) for people and organisations, and
  OAuth 2.0 keys from the API portal for organisations: Lantmäteriet's HVD presentations (GIS-samverkan 2025-03-04,
  Kartdagarna 2026-03-11).

**Not verified**: Fastighetsindelning Direkt's technical description sits behind a Geotorget login, so its collection
ids, attribute names (the designation is read from any `…beteckning` property) and whether it answers in CRS84 by
default are taken from the OGC API Features standard, not from Lantmäteriet. If the collection is not found the command
lists the ones there are; pass `--collection`. Whether the coordinates in Byggnad Direkt's JSON are easting first is
taken from the request example in the OpenAPI description; northing-first pairs are recognised and turned. Nothing here
has been run against the real service. OAuth 2.0 (client credentials) is not supported: use the Geotorget username and
password.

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
