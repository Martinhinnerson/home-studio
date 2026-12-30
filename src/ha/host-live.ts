// What the dashboard card and Studio's panel in Home Assistant share with Studio (#983): one module built from this
// repository's own source by `bun run release:viewer`, next to house-viewer.js, and vendored by ha-home-studio's
// card/vendor.py as vendor/house-live.js. So neither has a copy of the checks of its own. No DOM, no three.js, no words.
// docs/viewer-contract.md ("house-live.js") says what is in it. Names may only be added; taking one away raises liveApi.

export const liveApi = 1;

// the panel: states and services
export { createStateWatch, serviceAllowed } from './panel-live.ts';
export { CONTROL_SERVICES } from './client.ts';
// what the published house says, and its rooms' scenes
export { ACTING_MESSAGES, hassScenes, houseOfTwin, sceneRefusal } from './host-house.ts';
// robots that are asked for something (#958): not in CONTROL_SERVICES and refused by serviceAllowed; by hostRobotRefusal only
export { hostRobotRefusal, ROBOT_SERVICES, MAX_CLEAN_AREAS, robotAsks, robotCan, robotFacts, robotHouseOfTwin, robotMoves, robotStops } from './robot-control.ts';
// a lamp
export { checkedData, LIGHT_DATA, lightOffers, lightRefusal } from './light-control.ts';
export { hueSat, rgbOf } from '../core/light-colour.ts';
export { mayFlash } from '../viewer/lamp-light.ts';
// energy and prices
export { energyEntities, sourcesFromPrefs, sourcesInHouse } from '../core/energy-model.ts';
export { withHouseConsumers } from '../core/energy-picture.ts';
export { priceSensor, pricesOf, shownEnergy } from '../core/energy-shown.ts';
// robots: the services that only answer, and where they have been
export { createHostReads } from './host-reads.ts';
export { createPanelReads } from './panel-reads.ts';
export { placesFrom, placesMessage } from './places.ts';
