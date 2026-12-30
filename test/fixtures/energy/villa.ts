/** A made-up house with panels on its roof, a battery, a fuse box and two measured consumers. */
export const villa = `house: Energy villa
site: {latitude: 59.3, longitude: 18.1, plot: [-6, -8, 16, 14]}
grid: {sensor: sensor.meter_power, at: [9.7, 1, 1.4], floor: ground}
energy:
  grid: {power: sensor.meter_power, price: sensor.price}
  solar:
    - {entity: sensor.south_power, roof: "Main.solar[0]", name: South roof}
    - {entity: sensor.north_power, roof: "Main.solar[1]", name: North roof}
  battery:
    - {power: sensor.battery_power, soc: sensor.battery_level, device: cell, name: Cell one}
floors:
  - id: ground
    name: Ground floor
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, openings: [{type: window, offset: 2, width: 1.6, sill: 0.8, height: 1.3}, {type: window, offset: 6, width: 1.6, sill: 0.8, height: 1.3}]}
      - {from: [10, 0], to: [10, 7], outer: true}
      - {from: [10, 7], to: [0, 7], outer: true, openings: [{type: door, offset: 4, width: 1}]}
      - {from: [0, 7], to: [0, 0], outer: true}
      - {from: [6, 0], to: [6, 7]}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 6, 7]], floor: wood_floor}
      - {key: utility, name: Utility room, rects: [[6, 0, 10, 7]], floor: floor_tiles}
    power:
      - {sensor: sensor.oven_power, label: Oven, kind: heat, at: [1.2, 6.4, 0.9]}
      - {sensor: sensor.washer_power, label: Washer, kind: appliance, at: [7, 6.4, 0.8]}
    devices:
      - {id: cell, kind: meter, type: box, name: Cell one, at: [6.4, 1.2], size: [0.2, 0.7, 1.1], z: 0.3, entity: sensor.battery_level}
  - id: roof
    name: Roof
    kind: roof
    roofs:
      - {name: Main, type: gable, rect: [0, 0, 10, 7], pitch: 35, overhang: 0.4, material: roof_tiles, solar: [{side: s, at: 5, rows: 2, columns: 6}, {side: n, at: 5, rows: 1, columns: 4}]}
`;
