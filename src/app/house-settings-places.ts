// Where each section of a house is (#868), by the ids of SECTIONS (command-panels.ts): the House settings window's eight
// categories in order with their sections, and what is in Contents or Studies. A section named nowhere here is in the
// House tab. Search's places (command-places.ts), openSection and the window read this. No DOM.
import { msg } from './i18n.ts';

export const CATEGORIES = [
  { id: 'general', name: msg('General'), sections: ['rename-house', 'house-language', 'measured', 'files'] },
  { id: 'sizes', name: msg('Usual sizes'), sections: ['usual-sizes'] },
  { id: 'components', name: msg('Components and styles'), sections: ['components'] },
  { id: 'place', name: msg('Place on map'), sections: ['place-on-map', 'home-building', 'fetch-neighbours'] },
  { id: 'plot', name: msg('Plot and property line'), sections: ['plot-ground', 'plot:line'] },
  { id: 'ground', name: msg('Ground and foundation'), sections: ['plot:ground', 'foundation', 'sit-on-ground'] },
  { id: 'rules', name: msg('Rules and limits'), sections: ['design-rules', 'kept-rules', 'plot:limits'] },
  { id: 'ha', name: msg('Home Assistant'), sections: ['ha-links', 'missing', 'people'] },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]['id'];

/** The category a section is in; undefined when it is not in the window. */
export const categoryOf = (section: string): CategoryId | undefined => CATEGORIES.find((c) => (c.sections as readonly string[]).includes(section))?.id;

const ELSEWHERE = { contents: ['collections', 'circuits', 'inventory', 'ground-points'], studies: ['check-house', 'areas'] };

/** Where a section is: a category of the window, Contents or Studies; undefined when it is in the House tab. */
export const whereIs = (section: string): CategoryId | keyof typeof ELSEWHERE | undefined =>
  categoryOf(section) ?? (Object.keys(ELSEWHERE) as (keyof typeof ELSEWHERE)[]).find((k) => ELSEWHERE[k].includes(section));
