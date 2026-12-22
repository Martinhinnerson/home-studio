# Hillside House

A fictional two-level house on a 39 × 31 m plot that rises from the south meadow to a north bank. The upper entrance is at 0 m, and the south-facing walk-out doors of the garden studio are at −2.70 m. Each terrace sits 3 cm below its door threshold. A stair joins the floors, and a ramp from the west drops 1.23 m to a level landing that meets the lower terrace at −2.73 m.

The terrain uses four corner heights, two contours and four spot heights. Three closed flat pads form the entry terrace, walk-out terrace and orchard bench. Terrain heights and ramp levels are relative to the site grade of −1.35 m. The terrace surfaces reference their adjoining floors. The terrain pads under the terraces are 4 cm below the paving, at −0.07 m and −2.77 m, to keep the grass clear of the walking surfaces. The garden includes a gravel path, planted bed, low wall, two trees and a pond.

Run `bun run dev` and open [Hillside House in Site view](http://localhost:5173/?example=hillside-house&view=site) on the port shown by the server, or open `house.yaml` directly in the editor.

From the repository root, validate, build and render the Site plan without a browser.

```sh
bun run check examples/hillside-house/house.yaml --strict
bun run build examples/hillside-house/house.yaml --strict --out /tmp/hillside-build
bun src/cli/main.ts preview examples/hillside-house/house.yaml --view plan --floor site --out /tmp/hillside-site.png
```

The example uses the standard terrain and garden fields and requires no external models or Home Assistant connection. Terrain contours, relief shading and garden features that follow the terrain depend on the terrain rendering features available in your checkout.
