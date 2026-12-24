// A small house for the files that make Home Assistant sensors (#490): a room, windows, a terrace, a location.
export const sensorHouse = ({ geo = true, context = false, entities = `ha_entities:
  room: [area, volume, open_windows]
  house: [floor_area]
  sun: [windows, terraces]
` } = {}) => `house: Sensor fixture
site:
  ground: false
${geo ? '  geo: {lat: 59.3, lon: 18.1}\n' : ''}${context ? '  context: neighbours.geojson\n' : ''}  features:
    - {type: terrace, id: deck, name: Deck, points: [[1, -6], [5, -6], [5, -2], [1, -2]], height: 0.2}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, id: south, offset: 1, width: 1, sill: 0.9, head: 2.1, entity: binary_sensor.south_window}]}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true, openings: [{type: window, id: north, offset: 3.5, width: 1, sill: 0.9, head: 2.1}]}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 5]], floor: wood_floor}
${entities}`;
