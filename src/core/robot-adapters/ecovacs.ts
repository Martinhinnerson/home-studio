// Ecovacs vacuums through Home Assistant's own integration (#955): the answer of ecovacs.raw_get_positions, asked by
// src/ha/response-poll.ts. Home Assistant passes on what the robot said, and its library shows how that looks. Read
// 2026-12-29 (deebot-client):
//   passed on  https://github.com/home-assistant/core/blob/dev/homeassistant/components/ecovacs/vacuum.py
//              (async_raw_get_positions), and Device.execute_command in deebot_client/device.py
//   JSON       https://github.com/DeebotUniverse/client.py/blob/dev/deebot_client/commands/json/pos.py, and in its tests
//              (tests/helpers, get_request_json) the whole: {ret: 'ok', resp: {body: {code: 0, data: {deebotPos: {x, y, a,
//              invalid}, chargePos: the same or a list of them}}}}
//   XML        .../deebot_client/messages/xml/pos.py, older models: resp is "<ctl ret='ok' t='p' p='77,-5' a='-3' valid='1'/>",
//              without the dock
//   y          goes up on the map (src/map/mod.rs calc_point turns it over for the picture)
// Not confirmed, and so not used or said: the unit (a pixel of its map is 50 of them, so millimetres are likely) and from
// where `a` is counted; the way it drove turns the robot instead.
import { isNum, pointOf } from './vacuum-map.ts';
import type { P2 } from '../spec.ts';
import type { VacuumPlace } from './position-watch.ts';

const place = (v: unknown): P2 | undefined => {
  for (const p of Array.isArray(v) ? v : [v]) { const at = pointOf(p); if (at && ((p as any).invalid ?? 0) === 0) return at; }
  return undefined;
};
/** An attribute of the one element there is; nothing is run or looked up in it. */
const attribute = (xml: string, name: string): string | undefined => new RegExp(`\\s${name}=(?:'([^'<>]*)'|"([^"<>]*)")`).exec(xml)?.slice(1).find((x) => x !== undefined);

function fromXml(xml: string): VacuumPlace {
  if (xml.length > 2000 || !/^\s*<ctl\s/.test(xml) || attribute(xml, 'ret') !== 'ok' || attribute(xml, 't') !== 'p' || (attribute(xml, 'valid') ?? '1') !== '1') return {};
  const m = /^(-?\d+),(-?\d+)$/.exec(attribute(xml, 'p') ?? '');
  return m ? { at: [Number(m[1]), Number(m[2])] } : {};
}

export function ecovacsPlace(answer: unknown): VacuumPlace {
  const a = answer as { ret?: unknown; resp?: any } | null;
  if (!a || typeof a !== 'object' || (a.ret ?? 'ok') !== 'ok') return {};
  if (typeof a.resp === 'string') return fromXml(a.resp);
  const body = a.resp?.body;
  if (!body || typeof body !== 'object' || (isNum(body.code) && body.code !== 0)) return {};
  const at = place(body.data?.deebotPos), dock = place(body.data?.chargePos);
  return { ...(at && { at }), ...(dock && { dock }) };
}
