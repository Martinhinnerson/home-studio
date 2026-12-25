// Inside Home Assistant (?host=ha) the app is served as plain files: there is no development server behind
// api/features or api/examples, so it does not ask (#577).
export const inHomeAssistant = (): boolean => typeof location !== 'undefined' && new URLSearchParams(location.search).get('host') === 'ha';

/** What the server offers, as a response: in Home Assistant a local "not found", without a request. */
export const fetchFeatures = (init?: RequestInit): Promise<Response> =>
  inHomeAssistant() ? Promise.resolve(new Response(null, { status: 404 })) : fetch('api/features', init);
