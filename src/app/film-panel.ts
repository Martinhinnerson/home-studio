// The Film part of the Views panel (#404): play, pause and stop a tour of the saved views or a turntable round the
// house, and record either as a video. Each view's travel and pause times are set under its ⋯ actions.
import type { SavedView } from '../viewer/contract.ts';
import { clock, DEFAULT_HOLD, DEFAULT_TRAVEL, planTour, tooLong, tourAt, TURNTABLE_SECONDS, turntableAt, videoName, videoType } from './film-plan.ts';
import { download, record, type Recorder } from './film-record.ts';
import { borrowView, houseOrbit } from './film-stage.ts';
import type { ViewsHost } from './views-panel.ts';
import { t } from './i18n.ts';

type Kind = 'tour' | 'turntable';
const SIZES: Record<string, [number, number]> = { '720': [1280, 720], '1080': [1920, 1080] };
const NAMES: Record<Kind, string> = { tour: t('Tour'), turntable: t('Turntable') };
/** Keys that move the camera (main.ts): pressing one during a film hands the camera to the person. */
const CAMERA_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e', '+', '-', '=', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'home', 'f']);

const supportedType = () => {
  if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) return null;
  return videoType((t) => MediaRecorder.isTypeSupported(t));
};

/** The number inputs for a view's times. `save` gets null for an empty box (the usual time). */
export function timingFields(view: SavedView, first: boolean, save: (key: 'travel' | 'hold', value: number | null) => void): HTMLElement {
  const box = document.createElement('div');
  box.className = 'film-times';
  const field = (key: 'travel' | 'hold', text: string, usual: number, hint: string) => {
    const label = document.createElement('label'), input = document.createElement('input');
    input.type = 'number'; input.min = '0'; input.max = '60'; input.step = '0.5'; input.inputMode = 'decimal';
    input.id = `vw-${key}-${view.id}`;
    input.placeholder = String(usual);
    input.value = view[key] === undefined ? '' : String(view[key]);
    input.title = hint;
    input.onchange = () => save(key, input.value === '' ? null : Math.min(60, Math.max(0, Number(input.value))));
    label.append(text, input, 's');
    box.append(label);
  };
  if (!first) field('travel', t('Fly here'), DEFAULT_TRAVEL, t('Seconds to fly here from the view before; 0 cuts. A change of floor always cuts.'));
  field('hold', t('Pause'), DEFAULT_HOLD, t('Seconds to stay on this view'));
  return box;
}

