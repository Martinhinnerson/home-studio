// Inside Home Assistant (?host=ha) the app is served as plain files: there is no development server behind
// api/features or api/examples, so it does not ask (#577).
export const inHomeAssistant = (): boolean => typeof location !== 'undefined' && new URLSearchParams(location.search).get('host') === 'ha';

/** Home Assistant's panel (src/ha/panel-host.ts, #813) says here what it can do with the files a person adds. */
export interface HostFiles {
  /** Asked before a picture or model is picked; false: the person does not want to go on. */
  mayAdd(): Promise<boolean>;
  /** They go to Home Assistant with Save. */
  sent: boolean;
  /** A publish is under way: it names the draft as it was saved last. */
  publishing?: boolean;
}
const hostFiles = (): HostFiles | undefined => (globalThis as { studio?: { files?: HostFiles } }).studio?.files;
export const hostPublishes = (): boolean => !!hostFiles()?.publishing;
export const filesGoWithSave = (): boolean => !!hostFiles()?.sent;
/** Go on with adding a file; at once, but where the host asks first. */
export async function mayAddFiles(): Promise<boolean> { return await hostFiles()?.mayAdd() ?? true; }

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
