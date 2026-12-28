// Inside Home Assistant (?host=ha) the app is served as plain files: there is no development server behind
// api/features or api/examples, so it does not ask (#577).
export const inHomeAssistant = (): boolean => typeof location !== 'undefined' && new URLSearchParams(location.search).get('host') === 'ha';

/** While a page opens some fifteen panels ask what the server offers: one request answers those that ask together (#787). */
const TOGETHER_MS = 5000;
let answer: { at: number; got: Promise<Response> } | null = null;

/** Ask anew next time: the server may have been started again (#803). */
export const forgetFeatures = (): void => { answer = null; };

/** What the server offers, as a response: in Home Assistant a local "not found", without a request. */
export function fetchFeatures(init?: RequestInit): Promise<Response> {
  if (inHomeAssistant()) return Promise.resolve(new Response(null, { status: 404 }));
  if (init) return fetch('api/features', init);      // with a time limit of its own
  if (!answer || Date.now() - answer.at > TOGETHER_MS) {
    const mine = answer = { at: Date.now(), got: fetch('api/features') };
    const drop = () => { if (answer === mine) answer = null; };      // only a good answer is shared
    mine.got.then((r) => { if (!r.ok) drop(); }, drop);
  }
  return answer.got.then((r) => r.clone());
}
