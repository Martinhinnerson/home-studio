// A small made-up house in two states (#935): a window becomes the doorway to an extension, an inner wall goes so that two
// rooms become one, and a shed in the garden goes. Used by test/part-states.test.ts and the browser suite.
export const PLANNED_HOUSE = `house: Two states
site:
  ground: false
  plot: [-4, -4, 16, 10]
  footprint: [0, 0, 8, 5]
  outdoor:
    - {id: old_shed, type: box, name: Old shed, at: [9.5, 3.5], size: [2, 2, 2.2]}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {id: w-south, from: [0, 0], to: [8, 0], outer: true, openings: [{id: o-front, type: door, offset: 1, name: Front door}]}
      - {id: w-east, from: [8, 0], to: [8, 5], outer: true, openings: [{id: o-old, type: window, offset: 1.5, width: 1.4}, {id: o-new, type: door, offset: 1.6, width: 1, name: Garden room door}]}
      - {id: w-north, from: [8, 5], to: [0, 5], outer: true}
      - {id: w-west, from: [0, 5], to: [0, 0], outer: true, openings: [{id: o-west, type: window, offset: 1}]}
      - {id: w-inner, from: [4, 0], to: [4, 5], openings: [{id: o-inner, type: door, offset: 2, name: Inner door}]}
      - {id: w-x1, from: [8, 1], to: [12, 1], outer: true}
      - {id: w-x2, from: [12, 1], to: [12, 4], outer: true, openings: [{id: o-x, type: window, offset: 1}]}
      - {id: w-x3, from: [12, 4], to: [8, 4], outer: true}
    rooms:
      - {key: kitchen, id: r-kitchen, name: Kitchen, rects: [[0, 0, 4, 5]]}
      - {key: living, id: r-living, name: Living room, rects: [[4, 0, 8, 5]]}
      - {key: open, id: r-open, name: Open kitchen, rects: [[0, 0, 8, 5]]}
      - {key: garden, id: r-garden, name: Garden room, rects: [[8, 1, 12, 4]]}
    furniture:
      - {id: sofa, type: box, name: Sofa, at: [6, 4], size: [2, 0.9, 0.8]}
      - {id: old_cupboard, type: box, name: Old cupboard, at: [4.4, 1], size: [0.5, 1, 2]}
      - {id: island, type: box, name: Island, at: [4, 1.2], size: [2, 0.9, 0.9]}
house_parts:
  - id: garden-room
    name: Garden room
    built: false
    members: [w-x1, w-x2, w-x3, r-garden, o-new, r-open, island]
    replaces: [o-old, w-inner, r-kitchen, r-living, old_cupboard, old_shed]
`;