export function initFilm(host: ViewsHost, menu: HTMLElement, views: () => SavedView[]) {
  const { ed, vp } = host;
  const section = document.createElement('div');
  section.className = 'film';
  section.setAttribute('role', 'group');
  section.setAttribute('aria-label', t('Film'));
  const icon = (d: string) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  section.innerHTML = `<span class="head">${t('Film')}</span>
    <div class="film-start">
      <button type="button" id="film-play">${icon('<path d="M7 5l12 7-12 7z"/>')}${t('Play tour')}</button>
      <button type="button" id="film-turn">${icon('<path d="M20 12a8 8 0 1 1-2.4-5.7M18 3v4h-4"/>')}${t('Turntable')}</button>
    </div>
    <div class="film-transport" hidden>
      <p><strong class="film-what"></strong><span class="film-clock" role="timer"></span></p>
      <progress max="1" value="0" aria-label="${t('Film progress')}"></progress>
      <button type="button" id="film-pause">${t('Pause|button')}</button>
      <button type="button" id="film-stop">${t('Stop')}</button>
    </div>
    <p class="film-note muted" role="status"></p>
    <div class="film-save">
      <select id="film-kind" aria-label="${t('What to record')}"><option value="tour">${t('Tour')}</option><option value="turntable">${t('Turntable')}</option></select>
      <select id="film-size" aria-label="${t('Video size')}"><option value="720">720p</option><option value="1080">1080p</option></select>
      <button type="button" id="film-record">${icon('<circle cx="12" cy="12" r="6" fill="currentColor"/>')}${t('Record video')}</button>
    </div>`;
  const q = <T extends HTMLElement = HTMLButtonElement>(s: string) => section.querySelector<T>(s)!;
  const playButton = q('#film-play'), turnButton = q('#film-turn'), pauseButton = q('#film-pause'), stopButton = q('#film-stop');
  const kindSelect = q<HTMLSelectElement>('#film-kind'), sizeSelect = q<HTMLSelectElement>('#film-size'), recordButton = q('#film-record');
  const note = q('.film-note'), transport = q('.film-transport'), bar = q<HTMLProgressElement>('progress');
  let chosen: Kind | null = null;                       // what the person picked to record
  let running: { end(keep?: boolean): void } | null = null;
  let recorder: Recorder | null = null;

  const length = (kind: Kind) => (kind === 'turntable' ? TURNTABLE_SECONDS : planTour(views().map((v) => ({ ...v }))).duration);
  const recordKind = (): Kind => (views().length < 2 ? 'turntable' : chosen ?? 'tour');

  function refresh(): void {
    const tour = views().length >= 2, type = supportedType(), kind = recordKind();
    playButton.disabled = !tour || !ed.ready;
    turnButton.disabled = !ed.ready;
    kindSelect.value = kind;
    kindSelect.options[0]!.disabled = !tour;
    const seconds = length(kind), long = tooLong(seconds);
    recordButton.disabled = !type || !!long || !ed.ready || !!recorder;
    sizeSelect.disabled = kindSelect.disabled = !type;
    note.textContent = !type ? t('This browser cannot record video. Play still works.')
      : long || [t('{kind} {length} · {format}, no sound.', { kind: NAMES[kind], length: clock(seconds), format: type.startsWith('video/mp4') ? 'MP4' : 'WebM' }),
        tour ? '' : t('Save two views to make a tour.'),
        kind === 'tour' && views().some((v) => v.camera.ortho !== undefined) ? t('Plan views are filmed from above.') : ''].filter(Boolean).join(' ');
    note.classList.toggle('film-warn', !!type && !!long);
  }

  /** What the film shows at `t` seconds, on a borrowed view of the given aspect. */
  function director(kind: Kind, aspect: number) {
    const list = views();
    const plan = planTour(list.map((v) => ({ ...v })));
    const stage = borrowView(host);
    const orbit = kind === 'turntable' ? houseOrbit(host, stage.start, aspect) : null;
    const frame = (t: number) => {
      if (orbit) return stage.show(turntableAt(orbit, t / TURNTABLE_SECONDS), { floor: 'all' });
      const at = tourAt(plan, t);
      stage.show(at.camera, list[at.shot]!);
    };
    return { stage, frame, seconds: orbit ? TURNTABLE_SECONDS : plan.duration };
  }

  function playing(on: boolean): void {
    menu.classList.toggle('film-playing', on);
    transport.hidden = !on;
  }

  function play(kind: Kind): void {
    if (running || recorder || !ed.ready) return;
    const back = kind === 'tour' ? playButton : turnButton;
    const { stage, frame, seconds } = director(kind, vp.el.clientWidth / Math.max(1, vp.el.clientHeight));
    let time = 0, last = performance.now(), paused = false, request = 0;
    const draw = () => {
      frame(time);
      bar.value = seconds ? time / seconds : 1;
      q('.film-clock').textContent = `${clock(time)} / ${clock(seconds)}`;
    };
    const tick = () => {
      const now = performance.now();
      if (!paused) { time = Math.min(seconds, time + Math.min(0.25, (now - last) / 1000)); draw(); }
      last = now;
      if (time >= seconds) return end();
      request = requestAnimationFrame(tick);
    };
    const pause = () => {
      paused = !paused;
      pauseButton.textContent = paused ? t('Resume') : t('Pause|button');
    };
    // Anything the person does outside the transport ends the film. Moving the camera (a press or the wheel on
    // the view, a camera key) keeps it where they take it; everything else puts it back first.
    const press = (e: Event) => {
      const at = e.target as Node;
      if (e.type === 'wheel' && at !== vp.renderer.domElement) return;
      if (!transport.contains(at)) end(at === vp.renderer.domElement);
    };
    const key = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === 'escape') { e.preventDefault(); e.stopImmediatePropagation(); return end(); }
      if (k === 'tab' || k === 'shift' || ((k === 'enter' || k === ' ') && transport.contains(e.target as Node))) return;
      end(CAMERA_KEYS.has(k) && !e.ctrlKey && !e.metaKey);
    };
    function end(keep = false): void {
      if (!running) return;
      running = null;
      cancelAnimationFrame(request);
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('wheel', press, true);
      window.removeEventListener('keydown', key, true);
      const focused = transport.contains(document.activeElement);
      playing(false);
      if (keep) stage.keep(); else stage.restore();
      if (focused) back.focus();
    }
    running = { end };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('wheel', press, { capture: true, passive: true });
    window.addEventListener('keydown', key, true);
    q('.film-what').textContent = NAMES[kind];
    pauseButton.textContent = t('Pause|button');
    pauseButton.onclick = pause;
    stopButton.onclick = () => end();
    playing(true);
    draw();
    pauseButton.focus({ preventScroll: true });
    request = requestAnimationFrame(tick);
  }

  async function save(): Promise<void> {
    const type = supportedType();
    if (running || recorder || !type || !ed.ready) return;
    const kind = recordKind(), size = SIZES[sizeSelect.value]!;
    if (tooLong(length(kind))) return refresh();
    const { stage, frame, seconds } = director(kind, size[0] / size[1]);
    let message = '';
    try {
      recorder = record({ vp, type, size, seconds, frame });
      const blob = await recorder.done;
      if (blob) {
        const name = videoName(String(ed.raw.house ?? 'house'), kind, type);
        download(blob, name);
        message = t('Saved {name} ({n} MB).', { name, n: (blob.size / 1e6).toFixed(1) });
      } else message = t('Recording cancelled.');
    } catch (e) {
      message = t('Could not record: {n}', { n: (e as Error).message });
    } finally {
      recorder = null;
      stage.restore();
      refresh();
      if (message) { ed.toast(message); note.textContent = message; }
      recordButton.focus({ preventScroll: true });
    }
  }

  playButton.onclick = () => play('tour');
  turnButton.onclick = () => play('turntable');
  kindSelect.onchange = () => { chosen = kindSelect.value as Kind; refresh(); };
  sizeSelect.onchange = refresh;
  recordButton.onclick = () => void save();

  return {
    section,
    refresh,
    /** A video is being recorded: its own box handles Escape and presses. */
    get recording() { return !!recorder; },
    /** The film or recording ends and the view comes back (the panel closes, the house changes). */
    stop(): void { running?.end(); recorder?.cancel(); },
  };
}
