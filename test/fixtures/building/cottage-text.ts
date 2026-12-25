// Shared by building-move.test.ts (#601) and building-frame.test.ts (#603).
/** A house and a two-storey cottage beside it with most things a building can hold. */
export const COTTAGE = `house: Plot
# the plot
site:
  plot: [-30, -20, 40, 30]
materials: {boards: {color: "#c8a24a"}}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: hall, rects: [[0.15, 0.15, 7.85, 5.85]]}
  - id: cottage
    name: Cottage
    building: Cottage
    z: 0
    height: 2.4
    facade: boards
    walls:
      # the long south wall
      - {from: [12, 1], to: [19, 1], outer: true, id: w-south, confirmed: all, finish: {n: "#eeeeee", s: [{material: boards, z: [0, 1], offset: 1, width: 2}]}, openings: [{type: door, offset: 0.625, width: 0.9, id: o-door, name: Front door, confirmed: [width, offset]}, {type: window, offset: 3, width: 1.2, entity: binary_sensor.cottage_window}]}
      - {from: [19, 1], to: [19, 5], outer: true, openings: [{type: door, offset: 1.5, width: 0.9}]}
      - [19, 5, 12, 5]
      - {from: [12, 5], to: [12, 1], outer: true, electrical: [{id: s1, type: switch, offset: 0.5, height: 1.1, side: left}]}
      - {from: [14, 1], to: [15.5, 5]}
    rooms:
      - {key: kitchen, name: Cottage kitchen, rects: [[12.15, 1.15, 14, 4.85]], area: kitchen, floor: concrete}
      - key: parlour
        points: [[14.2, 1.15], [18.85, 1.15], [18.85, 4.85], [15.6, 4.85]]
    stairs:
      - {rect: [17.6, 2, 18.6, 4.6], steps: 12}
    voids: [{rect: [12.3, 4, 13, 4.7], kind: hatch}]
    blocks:
      - {rect: [16, 4.2, 16.8, 4.8], height: 2.4, cuts: [{side: s, at: [0.1, 0.5], size: [0.4, 0.4], depth: 0.1}, {side: top, at: [0.1, 0.2], size: [0.3, 0.1], depth: 0.2}, {side: 1, at: [0.1, 1], size: [0.2, 0.2], depth: 0.1}]}
    balconies: [{rect: [13, 0, 15, 1], against: n}]
    furniture:
      - {type: sofa, at: [16, 2], size: [2, 0.9], rot: 30, id: cottage-sofa, confirmed: [position, rot]}
      - {type: table, at: [13, 3]}
      - {type: rug, rect: [15, 2, 17.5, 3.2]}
    lamps:
      - {entity: light.cottage_porch, kind: wall, at: [13.5, 0.9]}
      - {entity: light.cottage_spots, kind: spots, points: [[13, 2], [13, 4]]}
    devices:
      - {type: box, kind: camera, size: [0.1, 0.1, 0.1], at: [12.3, 1.3], z: 2.1, facing: 45}
    motion: [{room: parlour, at: [18.5, 4.5], entity: binary_sensor.cottage_motion, facing: 200}]
    ceiling: {knee: 1, slope: 0.8, across: y, from: 1, to: 5, flat: [[13, 2, 14, 3]]}
    buildup_zones: [{rect: [12.15, 1.15, 13, 2], buildup: [{name: Tiles, thickness: 0.02}]}]
    dimensions:
      hide: ["ext:s", "room:kitchen:w"]
      adjust: {"ext:n": {offset: 0.4}, "room:parlour:w": {at: 3, offset: 0.2}}
      chains: [{key: mine, points: [[12, 3], [19, 3]], offset: 0.3}]
      linked: [{id: d1, a: {room: kitchen, side: w}, b: {room: kitchen, side: e}}]
    plan_dimensions: [{a: [12, 1], b: [19, 1], offset: -0.6}]
  - id: cottage_up
    building: Cottage
    z: 2.6
    height: 1.2
    walls:
      - {from: [12, 1], to: [19, 1], outer: true}
      - {from: [19, 1], to: [19, 5], outer: true}
      - {from: [19, 5], to: [12, 5], outer: true}
      - {from: [12, 5], to: [12, 1], outer: true}
    rooms:
      - {key: loft, rects: [[12.15, 1.15, 18.85, 4.85]]}
  - id: roof
    kind: roof
    roofs:
      - {name: Main, type: gable}
      - name: Cottage roof
        floor: cottage_up
        type: gable
        pitch: 40
        overhang: {eaves: 0.3, gables: 0.2}
        chimney: {at: [14, 3], size: [0.5, 0.8]}
        dormers: [{type: gable, side: s, at: 16, width: 1.4, setback: 0.3, eave: 2.05, window: false}]
        windows: [{side: n, at: 14, up: 0.6}]
      - {name: Porch, floor: cottage, type: shed, rect: [12, -0.5, 15, 1], against: [n], posts: true}
constraints:
  - {id: c1, kind: centre, opening: o-door, on: room-side, room: kitchen, side: s}
`;
