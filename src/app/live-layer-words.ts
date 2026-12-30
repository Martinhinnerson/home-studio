// The live layers of #970 in Studio's Live: their buttons, and the words the viewer writes for them, which it looks up
// in the same dictionaries (i18n.ts addWords). Only Live imports this file.
import type { TwinLayer } from '../viewer/contract.ts';
import { msg, t } from './i18n.ts';

/** Buttons that are there only for a house that has something for them: id, name, what it shows. */
export const liveLayerButtons = (): [TwinLayer, string, string][] => [
  ['air_quality', t('Air quality'), t('Rooms coloured by their own sensors of CO₂, PM2.5, VOC and humidity, with value and time')],
  ['security', t('Security'), t('Doors, windows and locks, and a line round the house for the alarm. It only shows')],
  ['water', t('Water'), t('Leak sensors, taps and valves, and how much water flows. It only shows')],
  ['occupancy', t('Occupancy'), t('Rooms where a sensor sees somebody now, and for how long')],
];

// layers.ts, live-layers.ts
msg('Air quality'); msg('unavailable'); msg('unknown'); msg('old reading'); msg('no unit'); msg('not rated');
// air-quality.ts
msg('CO₂'); msg('PM2.5'); msg('VOC'); msg('Humidity'); msg('Good'); msg('Elevated'); msg('Poor'); msg('Dry'); msg('Damp');
msg('good up to {a}, poor above {b} {unit}'); msg('good from {a} to {b} {unit}'); msg('A value whose unit has no known limits is shown, not rated.');
msg('A room is coloured by its own sensors only. Rooms without one stay plain.');
// security.ts
msg('Security'); msg('open'); msg('closed'); msg('locked'); msg('unlocked'); msg('the lock is turning'); msg('the lock is jammed'); msg('open, but the lock says locked');
msg('lock unavailable'); msg('lock unknown'); msg('lock old reading');
msg('Alarm'); msg('Alarm off'); msg('Alarm on, at home'); msg('Alarm on, away'); msg('Alarm on, night'); msg('Alarm on, on holiday'); msg('Alarm on, with parts left out');
msg('Alarm is being turned on'); msg('Alarm is being turned off'); msg('Alarm waits for its code'); msg('The alarm has gone off');
msg('Closed or locked'); msg('Open or unlocked'); msg('{n} open'); msg('{n} unlocked'); msg('Contradicts itself, jammed or gone off'); msg('Not known');
msg('This only shows. Nothing is locked or turned on or off here.'); msg('Doors and windows without a contact or a lock are not shown.'); msg('The line round the house shows the alarm.');
// water.ts
msg('Water'); msg('Wet!'); msg('dry'); msg('water runs'); msg('off'); msg('the valve is opening'); msg('the valve is closing'); msg('Main valve'); msg('Water flow');
msg('A leak sensor is wet'); msg('Water runs, or its valve is open'); msg('Off, closed or not known'); msg('This only shows. No valve is turned from here.'); msg('Dry');
// occupancy.ts
msg('Occupancy'); msg('Somebody is here'); msg('for {n} min'); msg('for {n} h'); msg('for {n} d'); msg('just now'); msg('A sensor sees somebody in the room now');
msg('A room without colour: its sensor sees nobody, or it has none. Who it is is not known.');
