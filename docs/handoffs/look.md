# look (#52, claude-look)

Done: src/app/look.ts holds the card's look; viewport.ts calls createLook / look.setMode / look.fit / look.sync (5 small hooks) and uses LOOK.fov.
- ACES, exposure 1, sRGB, PCFSoft shadows, RoomEnvironment PMREM(0.04) at 0.18, hemisphere (0.9,0.93,1)/0x8a8478, sun (1,.98,.95) 2048 bias -.0005 normalBias .03 near 1 far 80, fill 0xdfe8ff 0.9, fov 25, sky gradient #8fbfe6 -> #d9e9f5.
- Retuned against the card preview: sun 2.2 (card 3) and hemisphere 0.8 (card 0.85): at the card's clear-day values the cream walls and floors clipped; the card's own screenshots are partly cloudy.
- Plan: setMode('plan') = no tone mapping, no shadows/env, old flat lights (1.85/1.45) and #e9e9e4. Overlay materials get toneMapped=false in sync().
- Sun follows the orbit target; shadow box ±16..40 m from the house size (fit() in applyRoots).
- Outside camera offsets scaled by tan(22.5°)/tan(12.5°) for the 25° fov. Floor framing already derived distance from fov.
- Not done: shadowMap.autoUpdate=false (renders on demand, cost is small); GTAO (#56).
- Browser tests and unit tests needed no expectation changes.
- To check: materials tuned for no tone mapping (colours look lighter/less saturated: pale floors, white walls); claude-materials owns materials.ts.
Images: scratchpad/look/{before,after,side,card-vs-editor}-*.png; scripts shoot.ts, card.ts.
