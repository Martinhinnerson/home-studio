/** A made-up cabin with one gable roof and a group of panels on it that is bound to nothing. */
export const planHouse = `house: Energy fixture
site: {ground: false}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 5]]}
  - id: roof
    kind: roof
    roofs:
      - {name: Main, type: gable, rect: [0, 0, 8, 5], pitch: 35, solar: [{side: s, at: 2, rows: 1, columns: 2}]}
`;
