// The sensors Home Studio makes of the house itself (ha_entities: and published ha_sensors:, core/derived-entities.ts and
// core/sun-table.ts; ha-home-studio creates them). They are outputs of the model, so no thing in the house is linked to
// one: that would be a circle. Every picker, suggestion and automatic match asks here (#285). Pure.

/** The integration that makes them, and how each of its unique_ids starts. */
const PLATFORM = 'home_studio', UID = 'home_studio:';

export interface MaybeOwn {
  /** set when the entity was read from Home Assistant (trimEntities, buildSnapshot) */
  own?: boolean;
  platform?: string | null;
  unique_id?: string | null;
  /** the state's attributes, only looked at when the entity registry says nothing */
  attributes?: Record<string, unknown> | null;
}

/** Is this one of Home Studio's own sensors? By the entity registry (platform and unique_id), which a rename keeps.
 *  Without a registry entry (it could not be read), by the provenance the integration writes on the state. */
export function isOwnEntity(e: MaybeOwn): boolean {
  if (e.own) return true;
  if (e.platform || e.unique_id) return e.platform === PLATFORM && !!e.unique_id?.startsWith(UID);
  const a = e.attributes;
  if (!a || !('revision' in a)) return false;
  return ('published_version' in a && 'published_at' in a) || ('valid_until' in a && 'obstructions' in a);      // model values | sun
}
