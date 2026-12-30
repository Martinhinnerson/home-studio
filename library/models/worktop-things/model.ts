import { piece, soft, turned, leaning } from '../../../tools/library/parts.ts';

// what stands on a kitchen worktop against the tiles: a coffee maker, a kettle, two boards leant on the wall and a jar
export const { meta, defaults, build } = piece({
  id: 'worktop-things', name: 'Things on a worktop', sv: 'Saker på bänken', category: 'Kitchen', words: 'coffee maker kettle chopping boards jar counter kaffebryggare vattenkokare skärbräda burk köksbänk', type: 'box', plan: 'model', z: 0.91,
  paint: { soft: 'white', dark: 'black', frame: 'oak', glass: 'glass', metal: 'steel' } },
  (m, p) => {
    // the coffee maker: foot, tower at the back, top and a glass jug
    soft(m, -0.52, -0.16, 0, -0.32, 0.06, 0.03, 0.01, p.dark);
    soft(m, -0.515, -0.155, 0.025, -0.325, -0.06, 0.34, 0.015, p.dark);
    soft(m, -0.522, -0.162, 0.3, -0.318, 0.045, 0.36, 0.015, p.dark);
    turned(m, -0.42, -0.005, [[0.055, 0.03], [0.065, 0.1], [0.05, 0.16], [0.03, 0.17]], p.glass, 16);
    // a kettle on its base
    turned(m, -0.12, 0, [[0.075, 0], [0.075, 0.015], [0.07, 0.02], [0.08, 0.12], [0.06, 0.2], [0.02, 0.215]], p.soft, 18);
    soft(m, -0.215, -0.012, 0.06, -0.19, 0.012, 0.2, 0.008, p.dark);
    // two boards leant on the wall behind
    leaning(m, 12, -0.17, 0, (t) => { soft(t, 0.05, -0.17, 0, 0.35, -0.15, 0.42, 0.008, p.frame); soft(t, 0.2, -0.145, 0, 0.42, -0.125, 0.3, 0.006, p.frame); });
    // a glass jar with a wooden lid
    turned(m, 0.48, 0.02, [[0.05, 0], [0.055, 0.01], [0.055, 0.15], [0.045, 0.16]], p.glass, 16);
    turned(m, 0.48, 0.02, [[0.05, 0.155], [0.05, 0.18], [0.01, 0.185]], p.frame, 16);
  });
