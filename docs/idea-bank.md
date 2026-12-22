# Home Studio idea bank

These ideas are deferred. The current focus is everyday editor usability, tool behaviour, and menus. Revisit this list when the owner wants to choose a feature.

| Idea | Scope | What it would do |
| --- | --- | --- |
| Pick through overlapping objects | Small | List the objects under the cursor by name and elevation. Hover to highlight a candidate. Escape preserves the current selection. |
| Find matching finishes | Small | Highlight where the selected paint or tile is used on the current floor and count its uses by room. Distinguish materials that share a colour. |
| Will the door open? | Medium | While moving furniture, show what blocks a door and where the swing first hits. Update when the hinge changes and ignore furniture above the swing. |
| Paint and flooring estimates | Medium | Measure net wall area after openings and calculate paint or flooring quantities from user-entered coverage and waste. Flag rooms with unresolved boundaries. |
| Measured wall elevations | Ambitious | Show a straight-on drawing of either wall face with openings, cabinets, devices, and dimensions. Support scaled export. **Owner favorite for later.** |
| Can it fit through? | Ambitious | Check whether a furniture footprint can travel and turn through doors and halls on a single floor. Show the route or the first obstruction. |

## New proposals for review

These are candidates beyond the [approved roadmap](product-roadmap.md). The earlier wall elevation idea is now A8. Overlap selection and finish matching are included in A6 and G1.

| Idea | Scope | First demonstration |
| --- | --- | --- |
| J1 · Copy this as an agent request | Small | Select three objects, mark a point on the plan and copy a compact request with revision, IDs, units and optional cropped drawing into an existing agent conversation. Preview the exact payload first. |
| J2 · Explain this position | Small | Click a cabinet and see which snap, wall offset, inherited height or constraint determines each coordinate. Jump to the controlling value. |
| J3 · Pin a promise to the house | Medium | Turn “keep this passage at least 90 cm wide” into a persistent check shared by human edits, agent proposals and the CLI. Highlight the first change that breaks it. |
| J4 · Practice a dashboard failure | Medium | Simulate a missing contact sensor, stale temperature or disconnected HA instance. Compare what the dashboard displays and save the scenario as a regression test. |
| J5 · Calibrated photo overlay | Large | Register a photo with known corners, match the virtual camera and scrub between the photograph and model. Mark discrepancies as review pins linked to the affected surfaces. |
| J6 · Follow a service route | Large | Trace a cable or pipe from endpoint to source through floors, show crossings in section and list inaccessible or unverified segments. Use documented connections and explicitly mark gaps. |
| J7 · Rehearse a day in a proposed layout | Ambitious | Compare two layouts using a user-defined sequence such as carrying groceries from the car to the pantry. Show walking distance, narrow turns, door conflicts and switches encountered. |
