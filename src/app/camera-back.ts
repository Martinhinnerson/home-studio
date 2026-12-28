// Camera back and forward (#347): notes where the view comes to rest (after a jump, or a moment after a gesture)
// and goes back there. Nothing is noted while a tour plays, in Render or while a room is isolated: those have
// their own way back.
import { shortcutFor } from './shortcuts.ts';
import { CameraHistory, underLens, type Viewpoint } from './camera-history.ts';
import type { Editor } from './editor.ts';
import { cameraNow, moveCamera } from './views-camera.ts';

export const SETTLE_MS = 400;

export interface CameraBackHost {
  setView(mode: 'floor' | 'plan'): void;
  goTo(level: string): void;
  rendering(): boolean;
}

export function mountCameraBack(ed: Editor, back: HTMLButtonElement, forward: HTMLButtonElement, host: CameraBackHost) {
  const vp = ed.vp, history = new CameraHistory(), pointers = new Set<number>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let seen = '', session = ed.session, going = false;

  const paused = () => !ed.house || !!vp.filming || host.rendering() || !!ed.states.room;
  const level = () => (vp.site ? 'site' : vp.roof ? `roof:${vp.roofBuilding ?? ''}` : vp.floors[vp.floor]?.id ?? '');
  const now = (): Viewpoint => ({ mode: vp.mode, level: level(), camera: cameraNow(vp), lens: vp.lens });
  const buttons = () => {
    back.hidden = paused() || !history.back;
    forward.hidden = paused() || !history.forward;
  };
  const stop = () => { if (timer) clearTimeout(timer); timer = null; };
  const settle = () => {
    stop();
    if (pointers.size || paused() || session !== ed.session) return;      // a held drag settles when let go
    if (going) history.current = now(); else history.settle(now());
    going = false;
    buttons();
  };
  const arm = () => { stop(); timer = setTimeout(settle, SETTLE_MS); };
  /** Store what is still settling before something else moves the view. */
  const flush = () => { if (timer) settle(); };

  const rendered = vp.onRender;
  vp.onRender = () => {
    rendered?.();
    if (paused()) return buttons();
    const sig = JSON.stringify(now());
    if (sig === seen) return;
    seen = sig;
    arm();
  };
  ed.on(() => {
    if (session !== ed.session) {                         // another house
      session = ed.session;
      history.clear();
      stop();
      seen = '';
      going = false;
    }
    buttons();
  });
  window.addEventListener('pointerdown', (ev) => {
    if (ev.target === vp.renderer.domElement) { pointers.add(ev.pointerId); going = false; } else flush();
  }, true);
  for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, (ev) => { if (pointers.delete(ev.pointerId)) arm(); }, true);
  window.addEventListener('blur', () => pointers.clear());
  vp.el.addEventListener('wheel', () => { going = false; }, { capture: true, passive: true });
  // a key that jumps (F, PageUp, 2…) comes after what is still settling; the camera keys are one gesture
  window.addEventListener('keydown', (ev) => {
    if (/^(Shift|Control|Alt|Meta)$/.test(ev.key) || /^([wasdqe]|arrow\w+)$/i.test(ev.key) || shortcutFor(ev)?.id.startsWith('zoom-')) going = false; else flush();
  }, true);

  const step = (dir: -1 | 1) => {
    if (paused()) return;
    flush();
    const to = history.step(dir, (v) => v.level === 'site' || (v.level.startsWith('roof') ? !!ed.house?.roofLevel : vp.floors.some((f) => f.id === v.level)));
    buttons();
    if (!to) return;
    going = true;
    if (level() !== to.level) host.goTo(to.level);
    const switched = vp.mode !== to.mode;
    if (switched) { host.setView(to.mode); vp.stopGlide(); }
    moveCamera(vp, underLens(to, vp.lens).camera, switched ? null : cameraNow(vp));
    vp.requestRender();
    arm();
  };
  back.onclick = (ev) => step(ev.shiftKey ? 1 : -1);
  forward.onclick = () => step(1);
  buttons();
  return { step, history };
}
